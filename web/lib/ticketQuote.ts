import { conflicts, sameLeg, type Leg } from "./legs";
import { americanToDecimal } from "./odds";

/** Only a server-side sportsbook adapter may create these. Never trust browser/LLM input.
 * No such adapter is connected today; production therefore supplies an empty list. */
export interface TicketQuote {
  source: "sportsbook";
  id: string;
  book: string;
  legs: Leg[];
  american: number;
  quotedAt: string;
  expiresAt: string;
  run: string;
  /** Exact settlement is required: SGP void repricing cannot use single-leg products. */
  settlement: "all_legs_must_play_refund";
}
export function validTicketQuote(q: TicketQuote, legs: Leg[], run: string | null | undefined, now: number): boolean {
  const at = Date.parse(q.quotedAt), expires = Date.parse(q.expiresAt);
  return q.source === "sportsbook" && !!q.id && !!q.book && !!run && q.run === run
    && q.settlement === "all_legs_must_play_refund"
    && Number.isFinite(americanToDecimal(q.american)) && Number.isInteger(q.american)
    && at <= now && now - at <= 5 * 60_000 && expires > now && expires > at
    && legs.length >= 2 && legs.length === q.legs.length
    && legs.every((l, i) => l.market !== "spread" && !legs.slice(0, i).some((p) => conflicts(p, l))
      && q.legs.filter((p) => sameLeg(p, l)).length === 1);
}
