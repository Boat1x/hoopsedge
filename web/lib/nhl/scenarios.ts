import { convolvePmfs, nhlScoreDistribution, poissonPmf, predictiveCountPmf, NHL_PREDICTIVE_VERSION } from "./model";
import predictiveParameters from "./predictive-parameters.json";
import type { NhlGame, NhlPlayerProjection, NhlProjection } from "./types";

export const NHL_SCENARIO_VERSION = "nhl-sensitivity-v1";
export interface NhlScenario {
  homeGoalieId?: string;
  awayGoalieId?: string;
  /** Zero is an absence scenario; no replacement/line redistribution is inferred. */
  minutes?: Record<string, number>;
}
export interface NhlScenarioResult {
  version: string;
  status: "experimental";
  assumptions: string[];
  homeExpectedGoals: number;
  awayExpectedGoals: number;
  scores: ReturnType<typeof nhlScoreDistribution>;
  players: NhlPlayerProjection[];
}

/** Sensitivity analysis only. The published baseline is never changed or promoted. */
export function calculateNhlScenario(game: NhlGame, baseline: NhlProjection, scenario: NhlScenario): NhlScenarioResult {
  if (game.gameType !== 2) throw new RangeError("Scenarios support regular-season games only.");
  const assumptions = [
    "Experimental sensitivity, not a validated forecast or a confirmed lineup.",
    "Goalie adjustments scale opposing regulation scoring by the selected goalie's shrunk concession probability relative to the disclosed save prior. Shot quality is unavailable; this is not a fitted goalie effect.",
    "Ice-time changes scale only that player's marginal rates. Team scoring, teammates and replacement minutes are unchanged.",
    "The baseline combined OT/shootout tie-break assumption is retained. No separate OT or shootout probability is estimated.",
  ];
  const goalieFactor = (playerId: string | undefined, teamId: string) => {
    if (!playerId) return 1;
    const player = baseline.players.find(p => p.playerId === playerId && p.teamId === teamId && p.kind === "goalie");
    const p = player?.goalie?.saveProbability;
    const prior = baseline.assumptions.goalieSaveProbabilityPrior;
    if (p == null || !Number.isFinite(p) || p < 0 || p > 1 || !Number.isFinite(prior) || prior <= 0 || prior >= 1) {
      throw new RangeError("Selected goalie has no usable save-probability input for this team.");
    }
    assumptions.push(`${player!.name}: conditional on starting, unconfirmed; ${player!.sampleGames} historical starts.`);
    return (1 - p) / (1 - prior);
  };
  const homeExpectedGoals = baseline.homeExpectedGoals * goalieFactor(scenario.awayGoalieId, game.away.id);
  const awayExpectedGoals = baseline.awayExpectedGoals * goalieFactor(scenario.homeGoalieId, game.home.id);
  if (![homeExpectedGoals, awayExpectedGoals].every(n => Number.isFinite(n) && n >= 0 && n <= 15)) {
    throw new RangeError("Scenario scoring is outside the supported research range.");
  }
  const minutes = scenario.minutes ?? {};
  if (Object.keys(minutes).length > baseline.players.length) throw new RangeError("Too many player adjustments.");
  for (const [id, value] of Object.entries(minutes)) {
    const player = baseline.players.find(p => p.playerId === id && p.kind === "skater");
    if (!player || !Number.isFinite(value) || value < 0 || value > 40 || player.expectedToiMinutes <= 0) {
      throw new RangeError("Ice time needs a known skater and a value from 0 to 40 minutes.");
    }
  }
  const players = baseline.players.map(player => {
    const minutesOverride = Object.hasOwn(minutes, player.playerId) ? minutes[player.playerId] : undefined;
    if (minutesOverride == null) return player;
    const ratio = minutesOverride / player.expectedToiMinutes;
    const markets = player.markets.filter(m => m.stat !== "points").map(m => ({ ...m, mean: m.mean * ratio, pmf: baseline.modelVersion === NHL_PREDICTIVE_VERSION ? predictiveCountPmf(m.mean * ratio, predictiveParameters.countDispersion[m.stat]) : poissonPmf(m.mean * ratio) }));
    const goals = markets.find(m => m.stat === "goals"), assists = markets.find(m => m.stat === "assists");
    if (goals && assists) markets.push({ stat: "points", mean: goals.mean + assists.mean, pmf: baseline.modelVersion === NHL_PREDICTIVE_VERSION ? predictiveCountPmf(goals.mean + assists.mean, predictiveParameters.countDispersion.points) : convolvePmfs(goals.pmf, assists.pmf) });
    return { ...player, expectedToiMinutes: minutesOverride, markets };
  });
  return { version: NHL_SCENARIO_VERSION, status: "experimental", assumptions,
    homeExpectedGoals, awayExpectedGoals, scores: nhlScoreDistribution(homeExpectedGoals, awayExpectedGoals), players };
}

export function predictionInterval(pmf: number[], coverage = .8): [number, number] {
  if (!(coverage > 0 && coverage < 1) || !pmf.length || pmf.some(p => !Number.isFinite(p) || p < 0)
    || Math.abs(pmf.reduce((a, b) => a + b, 0) - 1) > 1e-8) throw new RangeError("Invalid probability distribution or coverage.");
  const quantile = (q: number) => {
    let cumulative = 0;
    for (let i = 0; i < pmf.length; i++) { cumulative += pmf[i]; if (cumulative >= q) return i; }
    return pmf.length - 1;
  };
  return [quantile((1 - coverage) / 2), quantile(1 - (1 - coverage) / 2)];
}

/** Regulation scores, explicitly excluding the deciding OT/SO marker. */
export function likelyRegulationScores(homeMean: number, awayMean: number) {
  const home = poissonPmf(homeMean), away = poissonPmf(awayMean);
  return home.flatMap((p, h) => away.map((q, a) => ({ home: h, away: a, probability: p * q })))
    .sort((a, b) => b.probability - a.probability || a.home - b.home || a.away - b.away).slice(0, 5);
}
