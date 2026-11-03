/** Offline scoring of archived, timestamped pregame forecasts. No network access. */
export interface NhlEvaluationPrediction {
  homeWin: number;
  regulation: [number, number, number]; // home, draw, away
  totalPmf: number[];
  players: { playerId: string; stat: "shots_on_goal" | "goals" | "assists" | "points" | "saves"; pmf: number[] }[];
}
export interface NhlEvaluationRecord {
  gameId: string;
  startTime: string;
  predictedAt: string;
  /** Receipt of this exact prediction artifact, not a later backfill time. */
  archivedAt: string;
  inputsObservedThrough: string;
  trainingThrough: string;
  outcomeObservedAt: string;
  modelVersion: string;
  baselineVersion: string;
  /** SHA-256 of immutable inputs, tracked externally. */
  inputSha256: string;
  source: "real" | "synthetic";
  prediction: NhlEvaluationPrediction;
  baseline: NhlEvaluationPrediction;
  outcome: {
    homeWon: boolean;
    regulation: "home" | "draw" | "away";
    finalTotal: number;
    players: { playerId: string; stat: NhlEvaluationPrediction["players"][number]["stat"]; value: number }[];
  };
}

function instant(value: string) {
  if (typeof value !== "string" || !/(Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new RangeError("Evaluation requires timezone-qualified timestamps.");
  return Date.parse(value);
}
function probability(value: number) {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError("Invalid probability.");
}
function count(value: number) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) throw new RangeError("Invalid count outcome.");
}
function distribution(pmf: number[]) {
  if (!Array.isArray(pmf) || !pmf.length || pmf.length > 10_000) throw new RangeError("Invalid distribution.");
  pmf.forEach(probability);
  if (Math.abs(pmf.reduce((a, b) => a + b, 0) - 1) > 1e-8) throw new RangeError("Distribution mass must equal one.");
}
export function countCrps(pmf: number[], observed: number) {
  distribution(pmf); count(observed);
  let cumulative = 0, score = 0;
  for (let i = 0; i < Math.max(pmf.length, observed + 1); i++) {
    cumulative += pmf[i] ?? 0;
    score += (cumulative - Number(i >= observed)) ** 2;
  }
  return score;
}
const logScore = (p: number) => -Math.log(Math.max(1e-15, p));
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
function validatePrediction(prediction: NhlEvaluationPrediction) {
  probability(prediction.homeWin);
  if (prediction.regulation.length !== 3) throw new RangeError("Need regulation home/draw/away probabilities.");
  distribution(prediction.regulation); distribution(prediction.totalPmf);
  const seen = new Set<string>();
  for (const player of prediction.players) {
    const key = `${player.playerId}:${player.stat}`;
    if (!player.playerId || !["shots_on_goal", "goals", "assists", "points", "saves"].includes(player.stat) || seen.has(key)) throw new RangeError("Invalid or duplicate player projection.");
    seen.add(key); distribution(player.pmf);
  }
}

/** Strictly paired forecasts, one game once, ordered by pregame issue time. */
export function evaluateNhlSnapshots(records: NhlEvaluationRecord[]) {
  if (!Array.isArray(records) || !records.length) throw new RangeError("No archived forecasts to evaluate.");
  const seen = new Set<string>();
  const rows = [...records].sort((a, b) => instant(a.predictedAt) - instant(b.predictedAt));
  const first = rows[0];
  for (const row of rows) {
    if (!row.gameId || seen.has(row.gameId)) throw new RangeError("Duplicate or missing game ID; choose one forecast horizon per game.");
    seen.add(row.gameId);
    if (!row.modelVersion || !row.baselineVersion || row.modelVersion !== first.modelVersion || row.baselineVersion !== first.baselineVersion || row.source !== first.source
      || !["real", "synthetic"].includes(row.source)) throw new RangeError("Evaluation must use a consistent model pair and data provenance.");
    if (!/^[a-f0-9]{64}$/.test(row.inputSha256)) throw new RangeError("Missing immutable input hash.");
    const predicted = instant(row.predictedAt), start = instant(row.startTime);
    if (instant(row.inputsObservedThrough) > predicted || instant(row.trainingThrough) >= predicted
      || instant(row.archivedAt) < predicted || instant(row.archivedAt) >= start - 120_000
      || predicted >= start - 120_000 || instant(row.outcomeObservedAt) <= start) {
      throw new RangeError("Forecast timestamps permit future-information leakage or violate the pregame cutoff.");
    }
    if (typeof row.outcome.homeWon !== "boolean" || !["home", "draw", "away"].includes(row.outcome.regulation)) throw new RangeError("Invalid winner outcome.");
    if ((row.outcome.regulation === "home" && !row.outcome.homeWon) || (row.outcome.regulation === "away" && row.outcome.homeWon)) throw new RangeError("Regulation and final winners disagree.");
    count(row.outcome.finalTotal);
    validatePrediction(row.prediction); validatePrediction(row.baseline);
    const keys = new Set<string>();
    for (const player of row.outcome.players) {
      count(player.value);
      const key = `${player.playerId}:${player.stat}`;
      if (!player.playerId || keys.has(key)) throw new RangeError("Duplicate or missing player outcome.");
      keys.add(key);
    }
  }
  function score(which: "prediction" | "baseline") {
    const losses: number[] = [], briers: number[] = [], regulationLosses: number[] = [], totals: number[] = [], errors: number[] = [];
    const bins = Array.from({ length: 10 }, (_, index) => ({ lower: index / 10, upper: (index + 1) / 10, count: 0, probabilitySum: 0, wins: 0 }));
    const props: Record<string, { n: number; crps: number; logLoss: number; absoluteError: number; overHalfBrier: number }> = {};
    let missingPlayerPairs = 0;
    for (const row of rows) {
      const p = row[which], y = Number(row.outcome.homeWon);
      losses.push(logScore(y ? p.homeWin : 1 - p.homeWin)); briers.push((p.homeWin - y) ** 2);
      regulationLosses.push(logScore(p.regulation[["home", "draw", "away"].indexOf(row.outcome.regulation)]));
      totals.push(countCrps(p.totalPmf, row.outcome.finalTotal));
      errors.push(Math.abs(p.totalPmf.reduce((a, b, i) => a + b * i, 0) - row.outcome.finalTotal));
      const bin = bins[Math.min(9, Math.floor(p.homeWin * 10))]; bin.count++; bin.probabilitySum += p.homeWin; bin.wins += y;
      for (const observed of row.outcome.players) {
        const match = (prediction: NhlEvaluationPrediction) => prediction.players.find(p => p.playerId === observed.playerId && p.stat === observed.stat);
        // Evaluate identical player observations for candidate and baseline.
        if (!match(row.prediction) || !match(row.baseline)) { missingPlayerPairs++; continue; }
        const pmf = match(p)!.pmf;
        const metric = props[observed.stat] ??= { n: 0, crps: 0, logLoss: 0, absoluteError: 0, overHalfBrier: 0 };
        metric.n++; metric.crps += countCrps(pmf, observed.value); metric.logLoss += logScore(pmf[observed.value] ?? 0);
        metric.absoluteError += Math.abs(pmf.reduce((a, b, i) => a + b * i, 0) - observed.value);
        metric.overHalfBrier += ((1 - pmf[0]) - Number(observed.value > 0)) ** 2;
      }
    }
    return { winLogLoss: mean(losses), winBrier: mean(briers), regulationLogLoss: mean(regulationLosses), totalCrps: mean(totals), totalMae: mean(errors),
      calibration: bins.map(b => ({ lower: b.lower, upper: b.upper, n: b.count, meanProbability: b.count ? b.probabilitySum / b.count : null, observedRate: b.count ? b.wins / b.count : null })),
      playerMetrics: Object.fromEntries(Object.entries(props).map(([stat, m]) => [stat, { n: m.n, crps: m.crps / m.n, logLoss: m.logLoss / m.n, mae: m.absoluteError / m.n, overHalfBrier: m.overHalfBrier / m.n }])), missingPlayerPairs };
  }
  const candidate = score("prediction"), baseline = score("baseline");
  return { schemaVersion: "nhl-evaluation-v1", source: first.source, games: rows.length, modelVersion: first.modelVersion, baselineVersion: first.baselineVersion,
    period: { first: rows[0].predictedAt, last: rows.at(-1)!.predictedAt }, candidate, baseline,
    pairedWinLogLossDifference: candidate.winLogLoss - baseline.winLogLoss,
    promotion: "not_evaluated" as const,
    limitations: ["Timestamp and hash checks validate the supplied manifest; they cannot independently verify archive authenticity.", "One forecast horizon per game. No automatic promotion; sample size, forward shadow testing and independent review are still required.", "Log scores use a 1e-15 floor. Player metrics use paired available outcomes only; absent outcomes are not zeroes.", "Over-half Brier measures the probability of at least one event, not performance at every possible prop line."] };
}
