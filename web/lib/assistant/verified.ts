import { american, pct, signedPct } from "../format";

export interface VerifiedToolResult { name: string; data: unknown }
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Betting claims are rendered from structured tool fields, never free-form model prose. */
export function verifiedAnswer(results: VerifiedToolResult[]): string {
  const last = results.at(-1);
  if (!last) return "I need current model calculations before stating a probability, price, return, or stake. Ask me to compare a player market or analyze your slip.";
  const data = last.data as Record<string, unknown>;
  if (last.name === "price_parlay" || last.name === "my_slip") {
    if (!num(data.hit_chance)) return "This ticket cannot be analyzed. Every leg needs compatible simulations and complete model inputs.";
    const single = Array.isArray(data.legs) && data.legs.length === 1;
    return [
      `Model-estimated hit chance: ${pct(data.hit_chance, 1)}.`,
      num(data.fair_price) ? `Model fair odds: ${american(data.fair_price)}.` : "Fair payout unavailable: settlement terms are missing.",
      num(data.price_used_for_ev) ? `Exact ${single ? "individual-market" : "ticket"} quote used for comparison: ${american(data.price_used_for_ev)}.` : single ? "No fresh exact individual-market quote is available; a full-parlay quote is not needed for a single." : "No verified ticket quote is available.",
      num(data.ev_per_dollar) ? `Estimated return: ${signedPct(data.ev_per_dollar)} per dollar.` : "Expected return is unavailable.",
      "Live calibration is unvalidated. No recommended stake.",
      typeof data.note === "string" ? data.note : "",
    ].filter(Boolean).join(" ");
  }
  if (last.name === "find_lines") {
    const rows = Array.isArray(data.lines) ? data.lines.slice(0, 4) as Record<string, unknown>[] : [];
    if (!rows.length) return "No current matching prices were found. Validated recommendations are not enabled.";
    return "Research comparisons; validated recommendations are not enabled. No stake advice.\n\n" + rows.map((p) =>
      `${p.bet} — ${p.book} ${num(p.book_price) ? american(p.book_price) : "price unavailable"}; model ${num(p.model_chance) ? pct(p.model_chance, 1) : "unavailable"}; estimated EV ${num(p.ev_at_book_price) ? signedPct(p.ev_at_book_price) : "unavailable"}. Source: ${p.source}; quote ${p.quoted_at ?? "unknown"}.`
    ).join("\n");
  }
  if (last.name === "build_parlays") return typeof data.note === "string" ? data.note : "Research candidates require compatible simulations. Executable EV also requires a real ticket quote. Validated recommendations are not enabled.";
  if (last.name === "track_record") return "The historical pilot established coverage only. Historical results use tip-time roster information and cannot establish performance at earlier decision times. The existing prospective forward test must establish calibration on immutable decision-time records. Profitability remains unproven.";
  if (last.name === "list_games" && Array.isArray(data.games)) return (data.games as Record<string, unknown>[]).map((g) => `${g.matchup} · ${g.tip_et} ET · ${g.can_be_priced ? "pregame" : "pricing closed"}`).join("\n");
  return "A verified calculation is not available for that request.";
}

export function priceWasSupplied(price: unknown, userText: string): boolean {
  if (!num(price) || Math.abs(price) < 100) return false;
  return [...userText.matchAll(/(?<![\w.])([+-]\d{3,6})(?![\d.%])/g)].some((m) => Number(m[1]) === price);
}
