import type { NhlGame, NhlGoalieGame, NhlHistoryGame, NhlRosterPlayer, NhlSkaterGame, NhlTeam } from "./types";

/**
 * Strict adapter for the NHL web feed. Unknown schemas are unavailable data,
 * never zero-valued stats. Provider-shaped tests are handcrafted fixtures, not
 * evidence that a live feed has been reached from this environment.
 */
type RecordValue = Record<string, unknown>;
export interface NhlHistoricalGameRef { id: string; gameDate: string; startTimeUTC: string }

function invalid(field: string): never { throw new Error(`Invalid NHL feed: ${field}.`); }
function record(value: unknown, field: string): RecordValue {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid(field);
  return value as RecordValue;
}
function array(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) invalid(field);
  return value;
}
function label(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 200) invalid(field);
  return value.trim();
}
function localized(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return label(value, "name");
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const text = (value as RecordValue).default;
    if (typeof text === "string" && text.trim()) return label(text, "name.default");
  }
  return null;
}
function id(value: unknown, field: string): string {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^[1-9]\d{0,11}$/.test(value)) return value;
  return invalid(field);
}
function count(value: unknown, field: string, max = 150): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) invalid(field);
  return value;
}
function date(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid(field);
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) invalid(field);
  return value;
}
function timestamp(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) invalid(field);
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) invalid(field);
  // Date.parse normalizes invalid calendar dates; reject that normalization.
  date(value.slice(0, 10), field);
  if (Number(value.slice(11, 13)) > 23 || Number(value.slice(14, 16)) > 59 || Number(value.slice(17, 19)) > 59) invalid(field);
  return new Date(parsed).toISOString();
}
function datedStart(row: RecordValue): NhlHistoricalGameRef {
  const gameDate = date(row.gameDate, "gameDate");
  const startTimeUTC = timestamp(row.startTimeUTC, "startTimeUTC");
  // NHL calendar dates can differ from UTC at late starts, but not by days.
  if (Math.abs(Date.parse(startTimeUTC) - Date.parse(`${gameDate}T12:00:00Z`)) > 36 * 3_600_000) invalid("startTimeUTC does not match gameDate");
  return { id: id(row.id, "game id"), gameDate, startTimeUTC };
}
function unique<T>(rows: T[], key: (row: T) => string, field: string): T[] {
  const byId = new Map<string, T>();
  for (const row of rows) {
    const k = key(row), prior = byId.get(k);
    if (prior && JSON.stringify(prior) !== JSON.stringify(row)) invalid(`conflicting ${field} ${k}`);
    if (!prior) byId.set(k, row);
  }
  return [...byId.values()];
}
function team(value: unknown): NhlTeam {
  const row = record(value, "team"), abbrev = label(row.abbrev, "team abbreviation");
  if (!/^[A-Z]{2,4}$/.test(abbrev)) invalid("team abbreviation");
  const place = localized(row.placeName), common = localized(row.commonName);
  const name = localized(row.name) ?? (place && common ? `${place} ${common}` : common);
  if (!name) invalid("team name");
  return { id: id(row.id, "team id"), abbrev, name };
}
function gameType(row: RecordValue): number { return count(row.gameType, "gameType", 1_000); }
function gameState(row: RecordValue): string {
  const state = label(row.gameState, "gameState");
  // A valid timestamp alone does not make a postponed or TBD game available.
  for (const field of ["gameScheduleState", "gameTimeState"] as const) {
    if (row[field] !== undefined) {
      const scheduleState = label(row[field], field);
      if (scheduleState !== "OK") return scheduleState;
    }
  }
  return state;
}
function scheduledGame(value: unknown): NhlGame | null {
  const row = record(value, "scheduled game"), kind = gameType(row);
  if (kind !== 2 && kind !== 3) return null;
  const home = team(row.homeTeam), away = team(row.awayTeam);
  if (home.id === away.id) invalid("identical home and away teams");
  const homeScore = record(row.homeTeam, "home team").score;
  const awayScore = record(row.awayTeam, "away team").score;
  const state = gameState(row);
  const scored = ["LIVE", "CRIT", "OFF", "FINAL"].includes(state) && homeScore !== undefined && awayScore !== undefined;
  return { ...datedStart(row), home, away, gameType: kind, state,
    ...(scored ? { score: { home: count(homeScore, "home score", 30), away: count(awayScore, "away score", 30) } } : {}),
  };
}

/** Exact requested date only: a missing day cannot be interpreted as no games. */
export function parseSchedule(payload: unknown, requestedDate: string): NhlGame[] {
  date(requestedDate, "requested date");
  const root = record(payload, "schedule"), week = array(root.gameWeek, "gameWeek");
  const days = week.map(value => record(value, "schedule day")).filter(day => date(day.date, "schedule day date") === requestedDate);
  if (days.length !== 1) invalid(days.length ? "duplicate schedule date" : "requested schedule date absent");
  // The daily feed puts the date on the enclosing day; season schedules put it
  // on each game. Preserve an explicit game date so contradictory data fails.
  const games = array(days[0].games, "schedule games").map(value => {
    const row = record(value, "scheduled game");
    return scheduledGame({ ...row, gameDate: row.gameDate === undefined ? requestedDate : row.gameDate });
  }).filter((game): game is NhlGame => game !== null);
  if (games.some(game => game.gameDate !== requestedDate)) invalid("game belongs to a different schedule date");
  return unique(games, game => game.id, "game id").sort((a, b) => a.startTimeUTC.localeCompare(b.startTimeUTC) || a.id.localeCompare(b.id));
}

/** Completed regular-season history, strictly before the prediction's date. */
export function parseTeamSchedule(payload: unknown, requestedTeamId: string, cutoffDate: string): NhlHistoricalGameRef[] {
  const teamId = id(requestedTeamId, "requested team id");
  date(cutoffDate, "history cutoff date");
  const root = record(payload, "team schedule"), selected: NhlHistoricalGameRef[] = [];
  for (const value of array(root.games, "team schedule games")) {
    const row = record(value, "team schedule game");
    if (gameType(row) !== 2) continue;
    const homeId = id(record(row.homeTeam, "home team").id, "home team id");
    const awayId = id(record(row.awayTeam, "away team").id, "away team id");
    if (homeId === awayId || ![homeId, awayId].includes(teamId)) invalid("team schedule contains a different team");
    const state = gameState(row), ref = datedStart(row);
    if ((state === "OFF" || state === "FINAL") && ref.gameDate < cutoffDate) selected.push(ref);
  }
  return unique(selected, game => game.id, "historical game id").sort((a, b) => b.startTimeUTC.localeCompare(a.startTimeUTC) || b.id.localeCompare(a.id));
}

const POSITIONS = new Set(["C", "L", "R", "LW", "RW", "F", "D", "G"]);
function position(value: unknown, fallback?: string): string {
  const pos = value === undefined ? fallback : label(value, "player position");
  if (!pos || !POSITIONS.has(pos)) invalid("player position");
  return pos;
}

/** Roster membership is not a dressed-lineup or starting-goalie confirmation. */
export function parseRoster(payload: unknown, requestedTeamId: string): NhlRosterPlayer[] {
  const teamId = id(requestedTeamId, "requested team id"), root = record(payload, "roster");
  const players: NhlRosterPlayer[] = [];
  for (const [group, fallback] of [["forwards", "F"], ["defensemen", "D"], ["goalies", "G"]] as const) {
    for (const value of array(root[group], `roster ${group}`)) {
      const row = record(value, "roster player");
      const first = localized(row.firstName), last = localized(row.lastName);
      if (!first || !last) invalid("roster player name");
      const pos = position(row.positionCode ?? row.position, fallback);
      if ((fallback === "G") !== (pos === "G") || (fallback === "D" && pos !== "D") || (fallback === "F" && pos === "D")) invalid("roster position conflicts with group");
      players.push({ id: id(row.id, "roster player id"), teamId, name: `${first} ${last}`, position: pos });
    }
  }
  return unique(players, player => player.id, "roster player id");
}

function toi(value: unknown): number {
  if (typeof value !== "string" || !/^\d{1,3}:[0-5]\d$/.test(value)) invalid("time on ice");
  const [minutes, seconds] = value.split(":").map(Number), total = minutes + seconds / 60;
  if (total > 65) invalid("regular-season time on ice exceeds 65 minutes");
  return total;
}
function playerName(row: RecordValue): string {
  const name = localized(row.name);
  return name ?? invalid("boxscore player name");
}
function skater(value: unknown, teamId: string, fallback: string): NhlSkaterGame {
  const row = record(value, "skater"), shots = count(row.sog, "skater shots", 50), goals = count(row.goals, "skater goals", 20);
  // Preserve source values for audit. The model excludes contradictory skater
  // rows; one player correction must not discard an otherwise valid team result.
  const pos = position(row.position ?? row.positionCode, fallback);
  if (pos === "G" || (fallback === "D" && pos !== "D")) invalid("skater position conflicts with group");
  return { playerId: id(row.playerId, "skater id"), teamId, name: playerName(row), position: pos,
    shots, goals, assists: count(row.assists, "skater assists", 20), toiMinutes: toi(row.toi) };
}
function goalie(value: unknown, teamId: string): NhlGoalieGame | null {
  const row = record(value, "goalie");
  const toiMinutes = toi(row.toi);
  // Dressed backups can have explicit no-play evidence without shot-stat
  // fields. Omit that observation; never synthesize zero saves or a start.
  if (row.starter === false && toiMinutes === 0) return null;
  let saves: number, shotsAgainst: number;
  if (row.saveShotsAgainst !== undefined && row.saveShotsAgainst !== null) {
    if (typeof row.saveShotsAgainst !== "string" || !/^\d{1,3}\/\d{1,3}$/.test(row.saveShotsAgainst)) invalid("goalie saves/shots against");
    const pair = row.saveShotsAgainst.split("/").map(Number);
    saves = count(pair[0], "goalie saves"); shotsAgainst = count(pair[1], "goalie shots against");
    if (row.saves !== undefined && row.saves !== null && count(row.saves, "goalie saves") !== saves) invalid("conflicting goalie saves");
    if (row.shotsAgainst !== undefined && row.shotsAgainst !== null && count(row.shotsAgainst, "goalie shots against") !== shotsAgainst) invalid("conflicting goalie shots against");
  } else {
    saves = count(row.saves, "goalie saves"); shotsAgainst = count(row.shotsAgainst, "goalie shots against");
  }
  if (saves > shotsAgainst) invalid("goalie saves exceed shots against");
  if (typeof row.starter !== "boolean") invalid("historical goalie starter flag");
  return { playerId: id(row.playerId, "goalie id"), teamId, name: playerName(row), saves, shotsAgainst,
    toiMinutes, starter: row.starter };
}

/**
 * Convert only final regular-season boxscores. OT and SO both add one deciding
 * team goal. Removing that marker recovers regulation scores; official skater
 * and goalie stats are copied unchanged and never receive a shootout event.
 */
export function parseBoxscore(payload: unknown): NhlHistoryGame {
  const root = record(payload, "boxscore"), ref = datedStart(root);
  if (gameType(root) !== 2) invalid("history requires regular-season games");
  if (!["OFF", "FINAL"].includes(gameState(root))) invalid("boxscore is not final");
  const home = record(root.homeTeam, "home team"), away = record(root.awayTeam, "away team");
  const homeTeamId = id(home.id, "home team id"), awayTeamId = id(away.id, "away team id");
  if (homeTeamId === awayTeamId) invalid("identical home and away teams");
  let homeRegulationGoals = count(home.score, "home final goals", 30), awayRegulationGoals = count(away.score, "away final goals", 30);
  if (homeRegulationGoals === awayRegulationGoals) invalid("final score is tied");
  const outcome = root.gameOutcome === undefined ? undefined : record(root.gameOutcome, "game outcome");
  const period = root.periodDescriptor === undefined ? undefined : record(root.periodDescriptor, "period descriptor");
  const phase = outcome?.lastPeriodType ?? period?.periodType;
  if (phase !== "REG" && phase !== "OT" && phase !== "SO") invalid("unknown final period type");
  if (outcome?.lastPeriodType !== undefined && period?.periodType !== undefined && outcome.lastPeriodType !== period.periodType) invalid("conflicting final period type");
  if (phase === "REG" && period?.number !== undefined && period.number !== 3) invalid("regulation game did not finish three periods");
  if (phase !== "REG") {
    if (Math.abs(homeRegulationGoals - awayRegulationGoals) !== 1) invalid("OT/SO final margin must be one goal");
    if (homeRegulationGoals > awayRegulationGoals) homeRegulationGoals -= 1; else awayRegulationGoals -= 1;
  }
  const homeShots = count(home.sog, "home shots"), awayShots = count(away.sog, "away shots");
  if (homeRegulationGoals > homeShots || awayRegulationGoals > awayShots) invalid("regulation goals exceed shots");
  const stats = record(root.playerByGameStats, "playerByGameStats"), skaters: NhlSkaterGame[] = [], goalies: NhlGoalieGame[] = [];
  for (const [side, teamId, opponentShots] of [["homeTeam", homeTeamId, awayShots], ["awayTeam", awayTeamId, homeShots]] as const) {
    const sideStats = record(stats[side], `${side} player stats`);
    const sideSkaters = [...array(sideStats.forwards, `${side} forwards`).map(value => skater(value, teamId, "F")),
      ...array(sideStats.defense, `${side} defense`).map(value => skater(value, teamId, "D"))];
    const sideGoalies = array(sideStats.goalies, `${side} goalies`).map(value => goalie(value, teamId))
      .filter((row): row is NhlGoalieGame => row !== null);
    if (!sideSkaters.length || !sideGoalies.length) invalid(`${side} missing player stats`);
    const uniqueGoalies = unique(sideGoalies, row => row.playerId, "goalie id");
    if (uniqueGoalies.reduce((sum, row) => sum + row.shotsAgainst, 0) > opponentShots) invalid(`${side} goalie shots exceed opponent shots`);
    if (uniqueGoalies.filter(row => row.starter).length !== 1) invalid(`${side} requires one historical starter`);
    skaters.push(...sideSkaters); goalies.push(...uniqueGoalies);
  }
  const uniqueSkaters = unique(skaters, row => row.playerId, "skater id");
  const uniqueGoalies = unique(goalies, row => row.playerId, "goalie id");
  if (uniqueSkaters.some(row => uniqueGoalies.some(g => g.playerId === row.playerId))) invalid("player appears as both skater and goalie");
  return { ...ref, homeTeamId, awayTeamId, homeRegulationGoals, awayRegulationGoals, homeShots, awayShots,
    skaters: uniqueSkaters, goalies: uniqueGoalies,
    qualityWarnings: uniqueSkaters.filter(row => row.goals > row.shots).map(row => `Player ${row.playerId}: source goals exceed shots; excluded from player model and evaluation.`) };
}
