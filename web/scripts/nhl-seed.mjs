import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { readIndex, readArchived } from './nhl-archive.mjs';
import { compileNhl } from './nhl-runtime.mjs';
const load = await compileNhl(), { parseBoxscore } = load('normalize');
const { easternDate, nhlSeason } = load('provider');
const index = await readIndex();
const date = process.argv[2] ?? easternDate(new Date());
const season = nhlSeason(date);
if (date > easternDate(new Date())) throw new Error('Cannot certify future historical coverage.');
const schedules = Object.entries(index.entries).filter(([path]) => path.includes('/club-schedule-season/') && path.endsWith('/' + season));
if (schedules.length !== 32) throw new Error('Need all 32 team schedules for complete historical coverage.');
const needed = new Set(); let throughDate = '';
for (const [, entry] of schedules) {
  if (easternDate(new Date(entry.fetchedAt)) < date) throw new Error('Refresh all team schedules on or after the cutoff date before certifying completeness.');
  const raw = await readArchived(entry);
  if (raw.games.some(g => g.gameType === 2 && g.gameDate < date && g.gameScheduleState === 'OK' && !['OFF', 'FINAL'].includes(g.gameState))) throw new Error('An earlier scheduled game is not final; cannot certify complete history.');
  for (const game of raw.games) if (game.gameType === 2 && ['OFF', 'FINAL'].includes(game.gameState) && game.gameDate < date) { needed.add(String(game.id)); if (game.gameDate > throughDate) throughDate = game.gameDate; }
}
const rows = [];
for (const id of needed) {
  const source = index.entries[`/v1/gamecenter/${id}/boxscore`]; if (!source) throw new Error(`Missing completed game ${id}`);
  rows.push({ history: parseBoxscore(await readArchived(source)), source });
}
// Preserve enough last-eight histories for every team. Schedules prove the
// complete collection; only the serving working set is shipped to the web app.
const retain = new Set();
const teams = new Set(rows.flatMap(r => [r.history.homeTeamId, r.history.awayTeamId]));
for (const team of teams) for (const row of rows.filter(r => [r.history.homeTeamId, r.history.awayTeamId].includes(team)).sort((a, b) => b.history.startTimeUTC.localeCompare(a.history.startTimeUTC)).slice(0, 8)) retain.add(row.history.id);
const yesterday = new Date(Date.parse(date + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
const seed = { schemaVersion: 'nhl-history-v1', generatedAt: new Date().toISOString(), throughDate: yesterday, season,
  games: rows.filter(r => retain.has(r.history.id)).sort((a, b) => a.history.id.localeCompare(b.history.id)) };
await writeFile(resolve('lib/nhl/history-seed.json'), JSON.stringify(seed) + '\n');
console.log(JSON.stringify({ collected: rows.length, servingGames: seed.games.length, teams: teams.size, throughDate: seed.throughDate, lastGameDate: throughDate, bytes: Buffer.byteLength(JSON.stringify(seed)) }));
