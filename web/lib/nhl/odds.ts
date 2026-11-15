import { decimalOdds } from "../quant/math";
import type { NhlGame, NhlMoneylineQuote } from "./types";

type Row = Record<string, unknown>;
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const list = (value: unknown): Row[] => Array.isArray(value) ? value.map(record) : [];
const stamp = (value: unknown): number => typeof value === "string" ? Date.parse(value) : NaN;
const name = (value: unknown): string => typeof value === "string" ? value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "") : "";

/** Display recorded exact two-way contracts only. Never turn a model price into a book quote. */
export function nhlRecordedOdds(capture: unknown, game: NhlGame, now = Date.now()): NhlMoneylineQuote[] {
  const row = record(capture), report = record(row.report);
  const captured = stamp(row.created_at), received = stamp(report.receivedAt);
  if (report.schema !== "slide-market-capture-v1" || report.sport !== "NHL" || report.source !== "the-odds-api"
    || !Number.isFinite(captured) || captured > now + 1_000 || !Number.isFinite(received) || received > captured + 1_000) return [];
  const candidates = list(report.estimates).filter(candidate => candidate.eventId === game.id && candidate.market === "moneyline" && candidate.line === null);
  const home = candidates.filter(candidate => candidate.selection === "home" && name(candidate.participant) === name(game.home.name));
  const away = candidates.filter(candidate => candidate.selection === "away" && name(candidate.participant) === name(game.away.name));
  if (home.length !== 1 || away.length !== 1) return [];
  const valid = list(report.offers).filter(offer => {
    const quoted = stamp(offer.quotedAt), starts = stamp(offer.providerStartsAt), cutoff = stamp(offer.cutoffAt);
    return (offer.candidateId === home[0].id || offer.candidateId === away[0].id) && typeof offer.bookKey === "string" && typeof offer.book === "string"
      && offer.bookKey.length > 0 && offer.book.length > 0 && offer.book.length <= 100 && typeof offer.eventId === "string"
      && typeof offer.price === "number" && decimalOdds(offer.price) !== null && typeof offer.oppositePrice === "number" && decimalOdds(offer.oppositePrice) !== null
      && Number.isFinite(quoted) && quoted <= received + 1_000 && quoted <= captured + 1_000
      && Number.isFinite(starts) && Math.abs(starts - Date.parse(game.startTimeUTC)) <= 15 * 60_000
      && Number.isFinite(cutoff) && cutoff <= starts - 120_000;
  });
  const books = [...new Set(valid.map(offer => offer.bookKey as string))];
  return books.flatMap(bookKey => {
    const pair = valid.filter(offer => offer.bookKey === bookKey);
    const h = pair.filter(offer => offer.candidateId === home[0].id), a = pair.filter(offer => offer.candidateId === away[0].id);
    if (h.length !== 1 || a.length !== 1 || h[0].eventId !== a[0].eventId || h[0].book !== a[0].book
      || h[0].price !== a[0].oppositePrice || a[0].price !== h[0].oppositePrice || h[0].quotedAt !== a[0].quotedAt
      || h[0].providerStartsAt !== a[0].providerStartsAt || h[0].cutoffAt !== a[0].cutoffAt) return [];
    return [{ bookKey, book: h[0].book as string, home: h[0].price as number, away: a[0].price as number,
      quotedAt: h[0].quotedAt as string, capturedAt: row.created_at as string,
      cutoffAt: new Date(Math.min(stamp(h[0].cutoffAt), Date.parse(game.startTimeUTC) - 120_000)).toISOString() }];
  }).sort((a, b) => Date.parse(b.quotedAt) - Date.parse(a.quotedAt) || a.book.localeCompare(b.book));
}

export function nhlQuoteStatus(quote: NhlMoneylineQuote, game: NhlGame, now: number): "closed" | "stale" | "recent" {
  if (!["FUT", "PRE", "SCHEDULED"].includes(game.state.toUpperCase()) || now >= Date.parse(quote.cutoffAt)) return "closed";
  return now - Date.parse(quote.quotedAt) >= 20 * 60_000 ? "stale" : "recent";
}
