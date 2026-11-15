import { describe, it, expect } from "vitest";
import { buildNflMarketCapture, nflMarketsForGame, storedNflMarketCapture } from "@/lib/nfl/markets";
import { reserveProxy, validateRequest, BOOKS } from "@/lib/publisher/odds";
import type { NflGame } from "@/lib/nfl/types";
import type { QuoteEvent } from "@/lib/quant/capture";

const now = Date.parse("2026-11-15T16:00:00Z"), received = "2026-11-15T15:59:59Z", due = "2026-11-15T15:41:00Z";
const event: QuoteEvent = { id: "provider1", sport_key: "americanfootball_nfl", commence_time: "2026-11-15T18:00:00Z", home_team: "Buffalo Bills", away_team: "Kansas City Chiefs",
  bookmakers: [{ key: "draftkings", title: "DraftKings", last_update: "2026-11-15T15:59:50Z", markets: [
    { key: "h2h", outcomes: [{ name: "Buffalo Bills", price: -150 }, { name: "Kansas City Chiefs", price: 130 }] },
    { key: "spreads", outcomes: [{ name: "Buffalo Bills", price: -110, point: -3.5 }, { name: "Kansas City Chiefs", price: -110, point: 3.5 }] },
    { key: "totals", outcomes: [{ name: "Over", price: -115, point: 47.5 }, { name: "Under", price: -105, point: 47.5 }] },
  ] }] };
const game: NflGame = { id: "123", startsAt: event.commence_time, season: 2026, seasonType: 2, week: 10, status: "scheduled", statusText: "Scheduled", neutral: false, venue: "", broadcast: "", leaders: [],
  home: { id: "2", name: event.home_team, abbr: "BUF", record: "", score: null }, away: { id: "12", name: event.away_team, abbr: "KC", record: "", score: null } };
const capture = () => ({ id: "a".repeat(64), created_at: "2026-11-15T16:00:01Z", report: buildNflMarketCapture([structuredClone(event)], received, due, now) });

describe("NFL matched book contracts", () => {
  it("preserves exact book, kickoff, original quote time and both sides for three markets", () => {
    const report = capture().report;
    expect(report.offers).toHaveLength(3);
    expect(report.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(report.offers[0]).toMatchObject({ bookKey: "draftkings", quotedAt: "2026-11-15T15:59:50.000Z", market: "h2h", sides: [{ selection: "home", price: -150, line: null }, { selection: "away", price: 130, line: null }] });
    expect(report.offers[1].sides.map(side => side.line)).toEqual([-3.5, 3.5]);
    expect(report.offers[2].sides.map(side => side.selection)).toEqual(["over", "under"]);
  });
  it.each(["wrong_sport", "same_team", "bad_start", "closed", "duplicate_id", "duplicate_matchup", "duplicate_book", "stale", "future_quote", "missing_quote"])("rejects %s", kind => {
    const item = structuredClone(event), events = [item];
    if (kind === "wrong_sport") item.sport_key = "basketball_nba";
    if (kind === "same_team") item.home_team = item.away_team;
    if (kind === "bad_start") item.commence_time = "bad";
    if (kind === "closed") item.commence_time = "2026-11-15T16:02:00Z";
    if (kind === "duplicate_id") events.push({ ...structuredClone(item), away_team: "New York Jets" });
    if (kind === "duplicate_matchup") events.push({ ...structuredClone(item), id: "other" });
    if (kind === "duplicate_book") item.bookmakers.push(structuredClone(item.bookmakers[0]));
    if (kind === "stale") item.bookmakers[0].last_update = "2026-11-15T15:30:00Z";
    if (kind === "future_quote") item.bookmakers[0].last_update = "2026-11-15T16:01:00Z";
    if (kind === "missing_quote") item.bookmakers[0].last_update = "";
    const result = buildNflMarketCapture(events, received, due, now);
    expect(result.offers).toHaveLength(0); expect(Object.keys(result.exclusions).length).toBeGreaterThan(0);
  });
  it.each(["draw", "wrong_side", "wrong_spread", "different_total", "invalid_price", "duplicate_market", "moneyline_point"])("withholds malformed %s without contaminating other markets", kind => {
    const item = structuredClone(event), markets = item.bookmakers[0].markets;
    let rejectedMarket = "h2h";
    if (kind === "draw") markets[0].outcomes.push({ name: "Draw", price: 1200 });
    if (kind === "wrong_side") markets[0].outcomes[0].name = "New York Jets";
    if (kind === "wrong_spread") { markets[1].outcomes[0].point = 3.5; rejectedMarket = "spreads"; }
    if (kind === "different_total") { markets[2].outcomes[1].point = 48.5; rejectedMarket = "totals"; }
    if (kind === "invalid_price") markets[0].outcomes[0].price = 0;
    if (kind === "duplicate_market") markets.push(structuredClone(markets[0]));
    if (kind === "moneyline_point") markets[0].outcomes[0].point = 1;
    const result = buildNflMarketCapture([item], received, due, now);
    expect(result.offers).toHaveLength(2); expect(result.offers.some(offer => offer.market === rejectedMarket)).toBe(false);
  });
  it("refuses missing, stale, and postdated original receipts", () => {
    for (const stamp of ["bad", "2026-11-15T15:50:00Z", "2026-11-15T16:00:02Z"]) expect(() => buildNflMarketCapture([event], stamp, due, now)).toThrow();
    expect(() => buildNflMarketCapture([event], received, "2026-11-15T17:00:00Z", now)).toThrow();
  });
});

describe("NFL stored market display", () => {
  it("checks source integrity and derives prices from retained evidence", () => {
    const saved = capture();
    saved.report.offers[0].sides[0].price = 999;
    expect(storedNflMarketCapture(saved)?.report.offers[0].sides[0].price).toBe(-150);
    saved.report.sourceSha256 = "b".repeat(64);
    expect(storedNflMarketCapture(saved)).toBeNull();
  });
  it("retains source integrity after JSONB reorders object keys", () => {
    const saved = capture();
    const reorder = (value: unknown): unknown => Array.isArray(value) ? value.map(reorder) : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reorder(item)])) : value;
    expect(storedNflMarketCapture(reorder(saved))?.report.offers).toHaveLength(3);
  });
  it("requires exact teams, home/away and kickoff before displaying a quote", () => {
    const saved = capture();
    expect(nflMarketsForGame(game, [saved], now + 2_000)).toHaveLength(3);
    expect(nflMarketsForGame({ ...game, home: game.away, away: game.home }, [saved], now + 2_000)).toHaveLength(0);
    expect(nflMarketsForGame({ ...game, startsAt: "2026-11-15T18:05:00Z" }, [saved], now + 2_000)).toHaveLength(0);
  });
  it("marks old quotes stale and started games closed while retaining their original timestamps", () => {
    const saved = capture();
    expect(nflMarketsForGame(game, [saved], now + 1_000)[0].state).toBe("fresh");
    expect(nflMarketsForGame(game, [saved], now + 1_300_000)[0].state).toBe("stale");
    expect(nflMarketsForGame(game, [saved], Date.parse(game.startsAt) - 120_000)[0].state).toBe("closed");
    expect(nflMarketsForGame({ ...game, status: "postponed" }, [saved], now + 1_000)[0].state).toBe("closed");
  });
  it("chooses the latest quote per book and market, including a changed line", () => {
    const first = capture(), next = capture(); next.id = "c".repeat(64); next.created_at = "2026-11-15T16:00:02Z";
    next.report.offers.forEach(offer => { offer.quotedAt = "2026-11-15T16:00:00Z"; });
    next.report.offers[1].sides[0].line = -4;
    expect(nflMarketsForGame(game, [next, first], now + 2_000).find(row => row.market === "spreads")?.sides[0].line).toBe(-4);
  });
  it("does not accept future or late durable report receipts", () => {
    const saved = capture(); saved.created_at = "2026-11-15T17:00:00Z";
    expect(storedNflMarketCapture(saved)).toBeNull();
    expect(nflMarketsForGame(game, [saved], now)).toHaveLength(0);
  });
});

describe("NFL shared publishing budget", () => {
  const body = { path: "/sports/americanfootball_nfl/odds", params: { markets: "h2h,spreads,totals" }, scheduled_for: due };
  it("reserves three credits inside the existing slot and daily caps", () => {
    const request = validateRequest(body, now); expect(request.cost).toBe(3);
    expect(() => reserveProxy({ attempts: { nba: { day: request.day, slot: request.scheduled_for, cost: 98 } } }, request)).toThrow("cap");
    const state = reserveProxy({ attempts: {} }, request); expect(() => reserveProxy(state, request)).toThrow("already");
  });
  it("allows only the complete scheduled game-markets contract and deduplicates optional flags", () => {
    for (const markets of ["h2h", "h2h,spreads,totals,player_points", "totals,spreads,h2h"]) expect(() => validateRequest({ ...body, params: { markets } }, now)).toThrow();
    expect(validateRequest({ ...body, params: { ...body.params, bookmakers: BOOKS, includeLinks: "true" } }, now).key).toBe(validateRequest(body, now).key);
    expect(() => validateRequest({ ...body, path: "/sports/americanfootball_nfl/events/abc/odds" }, now)).toThrow();
  });
});
