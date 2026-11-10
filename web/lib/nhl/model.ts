import type {
  NhlGoalieGame, NhlHistoryGame, NhlLineProbability, NhlMarketProjection,
  NhlModelInput, NhlModelOptions, NhlPlayerProjection, NhlProjection, NhlSkaterGame,
} from "./types";

import predictiveParameters from "./predictive-parameters.json";

export const NHL_PREDICTIVE_VERSION = predictiveParameters.version;
export const NHL_MODEL_VERSION = "nhl-poisson-baseline-v1";

/** These are disclosed assumptions, not parameters fitted to a backtest. */
export const NHL_DEFAULT_ASSUMPTIONS: Readonly<Required<NhlModelOptions>> = Object.freeze({
  teamPriorGames: 8,
  teamGoalsPrior: 3,
  teamShotsPrior: 30,
  homeAdvantage: 1,
  playerPriorMinutes: 60,
  goaliePriorShots: 150,
  goalieSaveProbabilityPrior: 0.9,
  maxTeamGames: 20,
  maxPlayerGames: 20,
  lowSampleGames: 10,
});

const easternDateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});
const finite = (x: number) => Number.isFinite(x);
const count = (x: number) => finite(x) && Number.isInteger(x) && x >= 0;
const id = (x: string) => typeof x === "string" && x.trim().length > 0;

function instant(value: string): number {
  if (typeof value !== "string" || !/(Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  return Date.parse(value);
}

function calendarDate(value: string): boolean {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && finite(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function easternDate(timestamp: number): string {
  const parts = easternDateFormat.formatToParts(timestamp);
  const value = (key: string) => parts.find(p => p.type === key)?.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function sum(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

function normalized(values: number[]): number[] {
  const mass = sum(values);
  if (!finite(mass) || mass <= 0) throw new RangeError("A probability distribution must have positive finite mass.");
  return values.map(value => value / mass);
}

/** Mode-centered evaluation avoids exp(-mean) underflow. Truncated tail < 1e-12. */
export function poissonPmf(mean: number): number[] {
  if (!finite(mean) || mean < 0 || mean > 1_000) {
    throw new RangeError("Poisson mean must be finite and between 0 and 1,000.");
  }
  if (mean === 0) return [1];
  const mode = Math.floor(mean);
  const maximum = Math.ceil(mean + 14 * Math.sqrt(mean + 1) + 32);
  const pmf = new Array<number>(maximum + 1).fill(0);
  pmf[mode] = 1;
  for (let n = mode; n > 0; n--) pmf[n - 1] = pmf[n] * n / mean;
  for (let n = mode; n < maximum; n++) pmf[n + 1] = pmf[n] * mean / (n + 1);
  return normalized(pmf);
}

/** Gamma–Poisson predictive marginal: Var(Y) = mean + dispersion * mean².
 * Centered recurrence avoids underflow; the remaining geometric tail is bounded.
 * Dispersion is fitted on earlier dates, never on the requested game outcome. */
export function predictiveCountPmf(mean: number, dispersion: number): number[] {
  if (!finite(mean) || mean < 0 || mean > 1_000 || !finite(dispersion) || dispersion < 0 || dispersion > 2)
    throw new RangeError("Invalid predictive count parameters.");
  if (dispersion < 1e-7 || mean === 0) return poissonPmf(mean);
  const shape = 1 / dispersion, q = mean / (shape + mean);
  const mode = Math.max(0, Math.floor((shape - 1) * mean / shape));
  const pmf = new Array<number>(mode + 1).fill(0);
  pmf[mode] = 1;
  for (let n = mode; n > 0; n--) pmf[n - 1] = pmf[n] * n / ((n - 1 + shape) * q);
  let mass = sum(pmf);
  for (let n = mode; n < 9_998; n++) {
    const next = pmf[n] * (n + shape) / (n + 1) * q;
    pmf.push(next); mass += next;
    const upperRatio = Math.max(q, (n + 1 + shape) / (n + 2) * q);
    if (upperRatio < 1 && next * upperRatio / (1 - upperRatio) < mass * 1e-12) return normalized(pmf);
  }
  throw new RangeError("Predictive count tail exceeded the numerical limit.");
}

function validatePmf(pmf: readonly number[]): void {
  if (!Array.isArray(pmf) || pmf.length === 0 || pmf.length > 10_000
    || pmf.some(p => !finite(p) || p < 0 || p > 1)
    || Math.abs(sum(pmf) - 1) > 1e-8) {
    throw new RangeError("Expected a normalized non-negative probability distribution.");
  }
}

/** Convolution is used only for a player's independent goal/assist baseline. */
export function convolvePmfs(left: readonly number[], right: readonly number[]): number[] {
  validatePmf(left);
  validatePmf(right);
  const result = new Array<number>(left.length + right.length - 1).fill(0);
  for (let i = 0; i < left.length; i++) {
    for (let j = 0; j < right.length; j++) result[i + j] += left[i] * right[j];
  }
  return normalized(result);
}

/** Integer-line equality is a push, never a win or loss. */
export function evaluateNhlLine(pmf: number[], line: number, side: "over" | "under"): NhlLineProbability {
  validatePmf(pmf);
  if (!finite(line) || line < 0 || !["over", "under"].includes(side)) {
    throw new RangeError("Expected a non-negative finite line and an over/under side.");
  }
  let win = 0, push = 0, loss = 0;
  pmf.forEach((p, outcome) => {
    if (outcome === line) push += p;
    else if ((side === "over" && outcome > line) || (side === "under" && outcome < line)) win += p;
    else loss += p;
  });
  const total = win + push + loss;
  win /= total;
  push /= total;
  loss /= total;
  const fair = win > 0 ? (1 - push) / win : Infinity;
  return { win, push, loss, fairDecimal: finite(fair) ? fair : null };
}

/**
 * Independent regulation goal counts. Every tie adds exactly one final team goal,
 * whether resolved in OT or a shootout. It never changes any player statistic.
 * The tie-break winner share is an explicit rate-share assumption, not a fitted
 * overtime/shootout model. Regulation totals must not use the final total PMF.
 */
export function nhlScoreDistribution(homeMean: number, awayMean: number) {
  const home = poissonPmf(homeMean), away = poissonPmf(awayMean);
  const totalPmf = new Array<number>(home.length + away.length).fill(0);
  let homeWin = 0, awayWin = 0, draw = 0;
  for (let h = 0; h < home.length; h++) {
    for (let a = 0; a < away.length; a++) {
      const probability = home[h] * away[a];
      if (h === a) { draw += probability; totalPmf[h + a + 1] += probability; }
      else {
        if (h > a) homeWin += probability;
        else awayWin += probability;
        totalPmf[h + a] += probability;
      }
    }
  }
  const mass = homeWin + awayWin + draw;
  homeWin /= mass;
  awayWin /= mass;
  draw /= mass;
  const tieBreakHome = homeMean + awayMean > 0 ? homeMean / (homeMean + awayMean) : 0.5;
  const finalHome = homeMean + draw * tieBreakHome;
  const finalAway = awayMean + draw * (1 - tieBreakHome);
  return {
    regulation: { homeWin, draw, awayWin },
    moneyline: { homeWin: homeWin + draw * tieBreakHome, awayWin: awayWin + draw * (1 - tieBreakHome) },
    homeExpectedFinalGoals: finalHome,
    awayExpectedFinalGoals: finalAway,
    expectedTotal: finalHome + finalAway,
    totalPmf: normalized(totalPmf),
  };
}

function optionsWithDefaults(options?: NhlModelOptions): Required<NhlModelOptions> {
  const result = { ...NHL_DEFAULT_ASSUMPTIONS, ...options };
  for (const [key, value] of Object.entries(result)) {
    if (!finite(value) || value <= 0) throw new RangeError(`NHL assumption ${key} must be finite and positive.`);
  }
  if (result.teamPriorGames > 1_000 || result.teamGoalsPrior > 15 || result.teamShotsPrior > 150
    || result.homeAdvantage < 0.5 || result.homeAdvantage > 2
    || result.playerPriorMinutes > 10_000 || result.goaliePriorShots > 10_000
    || result.goalieSaveProbabilityPrior > 1
    || ![result.maxTeamGames, result.maxPlayerGames, result.lowSampleGames]
      .every(n => Number.isInteger(n) && n <= 200)) {
    throw new RangeError("NHL assumptions are outside the supported count-model range.");
  }
  return result;
}

function validHistory(game: NhlHistoryGame): boolean {
  const start = instant(game.startTimeUTC);
  return id(game.id) && calendarDate(game.gameDate) && finite(start)
    && easternDate(start) === game.gameDate
    && id(game.homeTeamId) && id(game.awayTeamId) && game.homeTeamId !== game.awayTeamId
    && [game.homeRegulationGoals, game.awayRegulationGoals].every(n => count(n) && n <= 30)
    && [game.homeShots, game.awayShots].every(n => count(n) && n <= 200)
    && game.homeRegulationGoals <= game.homeShots && game.awayRegulationGoals <= game.awayShots
    && (game.completedAt === undefined || (finite(instant(game.completedAt)) && instant(game.completedAt) > start))
    && Array.isArray(game.skaters) && Array.isArray(game.goalies);
}

function validSkater(row: NhlSkaterGame, game: NhlHistoryGame): boolean {
  return id(row.playerId) && id(row.name) && id(row.position)
    && [game.homeTeamId, game.awayTeamId].includes(row.teamId)
    && [row.shots, row.goals, row.assists].every(n => count(n) && n <= 100)
    && row.goals <= row.shots && finite(row.toiMinutes) && row.toiMinutes > 0 && row.toiMinutes <= 90;
}

function validGoalie(row: NhlGoalieGame, game: NhlHistoryGame): boolean {
  return id(row.playerId) && id(row.name) && [game.homeTeamId, game.awayTeamId].includes(row.teamId)
    && count(row.saves) && count(row.shotsAgainst) && row.saves <= row.shotsAgainst && row.shotsAgainst <= 200
    && finite(row.toiMinutes) && row.toiMinutes > 0 && row.toiMinutes <= 90
    && typeof row.starter === "boolean";
}

function teamRates(history: NhlHistoryGame[], teamId: string, options: Required<NhlModelOptions>) {
  const games = history.filter(g => g.homeTeamId === teamId || g.awayTeamId === teamId).slice(0, options.maxTeamGames);
  let goalsFor = 0, goalsAgainst = 0, shotsFor = 0, shotsAgainst = 0;
  for (const game of games) {
    const home = game.homeTeamId === teamId;
    goalsFor += home ? game.homeRegulationGoals : game.awayRegulationGoals;
    goalsAgainst += home ? game.awayRegulationGoals : game.homeRegulationGoals;
    shotsFor += home ? game.homeShots : game.awayShots;
    shotsAgainst += home ? game.awayShots : game.homeShots;
  }
  const shrink = (value: number, prior: number) => (value + options.teamPriorGames * prior) / (games.length + options.teamPriorGames);
  return { games: games.length, goalsFor: shrink(goalsFor, options.teamGoalsPrior),
    goalsAgainst: shrink(goalsAgainst, options.teamGoalsPrior),
    shotsFor: shrink(shotsFor, options.teamShotsPrior), shotsAgainst: shrink(shotsAgainst, options.teamShotsPrior) };
}

export function buildPredictiveNhlProjection(input: NhlModelInput): NhlProjection {
  // Frozen training and selection dates prevent backcasting fitted parameters.
  if (input.game.gameDate <= predictiveParameters.trainedThrough || easternDate(instant(input.asOf)) <= predictiveParameters.trainedThrough)
    return buildNhlProjection(input);
  return buildNhlProjection(input, "predictive");
}

/** The default remains the frozen v1 engine for reproducible historical receipts. */
export function buildNhlProjection(input: NhlModelInput, variant: "baseline" | "predictive" = "baseline"): NhlProjection {
  const predictive = variant === "predictive";
  const market = (stat: NhlMarketProjection["stat"], mean: number): NhlMarketProjection => ({
    stat, mean, pmf: predictive ? predictiveCountPmf(mean, predictiveParameters.countDispersion[stat]) : poissonPmf(mean),
  });
  const { game, asOf } = input;
  const cutoff = instant(asOf), start = instant(game.startTimeUTC);
  if (!finite(cutoff) || !finite(start) || !calendarDate(game.gameDate)
    || easternDate(start) !== game.gameDate || !id(game.id)
    || !id(game.home.id) || !id(game.away.id) || game.home.id === game.away.id
    || ![2, 3].includes(game.gameType) || !Array.isArray(input.history) || !Array.isArray(input.roster)) {
    throw new RangeError("NHL model input needs valid IDs, Eastern game dates and timezone-qualified timestamps.");
  }
  const options = optionsWithDefaults(input.options);
  const asOfDate = easternDate(cutoff);
  const warnings: string[] = [];
  const seenGames = new Set<string>();
  let excludedGames = 0;
  const history = input.history.filter(g => {
    if (!validHistory(g) || g.id === game.id || seenGames.has(g.id)
      || g.gameDate >= game.gameDate || g.gameDate >= asOfDate || instant(g.startTimeUTC) >= cutoff
      || (g.completedAt !== undefined && instant(g.completedAt) >= cutoff)) {
      excludedGames++;
      return false;
    }
    seenGames.add(g.id);
    return true;
  }).sort((a, b) => instant(b.startTimeUTC) - instant(a.startTimeUTC) || a.id.localeCompare(b.id));
  if (excludedGames) warnings.push(`${excludedGames} duplicate, invalid or after-cutoff history record(s) excluded.`);
  if (history.some(g => g.completedAt === undefined)) {
    warnings.push("History is restricted to earlier Eastern game dates; original publication and correction timestamps are not available.");
  }
  const home = teamRates(history, game.home.id, options), away = teamRates(history, game.away.id, options);
  const homeExpectedGoals = ((home.goalsFor + away.goalsAgainst) / 2) * options.homeAdvantage;
  const awayExpectedGoals = (away.goalsFor + home.goalsAgainst) / 2;
  const homeExpectedShots = (home.shotsFor + away.shotsAgainst) / 2;
  const awayExpectedShots = (away.shotsFor + home.shotsAgainst) / 2;
  if (home.games < options.lowSampleGames || away.games < options.lowSampleGames) {
    warnings.push(`Small team sample (${game.home.abbrev}: ${home.games}; ${game.away.abbrev}: ${away.games} games). Explicit priors materially influence this baseline.`);
  }

  const skaters: NhlSkaterGame[] = [], goalies: NhlGoalieGame[] = [];
  let invalidPlayerRows = 0;
  for (const record of history) {
    const seenSkaters = new Set<string>(), seenGoalies = new Set<string>();
    for (const row of record.skaters) {
      if (validSkater(row, record) && !seenSkaters.has(row.playerId)) {
        skaters.push(row); seenSkaters.add(row.playerId);
      } else if (row.toiMinutes !== 0) invalidPlayerRows++;
    }
    for (const row of record.goalies) {
      if (validGoalie(row, record) && !seenGoalies.has(row.playerId)) {
        goalies.push(row); seenGoalies.add(row.playerId);
      } else if (row.toiMinutes !== 0) invalidPlayerRows++;
    }
  }
  if (invalidPlayerRows) warnings.push(`${invalidPlayerRows} invalid or duplicate player history row(s) omitted.`);
  // Empirical pooled rates receive a weak, disclosed 60-minute count prior.
  const pooledMinutes = sum(skaters.map(p => p.toiMinutes));
  const pooled = {
    shots: (sum(skaters.map(p => p.shots)) + 5) / (pooledMinutes + 60),
    goals: (sum(skaters.map(p => p.goals)) + 0.5) / (pooledMinutes + 60),
    assists: (sum(skaters.map(p => p.assists)) + 0.8) / (pooledMinutes + 60),
  };
  const players: NhlPlayerProjection[] = [];
  const seenPlayers = new Set<string>();
  let noHistory = 0, invalidRoster = 0;
  for (const player of input.roster) {
    if (!id(player.id) || !id(player.name) || !id(player.position)
      || ![game.home.id, game.away.id].includes(player.teamId) || seenPlayers.has(player.id)) {
      invalidRoster++;
      continue;
    }
    seenPlayers.add(player.id);
    const playerIsHome = player.teamId === game.home.id;
    const team = playerIsHome ? home : away;
    const common = { playerId: player.id, teamId: player.teamId, name: player.name, position: player.position,
      starterStatus: "unconfirmed" as const };
    if (player.position.toUpperCase() === "G") {
      const rows = goalies.filter(row => row.playerId === player.id && row.starter).slice(0, options.maxPlayerGames);
      if (!rows.length) { noHistory++; continue; }
      const saves = sum(rows.map(row => row.saves));
      const shotsAgainst = sum(rows.map(row => row.shotsAgainst));
      // Shot workload belongs to the matchup projection. Estimating a save
      // probability here avoids counting a goalie's historical workload twice.
      const saveProbability = (saves + options.goaliePriorShots * options.goalieSaveProbabilityPrior)
        / (shotsAgainst + options.goaliePriorShots);
      const opponentShots = playerIsHome ? awayExpectedShots : homeExpectedShots;
      const expectedSaves = opponentShots * saveProbability;
      players.push({ ...common, kind: "goalie", sampleGames: rows.length,
        lowSample: rows.length < options.lowSampleGames, expectedToiMinutes: 60,
        conditionalOnStarting: true, markets: [market("saves", expectedSaves)],
        goalie: { saveProbability, expectedShotsAgainst: opponentShots, expectedGoalsAgainst: opponentShots - expectedSaves } });
      continue;
    }
    const rows = skaters.filter(row => row.playerId === player.id).slice(0, options.maxPlayerGames);
    if (!rows.length) { noHistory++; continue; }
    const minutes = sum(rows.map(row => row.toiMinutes)), expectedToiMinutes = minutes / rows.length;
    const shotsFactor = (playerIsHome ? homeExpectedShots : awayExpectedShots) / team.shotsFor;
    const goalsFactor = (playerIsHome ? homeExpectedGoals : awayExpectedGoals) / team.goalsFor;
    const estimate = (stat: "shots" | "goals" | "assists", adjustment: number) => {
      const rate = (sum(rows.map(row => row[stat])) + pooled[stat] * options.playerPriorMinutes) / (minutes + options.playerPriorMinutes);
      return rate * expectedToiMinutes * adjustment;
    };
    const shots = market("shots_on_goal", estimate("shots", shotsFactor));
    const goals = market("goals", estimate("goals", goalsFactor));
    const assists = market("assists", estimate("assists", goalsFactor));
    const points = { stat: "points" as const, mean: goals.mean + assists.mean,
      pmf: predictive ? predictiveCountPmf(goals.mean + assists.mean, predictiveParameters.countDispersion.points) : convolvePmfs(goals.pmf, assists.pmf) };
    players.push({ ...common, kind: "skater", sampleGames: rows.length,
      lowSample: rows.length < options.lowSampleGames, expectedToiMinutes,
      conditionalOnStarting: false, markets: [shots, goals, assists, points] });
  }
  if (noHistory) warnings.push(`${noHistory} roster player(s) have no usable prior appearances in the loaded history; no prop projection was created for them.`);
  if (invalidRoster) warnings.push(`${invalidRoster} invalid or duplicate roster record(s) omitted.`);
  if (players.some(p => p.lowSample)) warnings.push("Some player projections have a small sample; their estimates are not calibrated confidence levels.");
  if (players.some(p => p.kind === "goalie")) warnings.push("Goalie save estimates are separate 60-minute scenarios conditional on starting. No starter is confirmed by this model.");

  return {
    modelVersion: predictive ? NHL_PREDICTIVE_VERSION : NHL_MODEL_VERSION, asOf, status: predictive ? "research" : "baseline",
    homeExpectedGoals, awayExpectedGoals, ...nhlScoreDistribution(homeExpectedGoals, awayExpectedGoals),
    players, teamInputs: { home, away }, sample: { homeGames: home.games, awayGames: away.games, excludedGames },
    assumptions: options, warnings,
    limits: [
      predictive ? "Predictive count research model; dispersion fitted through 2025-12-31 and evaluated on later dates. Prospective calibration and betting profitability remain unestablished." : "Uncalibrated count baseline; no learned betting edge, validated recommendations or ROI claim.",
      "Team regulation rates average prior scoring and opponent conceding rates with disclosed pseudo-game priors. Overtime/shootout winner share uses regulation scoring-rate share.",
      "Player ice time uses recent appearances; no confirmed lineup, power-play role, injury, travel or line-combination adjustment is available.",
      "Player rates shrink toward the loaded skater pool, whose 60-minute prior is 5 shots, 0.5 goals and 0.8 assists. " + (predictive ? "Each player statistic uses its own fitted Gamma–Poisson dispersion. Points preserve the goal-plus-assist mean, with separately fitted marginal variance." : "Goal and assist marginals are convolved for points under independence."),
      "Player distributions are independent marginal approximations, not a coherent joint game simulation. Do not multiply them for a same-game parlay.",
      "Goalie scenarios multiply projected opponent shots by a shrunk save probability. They assume a 60-minute starting role, while team shot history includes ordinary overtime; starter probabilities, pulls, relief appearances and separate overtime workload are not modeled.",
      "Player stats include ordinary overtime but never the shootout deciding marker. Final team totals add one deciding goal to regulation ties.",
    ],
  };
}
