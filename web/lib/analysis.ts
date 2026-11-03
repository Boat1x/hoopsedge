import { pricingClosed } from "./board";
import { pct } from "./format";
import { sameLeg, type Leg } from "./legs";
import { eligibleOffer, pickAtOffer } from "./market";
import type { Game, Pick, Projection, Slate } from "./types";

export const RECOMMENDATION_STATUS = "Validated recommendations not yet enabled";
export const ANALYSIS_STATUS = RECOMMENDATION_STATUS;
/** Capability and prediction identity remain separate from refreshed quotes. */
export function recommendationsEnabled(slate: Slate | null): boolean {
  return slate?.meta?.recommendation_status === "validated_enabled";
}
export function predictionRun(slate: Slate | null): string | null {
  return slate?.meta?.prediction_run_id ?? slate?.meta?.prices_at ?? null;
}
export function quoteSnapshot(slate: Slate | null): string | null {
  return slate?.meta?.quote_snapshot_id ?? slate?.meta?.prices_at ?? null;
}
export const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
export const probability = (x: unknown): x is number => finite(x) && x >= 0 && x <= 1;

export function gameStatus(start: string | null, now: number): string {
  const tip = start ? Date.parse(start) : NaN;
  if (!Number.isFinite(tip)) return "Start time unavailable";
  if (tip <= now) return "Start time passed · live status unavailable";
  return pricingClosed(start, now) ? "Pregame · pricing closed" : "Pregame";
}

/** Describes published outputs, never an invented explanation of their causes. */
export function gameTakeaway(g: Game): string {
  if (!probability(g.p_home_win)) return "Win probability unavailable in this model run.";
  const favorite = g.p_home_win >= .5 ? g.home_abbr : g.away_abbr;
  const p = Math.max(g.p_home_win, 1 - g.p_home_win);
  const lean = p === .5 ? "The model estimates an even matchup" : `The model leans ${favorite} (${pct(p, 1)} win probability)`;
  return `${lean}${finite(g.proj_total) ? `, with ${g.proj_total.toFixed(1)} combined points projected` : ""}.`;
}

export interface AnalysisLine {
  key: string; line: number; book: string; bookKey: string;
  over?: Pick; under?: Pick;
}

/** Keep each venue and exact line together. Selection is not ranked by estimated EV. */
export function analysisLines(rows: Pick[], player: Projection, stat: string, now: number): AnalysisLine[] {
  const groups = new Map<string, AnalysisLine>();
  for (const p of rows) {
    if (p.game_id !== player.game_id || p.market !== "player" || p.athlete_id !== player.athlete_id || p.stat !== stat
      || !finite(p.line) || !["over", "under"].includes(p.selection)) continue;
    for (const offer of p.extra?.offers ?? []) {
      if (!offer.book || !offer.book_key) continue;
      const key = JSON.stringify([offer.book_key, p.line]);
      const group = groups.get(key) ?? { key, line: p.line, book: offer.book, bookKey: offer.book_key };
      group[p.selection as "over" | "under"] = pickAtOffer(p, offer);
      groups.set(key, group);
    }
  }
  const freshSides = (g: AnalysisLine) => [g.over, g.under].filter(p => p && p.extra?.offers.some(o =>
    o.book_key === g.bookKey && o.price === p.price && o.quoted_at === p.quoted_at && eligibleOffer(o, now))).length;
  const fair = player.proj[stat]?.[1];
  return [...groups.values()].sort((a, b) => freshSides(b) - freshSides(a)
    || Math.abs(a.line - (fair ?? a.line)) - Math.abs(b.line - (fair ?? b.line))
    || a.book.localeCompare(b.book) || a.line - b.line);
}

export function lineProbabilities(rows: Pick[], leg: Leg) {
  const over = rows.find(p => sameLeg(p as unknown as Leg, { ...leg, selection: "over" }));
  const under = rows.find(p => sameLeg(p as unknown as Leg, { ...leg, selection: "under" }));
  const pOver = probability(over?.p_model) ? over.p_model : probability(under?.p_model) ? 1 - under.p_model : null;
  return { over: pOver, under: pOver == null ? null : 1 - pOver,
    push: over?.extra?.p_push ?? under?.extra?.p_push ?? null, source: over ?? under };
}

export function matchingMarkets(rows: Pick[], leg: Leg, bothSides = false): Pick[] {
  if (leg.market === "spread") return [];
  return rows.filter(p => sameLeg(p as unknown as Leg, bothSides ? { ...leg, selection: p.selection } : leg));
}
