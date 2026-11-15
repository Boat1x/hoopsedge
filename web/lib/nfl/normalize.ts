import type { NflGame, NflLeader, NflTeam } from "./types";

type Obj = Record<string, unknown>;
function obj(value: unknown): Obj { return value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {}; }
function str(value: unknown): string { return typeof value === "string" ? value : ""; }
function list(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function integer(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) return null;
  const n = Number(value); return Number.isSafeInteger(n) && n >= 0 ? n : null;
}
function team(value: unknown, showScore: boolean): NflTeam {
  const competitor = obj(value), t = obj(competitor.team);
  const id = str(t.id), abbr = str(t.abbreviation), name = str(t.displayName);
  if (!/^\d+$/.test(id) || !abbr || !name) throw new Error("Invalid NFL team");
  const record = list(competitor.records).map(obj).find(row => row.type === "total");
  const rawScore = typeof competitor.score === "object" ? obj(competitor.score).value : competitor.score;
  return { id, abbr, name, record: str(record?.summary), score: showScore ? integer(rawScore) : null };
}

export function parseNflGame(value: unknown): NflGame {
  const event = obj(value), competitions = list(event.competitions);
  if (competitions.length !== 1) throw new Error("Invalid NFL competition");
  const competition = obj(competitions[0]), status = obj(competition.status ?? event.status), type = obj(status.type);
  const id = str(event.id), startsAt = str(event.date ?? competition.date);
  if (!/^\d+$/.test(id) || !Number.isFinite(Date.parse(startsAt))) throw new Error("Invalid NFL event identity");
  const state = str(type.state), statusName = str(type.name);
  const gameStatus: NflGame["status"] = /POSTPONED|CANCELED|SUSPENDED|DELAYED/.test(statusName) ? "postponed"
    : state === "post" && type.completed === true ? "final" : state === "in" ? "live" : state === "pre" && competition.timeValid !== false && !/TBD/.test(statusName) ? "scheduled" : "unavailable";
  const competitors = list(competition.competitors).map(obj);
  if (competitors.length !== 2) throw new Error("Invalid NFL opponents");
  const home = team(competitors.find(row => row.homeAway === "home"), ["final", "live"].includes(gameStatus));
  const away = team(competitors.find(row => row.homeAway === "away"), ["final", "live"].includes(gameStatus));
  if (home.id === away.id || gameStatus === "final" && (home.score === null || away.score === null)) throw new Error("Invalid NFL final score");
  const season = integer(obj(event.season).year), seasonType = integer(obj(event.season).type), week = integer(obj(event.week).number);
  if (!season || !seasonType || !week) throw new Error("Invalid NFL season");
  // Pregame scoreboard leaders can be season totals rather than game stats.
  // Only live/final leader rows are presented as this game's performance.
  const leaders: NflLeader[] = (gameStatus === "live" || gameStatus === "final" ? list(competition.leaders) : []).flatMap(value => {
    const group = obj(value);
    return list(group.leaders).map(obj).flatMap(leader => {
      const name = str(obj(leader.athlete).displayName), display = str(leader.displayValue), teamId = str(obj(leader.team).id);
      return name && display && [home.id, away.id].includes(teamId) ? [{ category: str(group.displayName), name, display, teamId }] : [];
    });
  });
  // The scoreboard carries sportsbook odds too. They are deliberately never
  // parsed, retained, or used: this feed is schedules/results evidence only.
  return { id, startsAt: new Date(startsAt).toISOString(), season, seasonType, week, status: gameStatus,
    statusText: str(type.shortDetail) || str(type.description) || "Status unavailable", home, away,
    neutral: competition.neutralSite === true, venue: str(obj(competition.venue).fullName),
    broadcast: list(competition.broadcasts).flatMap(value => list(obj(value).names)).filter((v): v is string => typeof v === "string").join(" · "), leaders };
}

export function parseNflScoreboard(value: unknown): { games: NflGame[]; rejected: number } {
  const data = obj(value);
  if (!Array.isArray(data.events)) throw new Error("NFL schedule schema unavailable");
  const games = new Map<string, NflGame>(); let rejected = 0;
  for (const event of data.events) {
    try { const game = parseNflGame(event); if (games.has(game.id)) throw new Error("Duplicate NFL game"); games.set(game.id, game); }
    catch { rejected++; }
  }
  return { games: [...games.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt)), rejected };
}
