import { createHash } from "node:crypto";
import type { NflGame } from "./types";

export const NFL_ODDS_SPORT = "americanfootball_nfl";
export const NFL_ODDS_MARKETS = "h2h,spreads,totals";
export type NflMarket = "h2h" | "spreads" | "totals";
export interface NflMarketSide { selection: "home" | "away" | "over" | "under"; price: number; line: number | null }
export interface NflMarketOffer {
  providerEventId: string; home: string; away: string; startsAt: string;
  bookKey: string; book: string; market: NflMarket; quotedAt: string; sides: NflMarketSide[];
}
export interface NflMarketCapture {
  schema: "slide-nfl-market-capture-v1"; sport: "NFL"; source: "the-odds-api";
  scheduledFor: string; receivedAt: string; computedAt: string; sourceSha256: string;
  sourceEvents: unknown[]; offers: NflMarketOffer[]; exclusions: Record<string, number>;
}
export interface NflStoredMarketCapture { id: string; created_at: string; report: NflMarketCapture }
export interface NflGameMarket extends NflMarketOffer {
  captureId: string; receivedAt: string; capturedAt: string; state: "fresh" | "stale" | "closed";
}
type Obj = Record<string, unknown>;
const object = (value: unknown): Obj | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Obj : null;
const norm = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const timestamp = (value: unknown) => typeof value === "string" ? Date.parse(value) : NaN;
const price = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && Math.abs(value) >= 100 && Math.abs(value) <= 1_000_000;
const line = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 100 && Number.isInteger(value * 2);
// Postgres JSONB reorders object keys. A semantic canonical hash survives that
// round trip while preserving array order and every source value.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  const record = object(value);
  if (record) return Object.fromEntries(Object.keys(record).sort().filter(key => record[key] !== undefined).map(key => [key, canonical(record[key])]));
  return value;
}
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const MAX_QUOTE_AGE = 20 * 60_000;

/** Only the scheduled publisher calls this; page views read stored captures. */
export function buildNflMarketCapture(events: unknown, receivedAt: string, scheduledFor: string, now = Date.now()): NflMarketCapture {
  const received = timestamp(receivedAt), scheduled = timestamp(scheduledFor);
  if (!Array.isArray(events) || events.length > 100 || !Number.isFinite(received) || received > now + 1_000 || now - received > 120_000
    || !Number.isFinite(scheduled) || scheduled > received + 1_000 || received - scheduled > 4 * 3_600_000) throw new Error("Invalid NFL capture receipt");
  const offers: NflMarketOffer[] = [], exclusions: Record<string, number> = {};
  const reject = (reason: string) => { exclusions[reason] = (exclusions[reason] ?? 0) + 1; };
  const objects = events.map(object);
  const ids = new Map<string, number>(), identities = new Map<string, number>();
  for (const event of objects) {
    if (typeof event?.id === "string") ids.set(event.id, (ids.get(event.id) ?? 0) + 1);
    if (typeof event?.home_team === "string" && typeof event.away_team === "string" && Number.isFinite(timestamp(event.commence_time))) {
      const key = `${norm(event.home_team)}|${norm(event.away_team)}|${timestamp(event.commence_time)}`;
      identities.set(key, (identities.get(key) ?? 0) + 1);
    }
  }
  for (const event of objects) {
    if (!event || event.sport_key !== NFL_ODDS_SPORT || typeof event.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(event.id)
      || typeof event.home_team !== "string" || typeof event.away_team !== "string" || !norm(event.home_team) || !norm(event.away_team)
      || norm(event.home_team) === norm(event.away_team) || !Array.isArray(event.bookmakers) || !Number.isFinite(timestamp(event.commence_time))) {
      reject("invalid_provider_event"); continue;
    }
    const home = event.home_team, away = event.away_team, starts = timestamp(event.commence_time);
    if (ids.get(event.id)! > 1 || identities.get(`${norm(home)}|${norm(away)}|${starts}`)! > 1) { reject("duplicate_provider_event"); continue; }
    if (starts <= now + 120_000) { reject("pregame_closed"); continue; }
    const books = event.bookmakers.map(object);
    for (const book of books) {
      if (!book || typeof book.key !== "string" || !/^[a-z0-9_]{1,60}$/.test(book.key) || typeof book.title !== "string" || !book.title.trim() || !Array.isArray(book.markets)) { reject("invalid_book"); continue; }
      if (books.filter(other => other?.key === book.key).length !== 1) { reject("duplicate_book"); continue; }
      const markets = book.markets.map(object);
      for (const marketName of ["h2h", "spreads", "totals"] as const) {
        const matches = markets.filter(market => market?.key === marketName);
        if (matches.length === 0) continue;
        if (matches.length !== 1) { reject("duplicate_market"); continue; }
        const market = matches[0]!;
        const quoted = timestamp(market.last_update ?? book.last_update);
        if (!Number.isFinite(quoted) || quoted > received + 1_000 || now - quoted > MAX_QUOTE_AGE || quoted >= starts - 120_000) { reject("stale_or_invalid_quote_time"); continue; }
        if (!Array.isArray(market.outcomes) || market.outcomes.length !== 2) { reject("not_exact_two_way_market"); continue; }
        const outcomes = market.outcomes.map(object);
        if (outcomes.some(outcome => !outcome || typeof outcome.name !== "string" || !price(outcome.price))) { reject("invalid_market_outcome"); continue; }
        const first = outcomes[0]!, second = outcomes[1]!;
        let sides: NflMarketSide[];
        if (marketName === "totals") {
          if (new Set(outcomes.map(outcome => outcome!.name)).size !== 2 || outcomes.some(outcome => !["Over", "Under"].includes(outcome!.name as string))
            || !line(first.point) || first.point <= 0 || first.point !== second.point) { reject("mismatched_total_contract"); continue; }
          sides = outcomes.map(outcome => ({ selection: outcome!.name === "Over" ? "over" : "under", price: outcome!.price as number, line: outcome!.point as number }));
        } else {
          const names = outcomes.map(outcome => norm(outcome!.name as string));
          if (new Set(names).size !== 2 || !names.includes(norm(home)) || !names.includes(norm(away))) { reject("unmatched_team_outcome"); continue; }
          if (marketName === "h2h" && outcomes.some(outcome => outcome!.point != null)) { reject("invalid_moneyline_contract"); continue; }
          if (marketName === "spreads" && (!line(first.point) || !line(second.point) || first.point + second.point !== 0)) { reject("mismatched_spread_contract"); continue; }
          sides = outcomes.map(outcome => ({ selection: norm(outcome!.name as string) === norm(home) ? "home" : "away", price: outcome!.price as number,
            line: marketName === "spreads" ? outcome!.point as number : null }));
        }
        offers.push({ providerEventId: event.id, home, away, startsAt: new Date(starts).toISOString(), bookKey: book.key, book: book.title,
          market: marketName, quotedAt: new Date(quoted).toISOString(), sides });
      }
    }
  }
  return { schema: "slide-nfl-market-capture-v1", sport: "NFL", source: "the-odds-api", scheduledFor, receivedAt, computedAt: new Date(now).toISOString(),
    sourceSha256: hash(events), sourceEvents: events, offers, exclusions };
}

/** Rebuild offers from retained evidence rather than trusting saved prices. */
export function storedNflMarketCapture(value: unknown): NflStoredMarketCapture | null {
  const row = object(value), report = object(row?.report);
  if (!row || typeof row.id !== "string" || !/^[a-f0-9]{64}$/.test(row.id) || typeof row.created_at !== "string" || !report
    || report.schema !== "slide-nfl-market-capture-v1" || report.sport !== "NFL" || report.source !== "the-odds-api"
    || typeof report.receivedAt !== "string" || typeof report.scheduledFor !== "string" || typeof report.computedAt !== "string"
    || typeof report.sourceSha256 !== "string" || !Array.isArray(report.sourceEvents) || !Array.isArray(report.offers) || report.sourceSha256 !== hash(report.sourceEvents)) return null;
  const created = timestamp(row.created_at), computed = timestamp(report.computedAt);
  if (!Number.isFinite(created) || !Number.isFinite(computed) || computed > created + 1_000 || created - computed > 120_000) return null;
  try { return { id: row.id, created_at: row.created_at,
    report: buildNflMarketCapture(report.sourceEvents, report.receivedAt, report.scheduledFor, computed) }; } catch { return null; }
}

/** Names, home/away orientation, and exact kickoff must all agree. */
export function nflMarketsForGame(game: NflGame, captures: NflStoredMarketCapture[], now = Date.now()): NflGameMarket[] {
  const latest = new Map<string, NflGameMarket>();
  for (const capture of captures) {
    if (timestamp(capture.created_at) > now + 1_000 || timestamp(capture.report.receivedAt) > now + 1_000) continue;
    for (const offer of capture.report.offers) {
      if (norm(offer.home) !== norm(game.home.name) || norm(offer.away) !== norm(game.away.name) || timestamp(offer.startsAt) !== timestamp(game.startsAt)) continue;
      const key = `${offer.bookKey}:${offer.market}`;
      const state: NflGameMarket["state"] = game.status !== "scheduled" || now >= timestamp(game.startsAt) - 120_000 ? "closed"
        : now - timestamp(offer.quotedAt) > MAX_QUOTE_AGE ? "stale" : "fresh";
      const current = latest.get(key);
      if (!current || timestamp(offer.quotedAt) > timestamp(current.quotedAt)
        || timestamp(offer.quotedAt) === timestamp(current.quotedAt) && capture.created_at > current.capturedAt) {
        latest.set(key, { ...offer, state, captureId: capture.id, receivedAt: capture.report.receivedAt, capturedAt: capture.created_at });
      }
    }
  }
  return [...latest.values()].sort((a, b) => a.book.localeCompare(b.book) || a.market.localeCompare(b.market));
}
