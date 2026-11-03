import { parseParlayIntent, type ParlayIntent } from "./intent";
import { STATS } from "../legs";
import { teamsInText } from "../teams";

export interface ConversationContext extends ParlayIntent {
  date?: string;
  book?: string;
  excludedStats: string[];
  excludedPlayers: string[];
  stats?: string[];
  removals: { query: string; preceding: string[] }[];
}
export const localDate = (now = Date.now()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
export function statInText(text: string): string | undefined {
  return (
    STATS.find((s) =>
      new RegExp(`\\b${s.key}\\b|\\b${s.name.toLowerCase()}\\b`, "i").test(
        text,
      ),
    )?.key ??
    (/\bpoints?\b/i.test(text)
      ? "pts"
      : /\brebounds?\b/i.test(text)
        ? "reb"
        : /\bassists?\b/i.test(text)
          ? "ast"
          : undefined)
  );
}
/** Reconstruct constraints from user turns only. Assistant prose is never authority. */
export function conversationContext(
  history: { role: string; content: string }[],
): ConversationContext {
  let ctx: ConversationContext = {
    requested: false,
    scope: "team_players",
    excludedStats: [],
    excludedPlayers: [],
    removals: [],
  };
  const userTexts: string[] = [];
  for (const turn of history) {
    if (turn.role !== "user") continue;
    const text = turn.content;
    const parsed = parseParlayIntent(text);
    if (parsed.requested && !/\b(it|instead|same|that)\b/i.test(text)) {
      ctx = {
        ...ctx,
        ...parsed,
        error: undefined,
        target: parsed.target,
        odds_min: parsed.odds_min,
        odds_max: parsed.odds_max,
      };
    }
    if (parsed.requested)
      ctx = {
        ...ctx,
        ...Object.fromEntries(
          Object.entries(parsed).filter(([, v]) => v !== undefined),
        ),
      };
    const team = teamsInText(text);
    if (team.length === 1) ctx.team = team[0];
    const legs = text.match(/\b(\d+|two|three|four|five|six)[ -]*legs?\b/i);
    if (legs)
      ctx.legs =
        (
          { two: 2, three: 3, four: 4, five: 5, six: 6 } as Record<
            string,
            number
          >
        )[legs[1].toLowerCase()] ?? Number(legs[1]);
    const book = text.match(
      /\b(draft\s?kings|fan\s?duel|betmgm|caesars|betrivers|fanatics|pinnacle|bovada|ballybet|betparx|hard\s?rock(?:\s?bet)?)\b/i,
    );
    if (book) {
      const key = book[1].toLowerCase().replace(/\s/g, "");
      ctx.book =
        key === "caesars"
          ? "williamhill_us"
          : key === "hardrock"
            ? "hardrockbet"
            : key;
    }
    if (/\b(any|all) books?\b/i.test(text)) ctx.book = undefined;
    const excluded = text.match(
      /\b(?:no|without|exclude|remove)\s+(points?|rebounds?|assists?|threes?|steals?|blocks?|turnovers?)\b/i,
    );
    if (excluded) {
      const stat = statInText(excluded[1]);
      if (stat) ctx.excludedStats = [...new Set([...ctx.excludedStats, stat])];
    } else if (/\b(include|allow)\s+assists\b/i.test(text))
      ctx.excludedStats = ctx.excludedStats.filter((s) => s !== "ast");
    else if (/\b(?:only|just)\b/i.test(text) && statInText(text))
      ctx.stats = [statInText(text)!];
    if (/\btonight\b|\btoday\b/i.test(text)) ctx.date = localDate();
    if (/\btomorrow\b|\byesterday\b/i.test(text)) {
      const day = new Date(`${localDate()}T12:00:00Z`);
      day.setUTCDate(day.getUTCDate() + (/\btomorrow\b/i.test(text) ? 1 : -1));
      ctx.date = day.toISOString().slice(0, 10);
    }
    const date = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    if (date) ctx.date = date[1];
    if (/\b(?:available|saved|recorded|current) slate\b/i.test(text))
      ctx.date = undefined;
    // A payout-only follow-up must preserve the original ticket constraints.
    if (/\$.*\$/.test(text) && !parsed.requested) {
      const money = parseParlayIntent(`build parlay ${text}`);
      ctx.target = money.target;
      ctx.error = money.error;
    }
    if (
      ctx.legs != null &&
      (!Number.isInteger(ctx.legs) || ctx.legs < 2 || ctx.legs > 6)
    )
      ctx.error = "Choose between two and six legs.";
    const removed = text.match(
      /\bremove\s+([a-z][a-z\s-]*?)(?:\s+from\b|[.,!?]|$)/i,
    );
    if (removed && !excluded)
      ctx.removals.push({
        query: removed[1].trim(),
        preceding: [...userTexts].reverse(),
      });
    userTexts.push(text);
  }
  return ctx;
}
