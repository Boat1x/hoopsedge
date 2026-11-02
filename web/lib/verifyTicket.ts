import { conflicts, type Leg } from "./legs";
import { validTicketQuote, type TicketQuote } from "./ticketQuote";

export function validAnalysisLegs(legs: unknown): legs is Leg[] {
  if (!Array.isArray(legs) || !legs.length || legs.length > 10) return false;
  return legs.every((l, i) => l && typeof l.game_id === "string" && l.game_id.length < 100
    && ["moneyline", "total", "team_total", "player"].includes(l.market)
    && (l.market === "moneyline" ? ["home", "away"].includes(l.selection) && l.line == null
      : Number.isFinite(l.line) && (l.market === "team_total" ? ["home_over", "home_under", "away_over", "away_under"].includes(l.selection) : ["over", "under"].includes(l.selection)))
    && (l.market !== "player" || typeof l.athlete_id === "string" && typeof l.stat === "string")
    && !legs.slice(0, i).some(p => conflicts(p, l)));
}

/** quotes must come from a trusted server adapter; HTTP input is never forwarded here. */
export function verifyTicket(legs: Leg[], book: string, run: string | null, now: number, quotes: readonly TicketQuote[]) {
  const quote = quotes.find(q => q.book.toLowerCase() === book.trim().toLowerCase() && validTicketQuote(q, legs, run, now));
  return {
    execution: quote ? { status: "verified", reason: "Exact current ticket quote matched at this bookmaker.", price: quote.american,
      book: quote.book, quoteId: quote.id, quotedAt: quote.quotedAt,
      expiresAt: new Date(Math.min(Date.parse(quote.expiresAt), Date.parse(quote.quotedAt) + 5 * 60_000)).toISOString(), settlement: quote.settlement }
      : { status: "unverified", reason: "No current exact-ticket sportsbook quote is connected for this bookmaker. You can still explore the model or evaluate an entered price hypothetically." },
    model: { status: "unvalidated" }, recommendation: false, suggestedStake: null,
  };
}
