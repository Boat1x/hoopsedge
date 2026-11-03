import { describe, expect, it } from "vitest";
import { buildNhlProjection, convolvePmfs, evaluateNhlLine, nhlScoreDistribution, poissonPmf } from "@/lib/nhl/model";
import type { NhlGame, NhlHistoryGame, NhlModelInput, NhlRosterPlayer } from "@/lib/nhl/types";

const game: NhlGame = {
  id: "2026020200", gameDate: "2026-11-03", startTimeUTC: "2026-11-04T00:00:00Z",
  home: { id: "3", abbrev: "NYR", name: "New York Rangers" },
  away: { id: "6", abbrev: "BOS", name: "Boston Bruins" }, gameType: 2, state: "FUT",
};
const roster: NhlRosterPlayer[] = [
  { id: "skater-1", teamId: "3", name: "Example Skater", position: "C" },
  { id: "goalie-1", teamId: "3", name: "Example Goalie", position: "G" },
];
function history(date: string, overrides: Partial<NhlHistoryGame> = {}): NhlHistoryGame {
  return {
    id: `game-${date}`, gameDate: date, startTimeUTC: `${date}T22:00:00Z`,
    homeTeamId: "3", awayTeamId: "6", homeRegulationGoals: 2, awayRegulationGoals: 2,
    homeShots: 28, awayShots: 30,
    skaters: [{ playerId: "skater-1", teamId: "3", name: "Example Skater", position: "C",
      shots: 3, goals: 0, assists: 1, toiMinutes: 20 }],
    goalies: [{ playerId: "goalie-1", teamId: "3", name: "Example Goalie",
      saves: 28, shotsAgainst: 30, toiMinutes: 60, starter: true }],
    ...overrides,
  };
}
function input(overrides: Partial<NhlModelInput> = {}): NhlModelInput {
  return { game, asOf: "2026-11-03T12:00:00Z", roster,
    history: [history("2026-10-29"), history("2026-10-31"), history("2026-11-02")], ...overrides };
}
const mass = (pmf: number[]) => pmf.reduce((a, b) => a + b, 0);
const mean = (pmf: number[]) => pmf.reduce((a, b, i) => a + b * i, 0);

describe("NHL discrete probability math", () => {
  it.each([0, 0.02, 3, 30, 1_000])("normalizes the Poisson PMF and preserves its mean (%s)", lambda => {
    const pmf = poissonPmf(lambda);
    expect(mass(pmf)).toBeCloseTo(1, 12);
    expect(mean(pmf)).toBeCloseTo(lambda, 9);
    expect(pmf.every(p => p >= 0 && Number.isFinite(p))).toBe(true);
  });

  it("keeps regulation's draw and resolves every full-game tie with one team goal", () => {
    const result = nhlScoreDistribution(2.8, 3.2);
    expect(Object.values(result.regulation).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(result.moneyline.homeWin + result.moneyline.awayWin).toBeCloseTo(1, 12);
    expect(result.regulation.draw).toBeGreaterThan(0);
    expect(result.moneyline.homeWin).toBeGreaterThan(result.regulation.homeWin);
    expect(mass(result.totalPmf)).toBeCloseTo(1, 12);
    expect(result.totalPmf[0]).toBe(0);
    expect(result.expectedTotal).toBeCloseTo(6 + result.regulation.draw, 12);
    expect(mean(result.totalPmf)).toBeCloseTo(result.expectedTotal, 12);
    expect(result.homeExpectedFinalGoals + result.awayExpectedFinalGoals).toBeCloseTo(result.expectedTotal, 12);
  });

  it("uses a symmetric tie-break and exactly one final goal when regulation rates are zero", () => {
    const result = nhlScoreDistribution(0, 0);
    expect(result.regulation).toEqual({ homeWin: 0, draw: 1, awayWin: 0 });
    expect(result.moneyline).toEqual({ homeWin: 0.5, awayWin: 0.5 });
    expect(result.totalPmf).toEqual([0, 1]);
  });

  it("prices integer pushes separately and calculates fair odds conditional on a decision", () => {
    const pmf = poissonPmf(6);
    const over = evaluateNhlLine(pmf, 6, "over"), under = evaluateNhlLine(pmf, 6, "under");
    expect(over.push).toBeCloseTo(pmf[6], 12);
    expect(over.win + under.win + over.push).toBeCloseTo(1, 12);
    expect(over.loss).toBeCloseTo(under.win, 12);
    expect(over.fairDecimal).toBeCloseTo((1 - over.push) / over.win, 12);
    expect(over.fairDecimal).not.toBeCloseTo(1 / over.win, 4);
    expect(evaluateNhlLine(pmf, 6.5, "over").push).toBe(0);
    expect(evaluateNhlLine([1], 0.5, "over").fairDecimal).toBeNull();
  });

  it("convolves goal and assist marginals without losing mass or expected points", () => {
    const points = convolvePmfs(poissonPmf(0.4), poissonPmf(0.7));
    expect(mass(points)).toBeCloseTo(1, 12);
    expect(mean(points)).toBeCloseTo(1.1, 12);
    expect(points[0]).toBeCloseTo(Math.exp(-1.1), 12);
  });

  it("rejects invalid means, lines and non-probability arrays", () => {
    for (const lambda of [-1, NaN, Infinity, 1_001]) expect(() => poissonPmf(lambda)).toThrow(RangeError);
    for (const line of [-0.5, NaN, Infinity]) expect(() => evaluateNhlLine([1], line, "over")).toThrow(RangeError);
    for (const pmf of [[], [-0.2, 1.2], [0.2, 0.2], [NaN], [Infinity]]) {
      expect(() => evaluateNhlLine(pmf, 0.5, "over")).toThrow(RangeError);
    }
  });
});

describe("NHL pregame baseline", () => {
  it("excludes same-day and later games, duplicates, and timestamp/date mismatches", () => {
    const earlier = history("2026-10-31");
    const projection = buildNhlProjection(input({ history: [earlier, earlier,
      history("2026-11-03"), history("2026-11-04"),
      history("2026-10-30", { startTimeUTC: "2026-11-01T22:00:00Z" }),
      history("2026-10-29", { completedAt: "2026-11-04T00:00:00Z" }),
    ] }));
    expect(projection.sample).toEqual({ homeGames: 1, awayGames: 1, excludedGames: 5 });
    expect(projection.players.every(p => p.sampleGames === 1)).toBe(true);
  });

  it("uses the as-of Eastern calendar date, not its UTC date, as a second cutoff", () => {
    const projection = buildNhlProjection(input({ asOf: "2026-11-03T02:00:00Z" }));
    // This timestamp is still November 2 in New York: November 2 history is excluded.
    expect(projection.sample).toEqual({ homeGames: 2, awayGames: 2, excludedGames: 1 });
  });

  it("is deterministic, labels low samples and does not invent projections for missing players", () => {
    const value = input({ roster: [...roster,
      { id: "new-player", teamId: "6", name: "No History", position: "D" }] });
    const projection = buildNhlProjection(value);
    expect(projection).toEqual(buildNhlProjection(value));
    expect(projection.status).toBe("baseline");
    expect(projection.players).toHaveLength(2);
    expect(projection.players.every(p => p.lowSample)).toBe(true);
    expect(projection.warnings.join(" ")).toContain("no usable prior appearances");
    expect(projection.warnings.join(" ")).toContain("Small team sample");
    expect(projection.limits.join(" ")).toContain("not a coherent joint game simulation");
  });

  it("keeps the OT/SO deciding team goal out of player goal and point distributions", () => {
    const projection = buildNhlProjection(input());
    const skater = projection.players.find(p => p.kind === "skater")!;
    const goals = skater.markets.find(m => m.stat === "goals")!;
    const assists = skater.markets.find(m => m.stat === "assists")!;
    const points = skater.markets.find(m => m.stat === "points")!;
    expect(projection.expectedTotal).toBeGreaterThan(projection.homeExpectedGoals + projection.awayExpectedGoals);
    expect(projection.totalPmf[0]).toBe(0);
    expect(goals.pmf[0]).toBeGreaterThan(0.95); // Prior-only goal rate; no artificial deciding goal.
    expect(points.mean).toBeCloseTo(goals.mean + assists.mean, 12);
    expect(points.pmf).toEqual(convolvePmfs(goals.pmf, assists.pmf));
    expect(mean(points.pmf)).toBeCloseTo(points.mean, 12);
  });

  it("presents goalie saves only as an unconfirmed 60-minute starting scenario", () => {
    const projection = buildNhlProjection(input());
    const goalie = projection.players.find(p => p.kind === "goalie")!;
    expect(goalie.starterStatus).toBe("unconfirmed");
    expect(goalie.conditionalOnStarting).toBe(true);
    expect(goalie.expectedToiMinutes).toBe(60);
    expect(goalie.markets.map(m => m.stat)).toEqual(["saves"]);
    expect(mass(goalie.markets[0].pmf)).toBeCloseTo(1, 12);
    expect(mean(goalie.markets[0].pmf)).toBeCloseTo(goalie.markets[0].mean, 10);
    expect(projection.warnings.join(" ")).toContain("No starter is confirmed");
  });

  it("does not treat relief-only goalie history as evidence for a starting scenario", () => {
    const row = history("2026-10-31");
    row.goalies[0].starter = false;
    expect(buildNhlProjection(input({ history: [row] })).players.some(p => p.kind === "goalie")).toBe(false);
  });

  it("uses save probability rather than counting a high-workload goalie's shot volume twice", () => {
    const records = ["2026-10-29", "2026-10-31", "2026-11-02"].map(date => {
      const row = history(date, { awayShots: 50 });
      row.goalies[0] = { ...row.goalies[0], shotsAgainst: 50, saves: 48 };
      return row;
    });
    const result = buildNhlProjection(input({ history: records }));
    const projectedShotsAgainst = (3 * 50 + result.assumptions.teamPriorGames * result.assumptions.teamShotsPrior)
      / (3 + result.assumptions.teamPriorGames);
    const saveProbability = (3 * 48 + result.assumptions.goaliePriorShots * result.assumptions.goalieSaveProbabilityPrior)
      / (3 * 50 + result.assumptions.goaliePriorShots);
    const expected = result.players.find(p => p.kind === "goalie")!.markets[0].mean;
    expect(expected).toBeLessThanOrEqual(projectedShotsAgainst);
    expect(expected).toBeCloseTo(projectedShotsAgainst * saveProbability, 12);

    const lowerSaveProbability = records.map(row => ({ ...row, awayRegulationGoals: 10,
      goalies: row.goalies.map(goalie => ({ ...goalie, saves: 40 })) }));
    const lowerResult = buildNhlProjection(input({ history: lowerSaveProbability }));
    expect(lowerResult.players.find(p => p.kind === "goalie")!.markets[0].mean).toBeLessThan(expected);
  });

  it("ignores invalid player rows and preserves stable league identities over matching names", () => {
    const row = history("2026-10-31");
    row.skaters[0].goals = 4; // More goals than shots: invalid.
    row.skaters.push({ ...row.skaters[0], playerId: "different-person", goals: 0 });
    const projection = buildNhlProjection(input({ history: [row] }));
    expect(projection.players.some(p => p.playerId === "skater-1")).toBe(false);
    expect(projection.warnings.join(" ")).toContain("invalid or duplicate player history");
  });

  it("discloses configurable priors and changes only the explicit home-rate adjustment", () => {
    const base = buildNhlProjection(input());
    const adjusted = buildNhlProjection(input({ options: { homeAdvantage: 1.1, teamPriorGames: 8 } }));
    expect(adjusted.homeExpectedGoals).toBeCloseTo(base.homeExpectedGoals * 1.1, 12);
    expect(adjusted.awayExpectedGoals).toBe(base.awayExpectedGoals);
    expect(adjusted.assumptions.homeAdvantage).toBe(1.1);
  });

  it("rejects invalid request clocks, dates and assumptions", () => {
    expect(() => buildNhlProjection(input({ asOf: "not-a-date" }))).toThrow(RangeError);
    expect(() => buildNhlProjection(input({ asOf: "2026-11-03T12:00:00" }))).toThrow(RangeError);
    expect(() => buildNhlProjection(input({ game: { ...game, gameDate: "2026-02-30" } }))).toThrow(RangeError);
    expect(() => buildNhlProjection(input({ game: { ...game, gameDate: "2026-11-04" } }))).toThrow(RangeError);
    expect(() => buildNhlProjection(input({ options: { teamGoalsPrior: NaN } }))).toThrow(RangeError);
    expect(() => buildNhlProjection(input({ options: { maxTeamGames: 2.5 } }))).toThrow(RangeError);
    expect(() => buildNhlProjection(input({ options: { goalieSaveProbabilityPrior: 1.1 } }))).toThrow(RangeError);
  });
});
