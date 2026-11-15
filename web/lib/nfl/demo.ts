import { addDays, nflWeek } from "./dates";
import { analyzeNflGame } from "./model";
import type { NflGame, NflSlate, NflTeam } from "./types";

/** Local UI fixtures only. Never selected in a Vercel deployment. */
export function createDemoNflSlate(date: string, now: Date): NflSlate {
  const week = nflWeek(date);
  const makeTeam = (id: string, abbr: string, name: string): NflTeam => ({ id, abbr, name, record: "5-3", score: null });
  const teams = [makeTeam("2", "BUF", "Buffalo Bills"), makeTeam("12", "KC", "Kansas City Chiefs"),
    makeTeam("21", "PHI", "Philadelphia Eagles"), makeTeam("6", "DAL", "Dallas Cowboys")];
  const season = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 3 ? 1 : 0);
  const games: NflGame[] = [0, 1].map(index => ({ id: `90000000${index}`, startsAt: `${addDays(week.start, 4)}T${index ? "21" : "18"}:00:00.000Z`,
    season, seasonType: 2, week: 10, status: "scheduled", statusText: "Scheduled", home: teams[index * 2], away: teams[index * 2 + 1], neutral: false,
    venue: index ? "Lincoln Financial Field" : "Highmark Stadium", broadcast: "Demo broadcast", leaders: [] }));
  const history = games.flatMap((game, pair) => Array.from({ length: 8 }, (_, i): NflGame => ({ ...game, id: `9000${pair}${i}`,
    startsAt: `${addDays(date, -(i + 1) * 7)}T18:00:00.000Z`, status: "final", statusText: "Final", week: 9 - i,
    home: { ...game.home, score: 24 + i % 3 * 3 }, away: { ...game.away, score: 17 + i % 4 * 3 } })));
  const final: NflGame = { ...games[0], id: "900000009", startsAt: `${addDays(week.start, 2)}T01:15:00.000Z`, status: "final", statusText: "Final",
    home: { ...makeTeam("33", "BAL", "Baltimore Ravens"), score: 24 }, away: { ...makeTeam("23", "PIT", "Pittsburgh Steelers"), score: 17 } };
  return { sport: "NFL", source: "demo", date, weekStart: week.start, weekEnd: week.end, generatedAt: now.toISOString(), status: "ready",
    games: [...games, final].sort((a,b) => a.startsAt.localeCompare(b.startsAt)).map(game => analyzeNflGame(game, history, now.getTime())),
    warnings: ["Local demonstration data. These are not live NFL games or betting offers."], sources: [] };
}
