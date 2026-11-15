import { describe, expect, it } from "vitest";
import { parseBoxscore, parseRoster, parseSchedule, parseTeamSchedule } from "@/lib/nhl/normalize";

// Handcrafted provider-shaped fixtures. These are parser contracts, not captured
// live NHL responses or evidence of a verified connection to the league feed.
function scheduled(overrides: Record<string, unknown> = {}) {
  return { id: 2026020101, gameDate: "2026-11-03", startTimeUTC: "2026-11-04T00:00:00Z",
    gameType: 2, gameState: "FUT", gameScheduleState: "OK",
    homeTeam: { id: 3, abbrev: "NYR", placeName: { default: "New York" }, commonName: { default: "Rangers" } },
    awayTeam: { id: 1, abbrev: "NJD", placeName: { default: "New Jersey" }, commonName: { default: "Devils" } }, ...overrides };
}
function schedule(games: unknown[]) { return { gameWeek: [{ date: "2026-11-03", games }] }; }
function history(id: number, gameDate: string, state = "OFF", kind = 2) {
  return scheduled({ id, gameDate, startTimeUTC: `${gameDate}T23:00:00Z`, gameState: state, gameType: kind });
}
function box() {
  return { ...scheduled({ gameDate: "2026-11-01", startTimeUTC: "2026-11-01T23:00:00Z", gameState: "OFF" }),
    homeTeam: { id: 3, score: 3, sog: 28 }, awayTeam: { id: 1, score: 2, sog: 25 },
    gameOutcome: { lastPeriodType: "REG" }, periodDescriptor: { number: 3, periodType: "REG" },
    playerByGameStats: {
      homeTeam: {
        forwards: [{ playerId: 101, name: { default: "Home Forward" }, position: "C", goals: 2, assists: 1, sog: 4, toi: "21:30" }],
        defense: [{ playerId: 102, name: { default: "Home Defender" }, position: "D", goals: 1, assists: 0, sog: 2, toi: "24:05" }],
        goalies: [{ playerId: 103, name: { default: "Home Goalie" }, saveShotsAgainst: "23/25", toi: "60:00", starter: true }],
      },
      awayTeam: {
        forwards: [{ playerId: 201, name: { default: "Away Forward" }, position: "R", goals: 2, assists: 0, sog: 5, toi: "19:15" }],
        defense: [],
        goalies: [{ playerId: 203, name: { default: "Away Goalie" }, saveShotsAgainst: "25/28", toi: "60:00", starter: true }],
      },
    },
  };
}

describe("NHL schedule normalization", () => {
  it("preserves real live and final scores without treating pregame zeroes as results", () => {
    for (const state of ["LIVE", "CRIT", "OFF", "FINAL", "FUT"]) {
      const raw = scheduled({ gameState: state });
      const scored = { ...raw, homeTeam: { ...raw.homeTeam, score: 3 }, awayTeam: { ...raw.awayTeam, score: 1 } };
      const game = parseSchedule(schedule([scored]), "2026-11-03")[0];
      expect(game.score).toEqual(state === "FUT" ? undefined : { home: 3, away: 1 });
    }
    expect(parseSchedule(schedule([scheduled({ gameState: "LIVE" })]), "2026-11-03")[0].score).toBeUndefined();
  });
  it("uses the enclosing daily-feed date when a game omits gameDate, without overriding contradictions", () => {
    const raw = scheduled(); delete (raw as Partial<typeof raw>).gameDate;
    expect(parseSchedule(schedule([raw]), "2026-11-03")[0].gameDate).toBe("2026-11-03");
    expect(() => parseSchedule(schedule([{ ...raw, gameDate: null }]), "2026-11-03")).toThrow();
    expect(() => parseSchedule(schedule([{ ...raw, gameDate: "2026-11-02" }]), "2026-11-03")).toThrow();
  });
  it("retains league identities and a late UTC start on the correct requested date", () => {
    const [game] = parseSchedule(schedule([scheduled()]), "2026-11-03");
    expect(game.id).toBe("2026020101");
    expect(game.gameDate).toBe("2026-11-03");
    expect(game.startTimeUTC).toBe("2026-11-04T00:00:00.000Z");
    expect(game.home).toEqual({ id: "3", abbrev: "NYR", name: "New York Rangers" });
  });

  it("distinguishes explicit no-games days from missing or malformed feed coverage", () => {
    expect(parseSchedule(schedule([]), "2026-11-03")).toEqual([]);
    expect(() => parseSchedule({ gameWeek: [] }, "2026-11-03")).toThrow(/requested schedule date absent/);
    expect(() => parseSchedule({}, "2026-11-03")).toThrow(/gameWeek/);
    expect(() => parseSchedule({ gameWeek: [{ date: "2026-11-03" }] }, "2026-11-03")).toThrow(/schedule games/);
  });

  it("excludes preseason and exhibitions while preserving playoff identity", () => {
    const games = parseSchedule(schedule([scheduled({ gameType: 1 }), scheduled({ id: 2026030101, gameType: 3 }), scheduled({ gameType: 4 }), scheduled({ gameType: 19 })]), "2026-11-03");
    expect(games.map(game => game.gameType)).toEqual([3]);
  });

  it("cannot project a postponed or unconfirmed-time game merely because it has a timestamp", () => {
    const games = parseSchedule(schedule([scheduled({ gameScheduleState: "PPD" }), scheduled({ id: 2026020102, gameTimeState: "TBD" })]), "2026-11-03");
    expect(games.map(game => game.state)).toEqual(["PPD", "TBD"]);
  });

  it("deduplicates identical game IDs and rejects conflicting identities", () => {
    expect(parseSchedule(schedule([scheduled(), scheduled()]), "2026-11-03")).toHaveLength(1);
    expect(() => parseSchedule(schedule([scheduled(), scheduled({ startTimeUTC: "2026-11-04T01:00:00Z" })]), "2026-11-03")).toThrow(/conflicting game id/);
  });

  it("rejects invalid calendars, missing IDs and mismatched game dates", () => {
    expect(() => parseSchedule(schedule([]), "2026-02-30")).toThrow(/date/);
    expect(() => parseSchedule(schedule([scheduled({ id: undefined })]), "2026-11-03")).toThrow(/game id/);
    expect(() => parseSchedule(schedule([scheduled({ gameDate: "2026-11-02" })]), "2026-11-03")).toThrow(/different schedule date/);
    expect(() => parseSchedule(schedule([scheduled({ startTimeUTC: "2026-11-04T25:00:00Z" })]), "2026-11-03")).toThrow(/startTimeUTC/);
  });
});

describe("NHL historical schedules and rosters", () => {
  it("uses only final regular-season games strictly before cutoff, newest first", () => {
    const raw = { games: [history(1, "2026-11-01"), history(2, "2026-11-02"), history(3, "2026-11-03"),
      history(4, "2026-10-30", "LIVE"), history(5, "2026-10-29", "OFF", 1), history(6, "2026-10-28", "OFF", 3), history(2, "2026-11-02")] };
    expect(parseTeamSchedule(raw, "3", "2026-11-03").map(game => game.id)).toEqual(["2", "1"]);
    expect(() => parseTeamSchedule(raw, "9", "2026-11-03")).toThrow(/different team/);
  });

  it("does not treat missing team schedule coverage as an empty history", () => {
    expect(parseTeamSchedule({ games: [] }, "3", "2026-11-03")).toEqual([]);
    expect(() => parseTeamSchedule({}, "3", "2026-11-03")).toThrow(/team schedule games/);
  });

  it("normalizes roster membership without inventing a lineup or starting-goalie status", () => {
    const raw = { forwards: [{ id: 101, firstName: { default: "Sample" }, lastName: { default: "Center" }, positionCode: "C" }],
      defensemen: [], goalies: [{ id: 103, firstName: { default: "Sample" }, lastName: { default: "Goalie" } }] };
    const players = parseRoster(raw, "3");
    expect(players).toEqual([{ id: "101", teamId: "3", name: "Sample Center", position: "C" },
      { id: "103", teamId: "3", name: "Sample Goalie", position: "G" }]);
    expect(players[1]).not.toHaveProperty("starter");
    expect(() => parseRoster({ ...raw, goalies: undefined }, "3")).toThrow(/roster goalies/);
    expect(() => parseRoster({ ...raw, goalies: [{ ...raw.goalies[0], positionCode: "C" }] }, "3")).toThrow(/conflicts/);
  });
});

describe("NHL boxscore settlement normalization", () => {
  it("preserves regulation scores, official player stats and fractional ice time", () => {
    const parsed = parseBoxscore(box());
    expect([parsed.homeRegulationGoals, parsed.awayRegulationGoals]).toEqual([3, 2]);
    expect(parsed.skaters[0].toiMinutes).toBe(21.5);
    expect(parsed.goalies[0]).toMatchObject({ saves: 23, shotsAgainst: 25, starter: true });
  });

  it("recovers the regulation tie after OT without deleting the actual OT player goal", () => {
    const raw = box(); raw.gameOutcome.lastPeriodType = "OT"; raw.periodDescriptor = { number: 4, periodType: "OT" };
    const parsed = parseBoxscore(raw);
    expect([parsed.homeRegulationGoals, parsed.awayRegulationGoals]).toEqual([2, 2]);
    expect(parsed.skaters.filter(player => player.teamId === "3").reduce((sum, player) => sum + player.goals, 0)).toBe(3);
  });

  it("removes exactly one shootout team marker without manufacturing any player events", () => {
    const raw = box(); raw.gameOutcome.lastPeriodType = "SO"; raw.periodDescriptor = { number: 5, periodType: "SO" };
    raw.playerByGameStats.homeTeam.forwards[0].goals = 1;
    raw.playerByGameStats.awayTeam.goalies[0].saveShotsAgainst = "26/28";
    const parsed = parseBoxscore(raw);
    expect([parsed.homeRegulationGoals, parsed.awayRegulationGoals]).toEqual([2, 2]);
    expect(parsed.skaters.filter(player => player.teamId === "3").reduce((sum, player) => sum + player.goals, 0)).toBe(2);
    expect(parsed.skaters[0].shots).toBe(4);
    expect(parsed.goalies[1].saves).toBe(26);
  });

  it("handles an away OT winner and rejects impossible tie-break margins", () => {
    const raw = box(); raw.homeTeam.score = 2; raw.awayTeam.score = 3;
    raw.gameOutcome.lastPeriodType = "OT"; raw.periodDescriptor = { number: 4, periodType: "OT" };
    expect(parseBoxscore(raw)).toMatchObject({ homeRegulationGoals: 2, awayRegulationGoals: 2 });
    raw.awayTeam.score = 5;
    expect(() => parseBoxscore(raw)).toThrow(/margin must be one/);
  });

  it("requires final regulation-season data and explicit coherent period coverage", () => {
    expect(() => parseBoxscore({ ...box(), gameState: "LIVE" })).toThrow(/not final/);
    expect(() => parseBoxscore({ ...box(), gameType: 3 })).toThrow(/regular-season/);
    expect(() => parseBoxscore({ ...box(), gameOutcome: undefined, periodDescriptor: undefined })).toThrow(/period type/);
    expect(() => parseBoxscore({ ...box(), gameOutcome: { lastPeriodType: "SO" } })).toThrow(/conflicting/);
    const tied = box(); tied.homeTeam.score = 2;
    expect(() => parseBoxscore(tied)).toThrow(/final score is tied/);
  });

  it("does not silently replace missing, invalid or contradictory stats with zero", () => {
    const missing = box(); delete (missing.homeTeam as Partial<typeof missing.homeTeam>).sog;
    expect(() => parseBoxscore(missing)).toThrow(/home shots/);
    const invalid = box(); invalid.playerByGameStats.homeTeam.forwards[0].goals = 5;
    const flagged = parseBoxscore(invalid);
    expect(flagged.qualityWarnings?.join(' ')).toContain('goals exceed shots');
    expect(flagged.skaters[0].goals).toBeGreaterThan(flagged.skaters[0].shots);
    const goalie = box(); goalie.playerByGameStats.homeTeam.goalies[0].saveShotsAgainst = "26/25";
    expect(() => parseBoxscore(goalie)).toThrow(/saves exceed shots/);
    const contradictory = box(); Object.assign(contradictory.playerByGameStats.homeTeam.goalies[0], { saves: 22 });
    expect(() => parseBoxscore(contradictory)).toThrow(/conflicting goalie saves/);
  });

  it("requires an explicit historical starter and deduplicates repeated stat rows", () => {
    const raw = box(); const home = raw.playerByGameStats.homeTeam;
    home.forwards.push({ ...home.forwards[0] });
    expect(parseBoxscore(raw).skaters.filter(player => player.playerId === "101")).toHaveLength(1);
    delete (home.goalies[0] as Partial<typeof home.goalies[0]>).starter;
    expect(() => parseBoxscore(raw)).toThrow(/starter flag/);
  });

  it("accepts missing/null redundant goalie fields when an authoritative saves/shots pair is present", () => {
    const raw = box();
    Object.assign(raw.playerByGameStats.homeTeam.goalies[0], { saves: null, shotsAgainst: null });
    expect(parseBoxscore(raw).goalies[0]).toMatchObject({ saves: 23, shotsAgainst: 25 });
    Object.assign(raw.playerByGameStats.homeTeam.goalies[0], { shotsAgainst: 24 });
    expect(() => parseBoxscore(raw)).toThrow(/conflicting goalie shots against/);
  });

  it("omits explicit unused backups without inventing missing save counts", () => {
    const raw = box();
    const backup = { playerId: 104, name: { default: "Unused Backup" }, toi: "00:00", starter: false };
    Object.assign(raw.playerByGameStats.homeTeam, { goalies: [...raw.playerByGameStats.homeTeam.goalies, backup] });
    expect(parseBoxscore(raw).goalies.map(player => player.playerId)).toEqual(["103", "203"]);
    Object.assign(raw.playerByGameStats.homeTeam, { goalies: [backup] });
    expect(() => parseBoxscore(raw)).toThrow(/missing player stats|historical starter/);
  });
});
