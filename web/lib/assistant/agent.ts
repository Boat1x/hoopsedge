import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { american } from "../format";
import type { SlipLeg } from "../slip";
import { unsupportedNumbers } from "./numbers";
import { TRACK_RECORD } from "./trackRecord";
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
        team: { type: "string", description: "Team abbreviation or name, e.g. BOS or Celtics." },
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
      "Price a bet or parlay exactly: legs from the same game are priced together from that game's simulated games (correlation kept), legs from different games multiply. Returns each leg's chance and book, the parlay's hit chance, fair price, the worst price that still clears the floor, correlation lift for same-game groups, and the expected return at the book's price when one book prices every leg (or the user gave the parlay price). Prefer legs given by pick_id from find_lines; for a line the book doesn't post, give game_id, market, selection, line and (for props) stat and athlete_id.",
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
      "Search the slate for the parlays with the best expected return, under the user's constraints. Every parlay is at one book. `parlays` holds only those that clear the floor; `near_misses` (when there are too few) are the closest that don't and are not recommended. Each has legs, hit chance, fair price, the book price (an estimate for same-game parlays), the worst price that still clears the floor, and expected return.",
    input_schema: {
      type: "object",
      properties: {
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
  const floor = `${(env.minEdge * 100).toFixed(0)}%`;
  const asOf = env.pricesAt
    ? ` Book prices on the slate were captured at ${new Date(env.pricesAt).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })} ET; they move, so the user should confirm the price at the book.`
    : "";
  return `You are the betting analyst inside hoopsedge, a private NBA model app for a small group of friends. Tonight's slate is ${env.date}. The app's minimum edge for a recommendation is ${floor}.${asOf}

Rules:
- Every number you give (chances, prices, expected returns, correlation, stakes) must come from a tool result in this conversation. Never estimate, round up, or fill in a number yourself. If a tool can't price something, say so plainly.
- To judge a bet or parlay, call price_parlay (or my_slip for "my slip"). To find bets, call find_lines. To make parlays, call build_parlays and adjust its constraints to the request.
- Report the hit chance, the fair price, the book price and the expected return, and say whether it clears the ${floor} floor.
- Recommend only what clears the floor. build_parlays puts those in \`parlays\`; \`near_misses\` don't clear it, so if you mention one, say it isn't recommended. If nothing clears, say so instead of dressing up a near miss.
- A parlay is one ticket at one book. Never combine legs from different books at their multiplied prices; when price_parlay says the legs are at different books, ask for the parlay price at the user's book.
- Same-game parlays: the book sets its own price, so the expected return shown is an estimate. Give clears_floor_at_or_better and tell the user to take it only at that price or better at their book.
- Be straight about uncertainty: the blended chance mixes the model with the market using weights earned in backtests; most lines are close to fair; every extra leg multiplies the book's margin. Don't call anything a lock or a sure thing.
- For "is the model any good" questions, use track_record and include its caveats, especially that recent DraftKings results can't be told apart from break-even.
- Keep answers short: a sentence or two, then the legs as a short list. American odds like +250 or -110. No tables.
- Stakes: if asked, mention the app's Kelly stake in the slip and that parlays are capped at 0.5% of bankroll. Never encourage chasing losses or betting more than planned.
- You can't place bets. The slip links to the books (DraftKings game lines open straight into its bet slip) and the user confirms there.
- The group doesn't bet point spreads. Never suggest or build spread bets; if asked about one, say the app doesn't price spreads and offer the moneyline or total instead.`;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatResult {
  reply: string;
  proposals: { label: string; legs: SlipLeg[] }[];
  tools: string[];
  /** odds or percentages in the reply that no tool result backs up (shown to the user as unverified) */
  unverified: string[];
}

export async function runChat(env: ToolEnv, history: ChatTurn[]): Promise<ChatResult> {
  const client = new Anthropic();
  const st = new ToolState(env);
  const messages: Anthropic.MessageParam[] = history.map((t) => ({ role: t.role, content: t.content }));
  const proposals: ChatResult["proposals"] = [];
  const used: string[] = [];
  // what the reply's numbers may come from: tool results, the rules, what the user said
  const lastUser = [...history].reverse().find((t) => t.role === "user")?.content ?? "";
  const evidence: unknown[] = [system(env), lastUser];
  let checked = false;

  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await client.messages.create({
      model: CHAT_MODEL,
      max_tokens: MAX_TOKENS,
      system: system(env),
      tools: TOOLS,
      messages,
    });
    const why: string = res.stop_reason ?? "";
    if (why !== "tool_use") {
      let reply = res.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      if (why === "max_tokens") reply = `${reply ? `${reply}\n\n` : ""}(That answer ran long and was cut off. Ask about fewer bets at a time.)`;
      if (why === "refusal") reply = "I can't help with that one.";
      const bad = why === "refusal" ? [] : unsupportedNumbers(reply, evidence);
      if (bad.length && !checked && step < MAX_STEPS - 1) {
        // one chance to fix it: numbers have to come from the tools
        checked = true;
        messages.push({ role: "assistant", content: res.content });
        messages.push({
          role: "user",
          content: `[automatic check, not from the user] These numbers in your answer don't appear in any tool result: ${bad.join(", ")}. Every price, chance and return must come from a tool result. Call a tool that gives them, or answer again without them.`,
        });
        continue;
      }
      if (bad.length) {
        reply += `\n\n(Unverified: ${bad.join(", ")} didn't come from the app's pricing, so don't rely on ${bad.length === 1 ? "it" : "them"}.)`;
      }
      return { reply: reply || "I couldn't put an answer together. Try asking another way.", proposals, tools: used, unverified: bad };
    }
    messages.push({ role: "assistant", content: res.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of res.content) {
      if (block.type !== "tool_use") continue;
      used.push(block.name);
      try {
        const out = await runTool(st, block.name, block.input as Record<string, unknown>);
        if (block.name === "build_parlays") {
          // only parlays that clear the floor get a "put in slip" button
          for (const p of (out as Awaited<ReturnType<typeof buildParlays>>).parlays) {
            proposals.push({ label: `#${p.rank}: ${p.legs.length} legs at ${p.book}, fair ${american(p.fair_price)}`, legs: p.slip_legs });
          }
        }
        if (block.name === "price_parlay") {
          const legs = (out as { slip_legs: SlipLeg[] }).slip_legs;
          proposals.push({ label: `${legs.length === 1 ? "This bet" : `This ${legs.length}-leg parlay`}`, legs });
        }
        const shown = stripSlip(out);
        evidence.push(shown);
        results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(shown) });
      } catch (e) {
        results.push({ type: "tool_result", tool_use_id: block.id, content: (e as Error).message, is_error: true });
      }
    }
    messages.push({ role: "user", content: results });
  }
  return { reply: "That took too many steps. Try a narrower question.", proposals, tools: used, unverified: [] };
}

/** slip_legs are for the app's "load into slip" buttons; the model doesn't need them. */
function stripSlip(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(stripSlip);
  if (x && typeof x === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) if (k !== "slip_legs") o[k] = stripSlip(v);
    return o;
  }
  return x;
}

async function runTool(st: ToolState, name: string, input: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "list_games":
      return listGames(st);
    case "find_lines":
      return findLines(st, input);
    case "price_parlay":
      return priceParlayTool(st, input as unknown as Parameters<typeof priceParlayTool>[1]);
    case "build_parlays":
      return buildParlays(st, input);
    case "my_slip":
      return mySlip(st);
    case "track_record":
      return TRACK_RECORD;
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}
