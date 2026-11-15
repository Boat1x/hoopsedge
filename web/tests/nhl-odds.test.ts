import { describe, expect, it } from "vitest";
import { nhlQuoteStatus, nhlRecordedOdds } from "@/lib/nhl/odds";
import type { NhlGame } from "@/lib/nhl/types";

const game: NhlGame = { id: "2026020326", gameDate: "2026-11-15", startTimeUTC: "2026-11-16T00:30:00Z", gameType: 2, state: "FUT",
  home: { id: "4", abbrev: "PHI", name: "Philadelphia Flyers" }, away: { id: "22", abbrev: "EDM", name: "Edmonton Oilers" } };
const now = Date.parse("2026-11-15T16:00:00Z");
function capture() {
  return { id: "capture", created_at: "2026-11-15T15:59:00Z", report: { schema: "slide-market-capture-v1", sport: "NHL", source: "the-odds-api", receivedAt: "2026-11-15T15:58:59Z",
    estimates: ["home", "away"].map(side => ({ id: `nhl:${game.id}:${side}`, eventId: game.id, market: "moneyline", line: null, selection: side, participant: game[side as "home" | "away"].name })),
    offers: ["home", "away"].map(side => ({ candidateId: `nhl:${game.id}:${side}`, eventId: "provider-game", bookKey: "draftkings", book: "DraftKings",
      price: side === "home" ? 120 : -140, oppositePrice: side === "home" ? -140 : 120, quotedAt: "2026-11-15T15:58:00Z",
      providerStartsAt: game.startTimeUTC, cutoffAt: "2026-11-16T00:28:00Z" })) } };
}
describe("recorded NHL sportsbook prices", () => {
  it("preserves both sides, book and original timestamp, and ages a quote without relabeling it", () => {
    const [quote] = nhlRecordedOdds(capture(), game, now);
    expect(quote).toMatchObject({ home: 120, away: -140, book: "DraftKings", quotedAt: "2026-11-15T15:58:00Z" });
    expect(nhlQuoteStatus(quote, game, now)).toBe("recent");
    expect(nhlQuoteStatus(quote, game, now + 21 * 60_000)).toBe("stale");
    expect(nhlQuoteStatus(quote, { ...game, state: "LIVE" }, now)).toBe("closed");
    expect(nhlQuoteStatus(quote, game, Date.parse(quote.cutoffAt))).toBe("closed");
  });
  it("rejects different games, teams, start times, missing sides and conflicting duplicate books", () => {
    expect(nhlRecordedOdds(capture(), { ...game, id: "other" }, now)).toEqual([]);
    expect(nhlRecordedOdds(capture(), { ...game, home: game.away }, now)).toEqual([]);
    expect(nhlRecordedOdds(capture(), { ...game, startTimeUTC: "2026-11-17T00:30:00Z" }, now)).toEqual([]);
    const oneSide = capture(); oneSide.report.offers.pop();
    expect(nhlRecordedOdds(oneSide, game, now)).toEqual([]);
    const duplicate = capture(); duplicate.report.offers.push(duplicate.report.offers[0]);
    expect(nhlRecordedOdds(duplicate, game, now)).toEqual([]);
    const mismatch = capture(); mismatch.report.offers[0].oppositePrice = -150;
    expect(nhlRecordedOdds(mismatch, game, now)).toEqual([]);
  });
  it("never accepts future capture/quote evidence or invalid American odds", () => {
    const future = capture(); future.created_at = "2026-11-15T17:00:00Z";
    expect(nhlRecordedOdds(future, game, now)).toEqual([]);
    const quote = capture(); quote.report.offers[0].quotedAt = "2026-11-15T16:05:00Z";
    expect(nhlRecordedOdds(quote, game, now)).toEqual([]);
    const invalid = capture(); invalid.report.offers[0].price = 0;
    expect(nhlRecordedOdds(invalid, game, now)).toEqual([]);
    expect(nhlRecordedOdds({ report: {} }, game, now)).toEqual([]);
  });
});
