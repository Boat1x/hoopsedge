import { american, pct, signedPct } from "../format";
import type { buildParlays, findLines, listGames, priceLegs } from "./tools";
import type { PayoutTarget } from "./intent";

const dollars = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
export function targetSummary(t: PayoutTarget): string {
  return `${dollars(t.stake)} to ${t.interpretation === "profit" ? "win" : "return"} ${dollars(t.interpretation === "profit" ? t.profit : t.total_return)} means ${dollars(t.total_return)} total return and ${dollars(t.profit)} profit. Required sportsbook odds: **${t.decimal.toFixed(1)} decimal (${american(t.american)})**. This is a payout target, not a quote or model fair odds.`;
}

/** Complete, labeled facts rendered by code, never rewritten by the language model. */
export function renderBuild(out: Awaited<ReturnType<typeof buildParlays>>): string {
  const parts: string[] = [];
  if (out.target) parts.push(targetSummary(out.target));
  if (out.team) parts.push(out.scope === "game" ? `${out.team} game: both teams' available markets are allowed.` : `${out.team} players only.`);
  parts.push(out.note);
  for (const p of [...out.parlays, ...out.near_misses]) {
    parts.push(`${p.recommended ? "Verified ticket" : "Verified ticket for research; calibration or edge requirements not met"} at ${p.book}:\n\n${p.legs.map((l) => `- ${l}`).join("\n")}\n\nEstimated joint hit probability: ${pct(p.hit_chance, 2)}. Model fair odds under known settlement rules: ${american(p.fair_price)}. Full-ticket sportsbook quote: ${american(p.book_price)}. Calculated EV under the quote's refund rules: ${signedPct(p.ev_per_dollar)}. Quote expires ${p.quote_expires_at}.`);
  }
  // Never present an unquoted combination as satisfying a requested payout.
  if (!out.target) for (const p of out.candidates.slice(0, 3)) {
    parts.push(`Candidate only — full-ticket quote required (${p.book} markets):\n\n${p.legs.map((l) => `- ${l}`).join("\n")}\n\nEstimated joint hit probability: ${pct(p.hit_chance, 2)}. Model-only joint probability: ${pct(p.model_alone_chance, 2)}. Model fair odds under known settlement rules: ${american(p.fair_price)}. Payout match is unverified; no executable EV or stake recommendation.`);
  }
  return parts.join("\n\n");
}
export function renderPrice(out: Awaited<ReturnType<typeof priceLegs>>): string {
  return `${out.legs.map((l) => `- ${l.bet}${l.player_team ? ` (${l.player_team})` : ""}`).join("\n")}\n\nEstimated joint hit probability: ${pct(out.hit_chance, 2)}. Model-only probability: ${pct(out.model_alone_chance, 2)}. Model fair odds under known settlement rules: ${american(out.fair_price)}.\n\n${out.verdict}${out.ev_per_dollar == null ? "" : ` Verified price: ${american(out.price_used_for_ev)}; calculated EV: ${signedPct(out.ev_per_dollar)}.`}\n\n${out.note}`;
}
export function renderLines(out: Awaited<ReturnType<typeof findLines>>): string {
  return [out.note, ...out.lines.map((l) => `- ${l.bet}${l.player_team ? ` (${l.player_team})` : ""} — ${l.game}. Snapshot price at ${l.book}: ${american(l.book_price)}. Estimated blended probability: ${pct(l.blended_chance, 2)}; model probability: ${pct(l.model_chance, 2)}; model fair odds: ${american(l.fair_price)}.`)].join("\n\n");
}
export function renderGames(out: Awaited<ReturnType<typeof listGames>>): string {
  return [out.note, ...out.games.map((g) => `- ${g.matchup}, ${g.tip_et}: ${g.can_be_priced ? "open for pregame analysis" : "closed for pregame pricing"}.`)].join("\n\n");
}
