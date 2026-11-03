import { buildNhlProjection, nhlScoreDistribution, poissonPmf } from "./model";
import { countCrps } from "./evaluation";
import type { NhlGame, NhlHistoryGame, NhlRosterPlayer, NhlStat } from "./types";

export interface NhlReplayGame {
  game: NhlGame;
  history: NhlHistoryGame;
  homeFinal: number;
  awayFinal: number;
  sourceSha256: string;
}
const average = (a: number[]) => a.length ? a.reduce((a, b) => a + b, 0) / a.length : null;
const logLoss = (p: number) => -Math.log(Math.max(1e-15, p));
function quantile(pmf: number[], q: number) {
  let sum = 0;
  for (let i = 0; i < pmf.length; i++) { sum += pmf[i]; if (sum >= q) return i; }
  return pmf.length - 1;
}
function metrics() { return { n: 0, logLoss: 0, brier: 0, absoluteError: 0, crps: 0, intervalCovered: 0, predictedSum: 0, observedSum: 0 }; }
function countMetric(acc: ReturnType<typeof metrics>, pmf: number[], observed: number, line: number) {
  const mean = pmf.reduce((a, b, i) => a + b * i, 0);
  const over = pmf.reduce((a, b, i) => a + (i > line ? b : 0), 0);
  acc.n++; acc.logLoss += logLoss(pmf[observed] ?? 0); acc.brier += (over - Number(observed > line)) ** 2;
  acc.absoluteError += Math.abs(mean - observed); acc.crps += countCrps(pmf, observed);
  acc.intervalCovered += Number(observed >= quantile(pmf, .1) && observed <= quantile(pmf, .9));
  acc.predictedSum += mean; acc.observedSum += observed;
}
function summarize(m: ReturnType<typeof metrics>) {
  return { n: m.n, countLogLoss: m.n ? m.logLoss / m.n : null, thresholdBrier: m.n ? m.brier / m.n : null,
    mae: m.n ? m.absoluteError / m.n : null, crps: m.n ? m.crps / m.n : null,
    central80Coverage: m.n ? m.intervalCovered / m.n : null, predictedMean: m.n ? m.predictedSum / m.n : null, observedMean: m.n ? m.observedSum / m.n : null };
}

/** Only earlier Eastern dates enter inputs. Target participants/starter are never read here. */
export function replayInputs(target: NhlGame, prior: NhlHistoryGame[]) {
  const select = (team: string) => prior.filter(g => g.gameDate < target.gameDate && [g.homeTeamId, g.awayTeamId].includes(team))
    .sort((a, b) => b.startTimeUTC.localeCompare(a.startTimeUTC) || a.id.localeCompare(b.id)).slice(0, 8);
  const home = select(target.home.id), away = select(target.away.id);
  const history = [...new Map([...home, ...away].map(g => [g.id, g])).values()].sort((a, b) => b.startTimeUTC.localeCompare(a.startTimeUTC));
  const roster = new Map<string, NhlRosterPlayer>();
  for (const g of history) for (const p of [...g.skaters, ...g.goalies.map(p => ({ ...p, position: "G" }))]) {
    if ([target.home.id, target.away.id].includes(p.teamId) && !roster.has(p.playerId)) roster.set(p.playerId, { id: p.playerId, teamId: p.teamId, name: p.name, position: p.position });
  }
  return { history, roster: [...roster.values()], homeGames: home.length, awayGames: away.length };
}

export function runNhlReplay(games: NhlReplayGame[], season: string) {
  const ordered = [...games].sort((a, b) => a.game.startTimeUTC.localeCompare(b.game.startTimeUTC) || a.game.id.localeCompare(b.game.id));
  const seen = new Set<string>();
  for (const row of ordered) {
    if (seen.has(row.game.id) || row.history.id !== row.game.id || row.history.homeTeamId !== row.game.home.id || row.history.awayTeamId !== row.game.away.id
      || row.history.gameDate !== row.game.gameDate || row.game.gameType !== 2 || row.homeFinal === row.awayFinal
      || ![row.homeFinal, row.awayFinal].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 30)
      || !/^[a-f0-9]{64}$/.test(row.sourceSha256)) throw new Error("Invalid, duplicate or mismatched replay game.");
    seen.add(row.game.id);
  }
  const benchmark = nhlScoreDistribution(3, 3);
  const prior: NhlHistoryGame[] = [], rows: { gameId: string; date: string; inputGames: string[]; homeWin: number; outcome: number; total: number; actualTotal: number; logLoss: number; baselineLogLoss: number; rollingHomeProbability: number; rollingHomeLogLoss: number }[] = [];
  const candidateTotals = metrics(), baselineTotals = metrics();
  const players = Object.fromEntries((["shots_on_goal", "goals", "assists", "points", "saves"] as NhlStat[]).map(s => [s, { candidate: metrics(), naive: metrics() }])) as Record<NhlStat, { candidate: ReturnType<typeof metrics>; naive: ReturnType<typeof metrics> }>;
  const thresholds: Record<NhlStat, number> = { shots_on_goal: 2.5, goals: .5, assists: .5, points: .5, saves: 25.5 };
  let skippedWarmup = 0, observedSkaters = 0, coveredSkaters = 0, observedStarters = 0, coveredStarters = 0, invalidSkaterOutcomes = 0;
  const regulationLosses: number[] = [], baselineRegulationLosses: number[] = [];
  for (const target of ordered) {
    const input = replayInputs(target.game, prior);
    if (input.homeGames < 3 || input.awayGames < 3) { skippedWarmup++; prior.push(target.history); continue; }
    const p = buildNhlProjection({ game: target.game, history: input.history, roster: input.roster,
      asOf: new Date(Date.parse(target.game.startTimeUTC) - 7_200_000).toISOString(), options: { maxTeamGames: 8, maxPlayerGames: 8 } });
    if (p.sample.homeGames < 3 || p.sample.awayGames < 3) throw new Error("Replay history failed model eligibility.");
    const outcome = Number(target.homeFinal > target.awayFinal), actualTotal = target.homeFinal + target.awayFinal;
    const earlier = ordered.filter(g => g.game.gameDate < target.game.gameDate);
    const rollingHomeProbability = (earlier.filter(g => g.homeFinal > g.awayFinal).length + 4) / (earlier.length + 8);
    rows.push({ gameId: target.game.id, date: target.game.gameDate, inputGames: input.history.map(g => g.id), homeWin: p.moneyline.homeWin, outcome,
      total: p.expectedTotal, actualTotal, logLoss: logLoss(outcome ? p.moneyline.homeWin : 1 - p.moneyline.homeWin), baselineLogLoss: Math.log(2),
      rollingHomeProbability, rollingHomeLogLoss: logLoss(outcome ? rollingHomeProbability : 1 - rollingHomeProbability) });
    const regulation = target.history.homeRegulationGoals === target.history.awayRegulationGoals ? "draw" : target.history.homeRegulationGoals > target.history.awayRegulationGoals ? "homeWin" : "awayWin";
    regulationLosses.push(logLoss(p.regulation[regulation])); baselineRegulationLosses.push(logLoss(benchmark.regulation[regulation]));
    countMetric(candidateTotals, p.totalPmf, actualTotal, 6.5); countMetric(baselineTotals, benchmark.totalPmf, actualTotal, 6.5);
    for (const actual of target.history.skaters.filter(p => p.toiMinutes > 0)) {
      if (actual.goals > actual.shots) { invalidSkaterOutcomes++; continue; }
      observedSkaters++;
      const predicted = p.players.find(p => p.playerId === actual.playerId && p.teamId === actual.teamId && p.kind === "skater");
      if (!predicted) continue; coveredSkaters++;
      const past = input.history.flatMap(g => g.skaters).filter(p => p.playerId === actual.playerId && p.goals <= p.shots && p.toiMinutes > 0).slice(0, 8);
      for (const market of predicted.markets) {
        const value = (p: typeof actual) => market.stat === "shots_on_goal" ? p.shots : market.stat === "goals" ? p.goals : market.stat === "assists" ? p.assists : p.goals + p.assists;
        countMetric(players[market.stat].candidate, market.pmf, value(actual), thresholds[market.stat]);
        countMetric(players[market.stat].naive, poissonPmf(average(past.map(value))!), value(actual), thresholds[market.stat]);
      }
    }
    for (const actual of target.history.goalies.filter(p => p.starter)) {
      observedStarters++;
      const predicted = p.players.find(p => p.playerId === actual.playerId && p.teamId === actual.teamId && p.kind === "goalie");
      if (!predicted) continue; coveredStarters++;
      const past = input.history.flatMap(g => g.goalies).filter(p => p.playerId === actual.playerId && p.starter).slice(0, 8);
      countMetric(players.saves.candidate, predicted.markets[0].pmf, actual.saves, thresholds.saves);
      countMetric(players.saves.naive, poissonPmf(average(past.map(p => p.saves))!), actual.saves, thresholds.saves);
    }
    prior.push(target.history);
  }
  const calibration = Array.from({ length: 10 }, (_, i) => {
    const group = rows.filter(r => Math.min(9, Math.floor(r.homeWin * 10)) === i);
    return { lower: i / 10, upper: (i + 1) / 10, n: group.length, predicted: average(group.map(r => r.homeWin)), observed: average(group.map(r => r.outcome)) };
  });
  const daily = new Map<string, typeof rows>();
  for (const row of rows) { const group = daily.get(row.date) ?? []; group.push(row); daily.set(row.date, group); }
  // Paired day-block bootstrap preserves same-date dependence. Fixed seed.
  let seed = 2032026;
  const random = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const blocks = [...daily.values()], draws: number[] = [], rollingDraws: number[] = [];
  if (blocks.length) for (let b = 0; b < 1000; b++) {
    let difference = 0, rollingDifference = 0, count = 0;
    for (let i = 0; i < blocks.length; i++) for (const row of blocks[Math.floor(random() * blocks.length)]) { difference += row.logLoss - row.baselineLogLoss; rollingDifference += row.logLoss - row.rollingHomeLogLoss; count++; }
    draws.push(difference / count);
    rollingDraws.push(rollingDifference / count);
  }
  draws.sort((a, b) => a - b);
  rollingDraws.sort((a, b) => a - b);
  return { schemaVersion: "nhl-retrospective-v1", mode: "retrospective_reconstruction", source: "real", season,
    modelVersion: "nhl-poisson-baseline-v1", benchmark: "symmetric-3-goal-poisson", candidateParameters: { maxTeamGames: 8, maxPlayerGames: 8, teamPriorGames: 8, teamGoalsPrior: 3, homeAdvantage: 1 },
    period: { from: ordered[0]?.game.gameDate, through: ordered.at(-1)?.game.gameDate }, gamesAvailable: ordered.length, gamesEvaluated: rows.length, skippedWarmup,
    evaluationPeriod: { from: rows[0]?.date, through: rows.at(-1)?.date },
    game: { winLogLoss: average(rows.map(r => r.logLoss)), baselineWinLogLoss: Math.log(2), winBrier: average(rows.map(r => (r.homeWin - r.outcome) ** 2)), baselineWinBrier: .25,
      rollingHomeWinLogLoss: average(rows.map(r => r.rollingHomeLogLoss)), rollingHomeWinBrier: average(rows.map(r => (r.rollingHomeProbability - r.outcome) ** 2)),
      winnerAccuracy: average(rows.map(r => r.homeWin === .5 ? .5 : Number(Number(r.homeWin > .5) === r.outcome))), observedHomeWinRate: average(rows.map(r => r.outcome)),
      regulationLogLoss: average(regulationLosses), baselineRegulationLogLoss: average(baselineRegulationLosses),
      pairedLogLossDifference95: draws.length ? [draws[24], draws[974]] : null, bootstrap: { method: "paired-day-block", draws: 1000, seed: 2032026 }, calibration },
    rollingHomeComparison: { pairedLogLossDifference95: rollingDraws.length ? [rollingDraws[24], rollingDraws[974]] : null },
    totals: { candidate: summarize(candidateTotals), baseline: summarize(baselineTotals), threshold: 6.5 },
    players: Object.fromEntries(Object.entries(players).map(([stat, m]) => [stat, { candidate: summarize(m.candidate), baseline: summarize(m.naive), threshold: thresholds[stat as NhlStat] }])),
    coverage: { observedSkaters, coveredSkaters, observedStarters, coveredStarters, invalidSkaterOutcomes }, promotion: "not_promoted",
    limitations: ["Retrospective reconstruction from final boxscores fetched now; original publication/correction timestamps and pregame roster/starter snapshots do not exist in this archive.",
      "Every forecast uses earlier Eastern game dates only, a three-game warmup, the last eight team games and prior appearances. Target boxscore participants never enter forecast inputs.",
      "Player scoring is conditional on observed participation; goalie scoring is conditional on actual starting. Coverage excludes players without prior history. This does not validate lineup or starter prediction.",
      "No tuning, training, calibration or model promotion was performed on the evaluation results. No sportsbook prices, ROI or profitability evaluated.",
      "Benchmarks use symmetric three-goal regulation Poisson, plus a rolling league home-win frequency with eight 50/50 prior games using earlier dates only; player benchmark uses unshrunk prior-appearance mean Poisson. Central 80% discrete intervals may cover more than 80% by construction."], rows };
}
