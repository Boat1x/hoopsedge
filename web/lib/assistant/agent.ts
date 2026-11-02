import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import type { SlipLeg } from "../slip";
import { unsupportedNumbers } from "./numbers";
import { parseParlayIntent } from "./intent";
import { priceWasSupplied } from "./verified";
import { renderBuild, renderGames, renderLines, renderPrice } from "./responses";
import { buildParlays, findLines, listGames, mySlip, priceParlayTool, ToolState, type ToolEnv } from "./tools";

export const CHAT_MODEL = "claude-sonnet-5-5";
const MAX_STEPS = 8;
const MAX_TOKENS = 8000;

const TOOLS: Anthropic.Tool[] = [
  {
    name: "list_games",
    description:
      "Tonight's slate: every game with its game_id, tip time (ET), the model's projection (home win chance, projected score and total) and the book's total and moneylines.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "find_lines",
    description:
      "Search the slate's priced bets. Each row has a pick_id, the book and its price, the model's chance, the no-vig market chance, the blended chance the app uses, the fair price and the expected return at the book's price. With no filters it returns the best expected returns on the slate. Player props exist only where a book posted a line.",
    input_schema: {
      type: "object",
      properties: {
        game_id: { type: "string", description: "Limit to one game." },
        team: { type: "string", description: "Team alias. Defaults to players on that team, not everyone in its game." },
        scope: { type: "string", enum: ["team_players", "game"] },
        player: { type: "string", description: "Part of a player's name." },
        market: { type: "string", enum: ["total", "moneyline", "team_total", "player"] },
        stat: {
          type: "string",
          description: "Player stat: pts, reb, ast, fg3m, pra, pr, pa, ra, stl, blk, tov.",
        },
        min_ev: { type: "number", description: "Only bets with at least this expected return, e.g. 0.02." },
        limit: { type: "integer", description: "Rows to return, at most 60 (default 25)." },
      },
    },
  },
  {
    name: "price_parlay",
    description:
      "Calculate joint probabilities from verified same-run simulations. Model fair odds are not sportsbook payouts. User-reported prices and products of leg prices cannot unlock executable parlay EV or stake recommendations.",
    input_schema: {
      type: "object",
      properties: {
        legs: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          items: {
            type: "object",
            properties: {
              pick_id: { type: "integer" },
              game_id: { type: "string" },
              market: { type: "string", enum: ["total", "moneyline", "team_total", "player"] },
              selection: {
                type: "string",
                description: "home/away (moneyline), over/under (total, player), home_over/home_under/away_over/away_under (team_total)",
              },
              line: { type: "number" },
              stat: { type: "string" },
              athlete_id: { type: "string" },
              player: { type: "string" },
              price: { type: "integer", description: "American odds the user got for this leg, if different from the book's." },
            },
          },
        },
        book_price: { type: "integer", description: "The parlay price the user's book offers, in American odds, if they said it." },
      },
      required: ["legs"],
    },
  },
  {
    name: "build_parlays",
    description:
      "Search current markets under exact team and leg constraints. Only verified full-ticket sportsbook quotes can match payout ranges or have executable EV. Unquoted candidates have model probabilities and fair odds only.",
    input_schema: {
      type: "object",
      properties: {
        team: { type: "string" },
        scope: { type: "string", enum: ["team_players", "game"] },
        legs_min: { type: "integer", minimum: 2, maximum: 6 },
        legs_max: { type: "integer", minimum: 2, maximum: 6 },
        games: { type: "array", items: { type: "string" }, description: "Only these game_ids." },
        markets: { type: "array", items: { type: "string", enum: ["total", "moneyline", "team_total", "player"] } },
        stats: { type: "array", items: { type: "string" }, description: "Only these player stats." },
        same_game: {
          type: "string",
          enum: ["any", "only", "never"],
          description: "only: every leg in one game. never: no two legs in the same game. any: either.",
        },
        odds_min: { type: "integer", description: "Lowest parlay price wanted, American odds, e.g. 200." },
        odds_max: { type: "integer", description: "Highest parlay price wanted, American odds, e.g. 600." },
        count: { type: "integer", minimum: 1, maximum: 10 },
      },
    },
  },
  {
    name: "my_slip",
    description: "The user's current slip in the app, priced the same way as price_parlay.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "track_record",
    description:
      "How the model has actually done in walk-forward backtests: against game lines and against real player-prop prices, with the caveats. Use this when asked how good or trustworthy the model is.",
    input_schema: { type: "object", properties: {} },
  },
];

function system(env: ToolEnv): string {
  return `You help users inspect NBA markets on slate ${env.date}. Use tools for all factual betting answers.
Team names refer to that team's own players unless the user explicitly asks for the game or both teams. Resolve aliases with the tools; never guess rosters.
A stake and desired return are a target, never a quote. Total return includes the stake; profit excludes it.
Same-game probabilities must come from joint simulations. Full-ticket sportsbook quotes, with exact legs and current timestamps, are required for executable EV. Single-leg products and typed prices are not verified quotes. Never recommend a stake without a verified ticket.
Your tool results are rendered as complete labeled facts by the application. Your free-text answers must contain no numerical claims, prices, probabilities, or stakes. For conceptual questions use qualitative explanations.
Do not suggest point spreads. Do not claim validated live profitability: retrospective tests used tip-time roster knowledge. Never call a bet a lock or encourage chasing losses.`;
}

export interface ChatTurn { role: "user" | "assistant"; content: string }
export interface ChatResult {
  reply: string;
  proposals: { label: string; legs: SlipLeg[] }[];
  tools: string[];
  /** Retained for API compatibility. Unsupported numbers are never displayed. */
  unverified: string[];
}
const result = (reply: string, tools: string[] = []): ChatResult => ({ reply, tools, proposals: [], unverified: [] });

export async function runChat(env: ToolEnv, history: ChatTurn[]): Promise<ChatResult> {
  const st = new ToolState(env);
  const lastUser = [...history].reverse().find((t) => t.role === "user")?.content ?? "";
  if (/\bspreads?\b/i.test(lastUser)) return result("The app excludes point spreads. Choose player props, moneylines or totals.");
  // The saved slip is explicit user context. A previous conversation topic must
  // not cause the model to choose an unrelated tool or reconstruct different legs.
  const savedSlip = /\b(my|current|saved)\s+(?:(?:current|saved)\s+)?(?:slip|ticket)\b/i.test(lastUser)
    && !/\b(build|make|create|replace|add|remove|change)\b/i.test(lastUser);
  if (savedSlip) {
    const out = await mySlip(st);
    return result("hit_chance" in out ? renderPrice(out) : out.note, ["my_slip"]);
  }
  const intent = parseParlayIntent(lastUser);
  // Server-owned constraints for the common build flow. The model cannot substitute a team,
  // misinterpret a payout, or relax the requested leg count after an empty search.
  if (intent.requested) {
    if (intent.error) return result(intent.error);
    const out = await buildParlays(st, {
      team: intent.team, opponent: intent.opponent, scope: intent.scope, legs_min: intent.legs, legs_max: intent.legs,
      odds_min: intent.odds_min, odds_max: intent.odds_max,
      target: intent.target, same_game: intent.team ? "only" : "any",
      markets: intent.team && intent.scope === "team_players" || /player props/i.test(lastUser) ? ["player"] : undefined,
    });
    return result(renderBuild(out), ["build_parlays"]);
  }
  if (!process.env.ANTHROPIC_API_KEY) return result("You can build a parlay by naming the team, leg count, stake and desired return. General conversation is currently unavailable.");
  const client = new Anthropic();
  const messages: Anthropic.MessageParam[] = history.map((t) => ({ role: t.role, content: t.content }));
  const used: string[] = [];
  let verifiedReply: string | null = null;
  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await client.messages.create({ model: CHAT_MODEL, max_tokens: MAX_TOKENS, system: system(env), tools: TOOLS, messages });
    if (res.stop_reason !== "tool_use") {
      // Never let the LLM rewrite a tool number or relabel fair odds as bookmaker odds.
      for (const gid of new Set([...st.packs.keys(), ...env.slip.map((l) => l.game_id)])) {
        if (await st.started(gid)) return result("A game closed for pricing during the answer. Refresh before analyzing this ticket.", used);
      }
      if (verifiedReply) return result(verifiedReply, used);
      const reply = res.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
      if (unsupportedNumbers(reply).length) return result("I couldn't verify that numerical answer. Ask for a specific market or ticket so I can calculate it from the current data.", used);
      return result(reply || "I couldn't put an answer together. Try a specific market or ticket.", used);
    }
    messages.push({ role: "assistant", content: res.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of res.content) {
      if (block.type !== "tool_use") continue;
      used.push(block.name);
      try {
        const input = block.input as Record<string, unknown>;
        if (block.name === "price_parlay") {
          if (input.book_price != null && !priceWasSupplied(input.book_price, lastUser)) throw new Error("Unverified user price");
          if (Array.isArray(input.legs) && input.legs.some((l) => l.price != null && !priceWasSupplied(l.price, lastUser))) throw new Error("Unverified leg price");
        }
        const rendered = await runTool(st, block.name, input);
        verifiedReply = rendered;
        results.push({ type: "tool_result", tool_use_id: block.id, content: rendered });
      } catch {
        // Tool errors can contain IDs, raw input and provider strings: never treat them as evidence.
        verifiedReply = "The requested calculation could not be verified from the current markets and simulations. No ticket is recommended.";
        results.push({ type: "tool_result", tool_use_id: block.id, content: verifiedReply, is_error: true });
      }
    }
    messages.push({ role: "user", content: results });
  }
  return result(verifiedReply ?? "That took too many steps. Try a narrower question.", used);
}

async function runTool(st: ToolState, name: string, input: Record<string, unknown>): Promise<string> {
  switch (name) {
    case "list_games": return renderGames(await listGames(st));
    case "find_lines": return renderLines(await findLines(st, input));
    case "price_parlay": return renderPrice(await priceParlayTool(st, input as unknown as Parameters<typeof priceParlayTool>[1]));
    case "build_parlays": return renderBuild(await buildParlays(st, input));
    case "my_slip": {
      const out = await mySlip(st);
      return "hit_chance" in out ? renderPrice(out) : out.note;
    }
    case "track_record": return "The historical backtests are retrospective, not evidence of validated live profitability. They use tip-time rosters and the players who actually dressed, so they do not reproduce the information available before a live wager. Recent results cannot establish a reliable edge.";
    default: throw new Error("Unknown tool");
  }
}
