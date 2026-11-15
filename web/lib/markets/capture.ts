import { createHash } from "node:crypto";
import { sameTeam } from "../teams";

export const GAME_MARKET_SPORTS = { NBA: "basketball_nba", NHL: "icehockey_nhl", NFL: "americanfootball_nfl" } as const;
export type GameMarketSport = keyof typeof GAME_MARKET_SPORTS;
export const GAME_ODDS_MARKETS = "h2h,spreads,totals";
export interface GameMarketEvent { sport: GameMarketSport; home: string; away: string; startsAt: string; status: string }
export type GameMarket = "h2h" | "spreads" | "totals";
export interface GameMarketSide { selection: "home" | "away" | "over" | "under"; price: number; line: number | null }
export interface GameMarketOffer {
  providerEventId: string; home: string; away: string; startsAt: string;
  bookKey: string; book: string; market: GameMarket; quotedAt: string; sides: GameMarketSide[];
}
export interface GameMarketCapture {
  schema: "slide-game-market-capture-v1"; sport: GameMarketSport; source: "the-odds-api";
  scheduledFor: string; receivedAt: string; computedAt: string; sourceSha256: string;
  sourceEvents: unknown[]; offers: GameMarketOffer[]; exclusions: Record<string, number>;
}
export interface StoredGameMarketCapture { id: string; created_at: string; report: GameMarketCapture }
export interface RecordedGameMarket extends GameMarketOffer {
  captureId: string; receivedAt: string; capturedAt: string; providerStartsAt?: string; state: "fresh" | "stale" | "closed";
}
type Obj = Record<string, unknown>;
const object = (value: unknown): Obj | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Obj : null;
const norm = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const timestamp = (value: unknown) => typeof value === "string" ? Date.parse(value) : NaN;
const price = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && Math.abs(value) >= 100 && Math.abs(value) <= 1_000_000;
const line = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1_000 && Number.isInteger(value * 2);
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
const gameDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

/** Only the scheduled publisher calls this; page views read stored captures. */
export function buildGameMarketCapture(sport: GameMarketSport, events: unknown, receivedAt: string, scheduledFor: string, now = Date.now()): GameMarketCapture {
  const received = timestamp(receivedAt), scheduled = timestamp(scheduledFor);
  if (!Object.hasOwn(GAME_MARKET_SPORTS, sport) || !Number.isFinite(now) || !Array.isArray(events) || events.length > 300 || !Number.isFinite(received) || received > now + 1_000 || now - received > 120_000
    || !Number.isFinite(scheduled) || scheduled > received + 1_000 || received - scheduled > 4 * 3_600_000) throw new Error("Invalid game-market capture receipt");
  const offers: GameMarketOffer[] = [], exclusions: Record<string, number> = {};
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
    if (!event || event.sport_key !== GAME_MARKET_SPORTS[sport] || typeof event.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(event.id)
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
        if (!Number.isFinite(quoted) || quoted > received || now - quoted >= MAX_QUOTE_AGE || quoted >= starts - 120_000) { reject("stale_or_invalid_quote_time"); continue; }
        if (!Array.isArray(market.outcomes) || market.outcomes.length !== 2) { reject("not_exact_two_way_market"); continue; }
        const outcomes = market.outcomes.map(object);
        if (outcomes.some(outcome => !outcome || typeof outcome.name !== "string" || !price(outcome.price))) { reject("invalid_market_outcome"); continue; }
        const first = outcomes[0]!, second = outcomes[1]!;
        let sides: GameMarketSide[];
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
  return { schema: "slide-game-market-capture-v1", sport, source: "the-odds-api", scheduledFor, receivedAt, computedAt: new Date(now).toISOString(),
    sourceSha256: hash(events), sourceEvents: events, offers, exclusions };
}

/** Rebuild offers from retained evidence rather than trusting saved prices. */
export function storedGameMarketCapture(value: unknown, now = Date.now()): StoredGameMarketCapture | null {
  const row = object(value), report = object(row?.report);
  if (!row || typeof row.id !== "string" || !/^[a-f0-9]{64}$/.test(row.id) || typeof row.created_at !== "string" || !report
    || report.schema !== "slide-game-market-capture-v1" || typeof report.sport !== "string" || !Object.hasOwn(GAME_MARKET_SPORTS, report.sport) || report.source !== "the-odds-api"
    || typeof report.receivedAt !== "string" || typeof report.scheduledFor !== "string" || typeof report.computedAt !== "string"
    || typeof report.sourceSha256 !== "string" || !Array.isArray(report.sourceEvents) || !Array.isArray(report.offers) || report.sourceSha256 !== hash(report.sourceEvents)) return null;
  const created = timestamp(row.created_at), computed = timestamp(report.computedAt);
  if (!Number.isFinite(created) || !Number.isFinite(computed) || created > now || computed > created || timestamp(report.receivedAt) > created || created - computed > 120_000) return null;
  try { return { id: row.id, created_at: row.created_at,
    report: buildGameMarketCapture(report.sport as GameMarketSport, report.sourceEvents, report.receivedAt, report.scheduledFor, computed) }; } catch { return null; }
}

/** A provider event may never borrow a forecast or schedule identity by time alone. */
export function sameGameMarketEvent(game: GameMarketEvent, offer: Pick<GameMarketOffer, "home" | "away" | "startsAt">): boolean {
  const same = (a: string, b: string) => game.sport === "NBA" ? sameTeam(a, b) : norm(a) === norm(b);
  return !!norm(game.home) && !!norm(game.away) && !same(game.home, game.away)
    && same(offer.home, game.home) && same(offer.away, game.away)
    && Number.isFinite(timestamp(game.startsAt)) && Number.isFinite(timestamp(offer.startsAt))
    && Math.abs(timestamp(offer.startsAt) - timestamp(game.startsAt)) <= (game.sport === "NFL" ? 0 : 15 * 60_000)
    && gameDate.format(new Date(game.startsAt)) === gameDate.format(new Date(offer.startsAt));
}

/** Latest exact book market wins. Changed lines supersede prior contracts;
 * conflicting prices at one source timestamp are withheld rather than guessed. */
export function gameMarketsForEvent(game: GameMarketEvent, captures: StoredGameMarketCapture[], now = Date.now(), scheduleEvents: GameMarketEvent[] = [game]): RecordedGameMarket[] {
  const eligible = captures.filter(capture => capture.report.sport === game.sport && timestamp(capture.created_at) <= now && timestamp(capture.report.receivedAt) <= now);
  const providerIds = new Set<string>();
  for (const capture of eligible) {
    const matching = capture.report.sourceEvents.map(object).filter(event => event && event.sport_key === GAME_MARKET_SPORTS[game.sport]
      && typeof event.id === "string" && typeof event.home_team === "string" && typeof event.away_team === "string" && typeof event.commence_time === "string"
      && sameGameMarketEvent(game, { home: event.home_team, away: event.away_team, startsAt: event.commence_time }));
    if (matching.length > 1) return [];
    matching.forEach(event => providerIds.add(event!.id as string));
  }
  if (providerIds.size !== 1) return [];
  const matchingOffers = eligible.flatMap(capture => capture.report.offers).filter(offer => sameGameMarketEvent(game, offer));
  if (matchingOffers.some(offer => scheduleEvents.filter(peer => peer.sport === game.sport && sameGameMarketEvent(peer, offer)).length !== 1)) return [];
  const effectiveStart = Math.min(timestamp(game.startsAt), ...matchingOffers.map(offer => timestamp(offer.startsAt)));
  const latest = new Map<string, { offer: RecordedGameMarket; conflict: boolean }>();
  const signature = (offer: GameMarketOffer) => JSON.stringify([...offer.sides].sort((a, b) => a.selection.localeCompare(b.selection)));
  for (const capture of eligible) {
    for (const offer of capture.report.offers) {
      if (!sameGameMarketEvent(game, offer)) continue;
      const key = `${offer.bookKey}:${offer.market}`;
      const state: RecordedGameMarket["state"] = game.status !== "scheduled" || now >= effectiveStart - 120_000 ? "closed"
        : now - timestamp(offer.quotedAt) >= MAX_QUOTE_AGE ? "stale" : "fresh";
      const next = { ...offer, startsAt: new Date(effectiveStart).toISOString(), providerStartsAt: offer.startsAt, state, captureId: capture.id, receivedAt: capture.report.receivedAt, capturedAt: capture.created_at };
      const current = latest.get(key);
      if (!current || timestamp(offer.quotedAt) > timestamp(current.offer.quotedAt)) latest.set(key, { offer: next, conflict: false });
      else if (timestamp(offer.quotedAt) === timestamp(current.offer.quotedAt)) {
        const conflict = current.conflict || signature(offer) !== signature(current.offer);
        latest.set(key, { offer: capture.created_at > current.offer.capturedAt ? next : current.offer, conflict });
      }
    }
  }
  return [...latest.values()].filter(row => !row.conflict).map(row => row.offer).sort((a, b) => a.book.localeCompare(b.book) || a.market.localeCompare(b.market));
}
