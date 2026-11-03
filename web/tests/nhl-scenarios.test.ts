import { describe, expect, it } from "vitest";
import { createDemoNhlSlate } from "@/lib/nhl/demo";
import { calculateNhlScenario, likelyRegulationScores, predictionInterval } from "@/lib/nhl/scenarios";

const { game, projection: baseline } = createDemoNhlSlate(new Date("2026-11-03T14:00:00Z")).games[0];
const p = baseline!;
describe("NHL sensitivity scenarios", () => {
  it("preserves baseline scores without overrides and never mutates the source", () => {
    const before = JSON.stringify(p);
    const result = calculateNhlScenario(game, p, {});
    expect(result.scores.moneyline).toEqual(p.moneyline);
    expect(result.scores.expectedTotal).toBe(p.expectedTotal);
    expect(JSON.stringify(p)).toBe(before);
  });
  it("conditions opposing goals on goalie quality while retaining unconfirmed status", () => {
    const goalie = p.players.find(p => p.kind === "goalie" && p.teamId === game.home.id)!;
    const result = calculateNhlScenario(game, p, { homeGoalieId: goalie.playerId });
    expect(result.homeExpectedGoals).toBe(p.homeExpectedGoals);
    expect(result.awayExpectedGoals).toBeCloseTo(p.awayExpectedGoals * (1 - goalie.goalie!.saveProbability) / .1);
    expect(result.scores.moneyline.homeWin + result.scores.moneyline.awayWin).toBeCloseTo(1, 12);
    expect(result.status).toBe("experimental");
    expect(result.players.find(p => p.playerId === goalie.playerId)?.starterStatus).toBe("unconfirmed");
    expect(goalie.goalie!.expectedShotsAgainst - goalie.markets[0].mean).toBeCloseTo(goalie.goalie!.expectedGoalsAgainst);
  });
  it("scales skater rates, preserves points identity and makes absence a zero distribution", () => {
    const skater = p.players.find(p => p.kind === "skater")!;
    const adjusted = calculateNhlScenario(game, p, { minutes: { [skater.playerId]: skater.expectedToiMinutes / 2 } });
    const player = adjusted.players.find(p => p.playerId === skater.playerId)!;
    expect(player.markets.find(m => m.stat === "shots_on_goal")!.mean).toBeCloseTo(skater.markets[0].mean / 2);
    expect(player.markets.find(m => m.stat === "points")!.mean).toBeCloseTo(player.markets.find(m => m.stat === "goals")!.mean + player.markets.find(m => m.stat === "assists")!.mean);
    expect(adjusted.scores.expectedTotal).toBe(p.expectedTotal);
    const absent = calculateNhlScenario(game, p, { minutes: { [skater.playerId]: 0 } });
    expect(absent.players.find(p => p.playerId === skater.playerId)!.markets.every(m => m.mean === 0 && m.pmf[0] === 1)).toBe(true);
  });
  it("rejects invalid and cross-team scenarios", () => {
    const away = p.players.find(p => p.kind === "goalie" && p.teamId === game.away.id)!;
    const skater = p.players.find(p => p.kind === "skater")!;
    expect(() => calculateNhlScenario(game, p, { homeGoalieId: away.playerId })).toThrow();
    for (const value of [-1, NaN, Infinity, 41]) expect(() => calculateNhlScenario(game, p, { minutes: { [skater.playerId]: value } })).toThrow();
    expect(() => calculateNhlScenario(game, p, { minutes: { missing: 20 } })).toThrow();
    expect(() => calculateNhlScenario({ ...game, gameType: 3 }, p, {})).toThrow();
  });
  it("returns discrete equal-tail ranges and sorted score probabilities", () => {
    expect(predictionInterval([.1, .8, .1])).toEqual([0, 1]);
    expect(() => predictionInterval([.2, .2])).toThrow();
    const scores = likelyRegulationScores(3, 2.5);
    expect(scores).toHaveLength(5);
    expect(scores[0].probability).toBeGreaterThanOrEqual(scores[4].probability);
  });
});
