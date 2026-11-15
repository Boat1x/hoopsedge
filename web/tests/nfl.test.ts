import { describe, expect, it } from "vitest";
import { addDays, easternDate, nflPregame, nflWeek, selectedDate, validDate } from "@/lib/nfl/dates";
import { parseNflGame, parseNflScoreboard } from "@/lib/nfl/normalize";
import { analyzeNflGame, teamForm } from "@/lib/nfl/model";
import { loadNflSlate, NFL_SCOREBOARD_URL, type NflReader } from "@/lib/nfl/provider";
import type { NflGame } from "@/lib/nfl/types";

const now = new Date("2026-11-15T15:00:00Z");
function raw(id = "1", startsAt = "2026-11-15T18:00:00Z", state = "pre", homeScore: unknown = "24", awayScore: unknown = "17") {
  return { id, date: startsAt, season: { year: 2026, type: 2 }, week: { number: 10 }, competitions: [{ timeValid: true,
    status: { type: { state, completed: state === "post", name: state === "post" ? "STATUS_FINAL" : "STATUS_SCHEDULED", shortDetail: "Scheduled" } },
    competitors: [{ homeAway: "home", team: { id: "1", abbreviation: "BUF", displayName: "Buffalo Bills" }, score: homeScore },
      { homeAway: "away", team: { id: "2", abbreviation: "KC", displayName: "Kansas City Chiefs" }, score: awayScore }],
    odds: [{ details: "Not permitted" }], leaders: [] }] };
}
function history(): NflGame[] { return Array.from({ length: 8 }, (_, i) => parseNflGame(raw(String(i + 10), `${addDays("2026-11-15", -(i + 1) * 7)}T18:00:00Z`, "post"))); }
function reader(games: NflGame[], overrides: Partial<Awaited<ReturnType<NflReader>>> = {}): NflReader {
  return async year => ({ games, rejected: 0, source: { url: `${NFL_SCOREBOARD_URL}?dates=${year}&limit=1000`, fetchedAt: now.toISOString() }, ...overrides });
}

describe("NFL dates and pregame eligibility", () => {
  it("keeps Monday and Tuesday within the same NFL week across DST", () => {
    expect(nflWeek("2026-11-01")).toEqual({ start: "2026-10-28", end: "2026-11-03" });
    expect(nflWeek("2026-11-03")).toEqual(nflWeek("2026-11-01"));
    expect(nflWeek("2026-11-04")).toEqual({ start: "2026-11-04", end: "2026-11-10" });
    expect(easternDate(new Date("2026-11-15T03:00:00Z"))).toBe("2026-11-14");
  });
  it("rejects malformed and far-away dates", () => {
    expect(validDate("2026-02-30")).toBe(false);
    expect(validDate("2028-02-29")).toBe(true);
    expect(selectedDate("2099-01-01", now)).toBe("2026-11-15");
    expect(selectedDate(["2026-11-15"], now)).toBe("2026-11-15");
    expect(() => nflWeek("bad")).toThrow();
  });
  it("closes two minutes before kickoff and never reopens a live/postponed game", () => {
    const game = parseNflGame(raw());
    expect(nflPregame(game, Date.parse(game.startsAt) - 120_001)).toBe(true);
    expect(nflPregame(game, Date.parse(game.startsAt) - 120_000)).toBe(false);
    expect(nflPregame({ ...game, status: "live" }, now.getTime())).toBe(false);
    expect(nflPregame({ ...game, startsAt: "bad" }, now.getTime())).toBe(false);
  });
});

describe("NFL scoreboard normalization", () => {
  it("uses actual scores only after kickoff and discards bookmaker data", () => {
    expect(parseNflGame(raw()).home.score).toBeNull();
    expect(parseNflGame(raw("1", undefined, "in")).home.score).toBe(24);
    expect(JSON.stringify(parseNflGame(raw()))).not.toContain("odds");
  });
  it("refuses invalid final scores, dates, teams, and duplicate rows", () => {
    expect(() => parseNflGame(raw("1", "not-a-date"))).toThrow();
    expect(() => parseNflGame(raw("1", undefined, "post", ""))).toThrow();
    expect(() => parseNflGame(raw("1", undefined, "post", -1))).toThrow();
    expect(() => parseNflScoreboard({})).toThrow();
    expect(parseNflScoreboard({ events: [raw(), raw(), {}] })).toMatchObject({ rejected: 2, games: [{ id: "1" }] });
  });
  it("does not treat delayed or TBD fixtures as open picks", () => {
    const event = raw(); event.competitions[0].status.type.name = "STATUS_POSTPONED";
    expect(parseNflGame(event).status).toBe("postponed");
    event.competitions[0].status.type.name = "STATUS_SCHEDULED"; event.competitions[0].timeValid = false;
    expect(parseNflGame(event).status).toBe("unavailable");
  });
  it("never labels pregame season leader totals as game performance", () => {
    const event = raw();
    const withLeaders = { ...event, competitions: [{ ...event.competitions[0], leaders: [{ displayName: "Passing Leader", leaders: [{ athlete: { displayName: "Quarterback" }, team: { id: "1" }, displayValue: "2500 YDS" }] }] }] };
    expect(parseNflGame(withLeaders).leaders).toEqual([]);
    withLeaders.competitions[0].status.type.state = "in";
    expect(parseNflGame(withLeaders).leaders).toHaveLength(1);
  });
});

describe("NFL recent form baseline", () => {
  it("requires three prior completed regular-season games per team", () => {
    const game = parseNflGame(raw());
    expect(analyzeNflGame(game, history().slice(0, 2), now.getTime()).projection).toBeNull();
    const result = analyzeNflGame(game, history(), now.getTime());
    expect(result.projection).toMatchObject({ homePoints: 24, awayPoints: 17, total: 41 });
    expect(result.homeForm).toMatchObject({ games: 8, wins: 8, losses: 0, scored: 24, allowed: 17 });
  });
  it("excludes future finals, preseason, other seasons, duplicates and current game", () => {
    const games = history();
    const future = parseNflGame(raw("999", "2026-11-16T18:00:00Z", "post", "99", "0"));
    const preseason = { ...future, id: "998", startsAt: "2026-08-01T18:00:00Z", seasonType: 1 };
    const lastYear = { ...future, id: "997", startsAt: "2025-12-01T18:00:00Z", season: 2025 };
    const form = teamForm("1", [...games, games[0], future, preseason, lastYear], now.getTime(), 2026);
    expect(form.games).toBe(8); expect(form.scored).toBe(24);
  });
  it("never manufactures historical forecasts from current results", () => {
    const result = analyzeNflGame(history()[0], history(), now.getTime());
    expect(result.projection).toBeNull();
    expect(result.homeForm.games).toBe(7);
    expect(result.reason).toContain("No pregame forecast was saved");
  });
  it("counts ties separately", () => {
    const tie = parseNflGame(raw("100", "2026-11-08T18:00:00Z", "post", "24", "24"));
    expect(teamForm("1", [tie], now.getTime(), 2026)).toMatchObject({ wins: 0, losses: 0, ties: 1 });
  });
});

describe("NFL collection", () => {
  it("serves this week and derives estimates from earlier season results", async () => {
    const slate = await loadNflSlate("2026-11-15", reader([...history(), parseNflGame(raw())]), now);
    expect(slate.status).toBe("ready"); expect(slate.games).toHaveLength(1);
    expect(slate.games[0].projection?.total).toBe(41);
    expect(slate.weekStart).toBe("2026-11-11");
  });
  it("distinguishes provider failure from an empty schedule", async () => {
    expect((await loadNflSlate("2026-11-15", async () => { throw new Error("offline"); }, now)).status).toBe("unavailable");
    expect((await loadNflSlate("2026-11-15", reader([]), now)).status).toBe("empty");
    expect((await loadNflSlate("2026-11-15", reader([], { rejected: 1 }), now)).status).toBe("partial");
  });
  it("refuses stale and wrong-origin receipts", async () => {
    const stale = { url: `${NFL_SCOREBOARD_URL}?dates=2026&limit=1000`, fetchedAt: "2026-11-15T14:00:00Z" };
    expect((await loadNflSlate("2026-11-15", reader([], { source: stale }), now)).status).toBe("unavailable");
    expect((await loadNflSlate("2026-11-15", reader([], { source: { ...stale, url: "https://example.com", fetchedAt: now.toISOString() } }), now)).status).toBe("unavailable");
  });
  it("collects both years around New Year and uses prior-season history", async () => {
    const years: number[] = [], jan = new Date("2027-01-03T15:00:00Z");
    const slate = await loadNflSlate("2027-01-03", async year => { years.push(year); return { games: [], rejected: 0,
      source: { url: `${NFL_SCOREBOARD_URL}?dates=${year}&limit=1000`, fetchedAt: jan.toISOString() } }; }, jan);
    expect(years.sort()).toEqual([2026, 2027]); expect(slate.status).toBe("empty");
  });
});
