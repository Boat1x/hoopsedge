import { easternDate, nflWeek } from "./dates";
import { analyzeNflGame } from "./model";
import type { NflGame, NflSlate, NflSource } from "./types";

export const NFL_SCOREBOARD_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard";
export type NflReader = (year: number) => Promise<{ games: NflGame[]; rejected: number; source: NflSource }>;
export function isCurrentNflSource(year: number, source: NflSource, now: number): boolean {
  const age = now - Date.parse(source.fetchedAt);
  return source.url === `${NFL_SCOREBOARD_URL}?dates=${year}&limit=1000`
    && Number.isFinite(age) && age <= 600_000 && age >= -30_000;
}
export async function loadNflSlate(date: string, read: NflReader, now = new Date()): Promise<NflSlate> {
  const { start, end } = nflWeek(date);
  const slate: NflSlate = { sport: "NFL", source: "espn", date, weekStart: start, weekEnd: end, generatedAt: now.toISOString(),
    status: "unavailable", games: [], warnings: [], sources: [] };
  const startYear = Number(start.slice(0, 4)), endYear = Number(end.slice(0, 4));
  // January/February belongs to the previous NFL season. A calendar-year feed
  // includes both schedule and completed results, avoiding 32 team fetches.
  const historyYear = Number(end.slice(5, 7)) <= 2 ? endYear - 1 : startYear;
  const years = [...new Set([historyYear, startYear, endYear])];
  const replies = await Promise.allSettled(years.map(async year => {
    const response = await read(year);
    if (!isCurrentNflSource(year, response.source, now.getTime())) throw new Error("NFL source expired or invalid");
    return { ...response, year };
  }));
  const all = new Map<string, NflGame>();
  let rejected = 0; const loadedYears = new Set<number>();
  for (const reply of replies) {
    if (reply.status === "fulfilled") {
      loadedYears.add(reply.value.year); slate.sources.push(reply.value.source); rejected += reply.value.rejected;
      for (const game of reply.value.games) all.set(game.id, game);
    } else slate.warnings.push("Part of the NFL schedule or recent results could not be loaded. Refresh to try again.");
  }
  if (!loadedYears.has(startYear) || !loadedYears.has(endYear)) {
    slate.warnings = ["The NFL schedule is temporarily unavailable. Refresh to try again."];
    return slate;
  }
  if (rejected) slate.warnings.push(`${rejected} incomplete feed ${rejected === 1 ? "entry was" : "entries were"} excluded.`);
  const games = [...all.values()];
  slate.games = games.filter(game => { const day = easternDate(new Date(game.startsAt)); return day >= start && day <= end; })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map(game => analyzeNflGame(game, games, now.getTime()));
  slate.status = slate.warnings.length ? "partial" : slate.games.length ? "ready" : "empty";
  return slate;
}
