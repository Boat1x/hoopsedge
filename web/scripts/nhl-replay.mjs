import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { archiveDir, readIndex, readArchived } from './nhl-archive.mjs';
import { compileNhl } from './nhl-runtime.mjs';

const load = await compileNhl(['lib/nhl/replay.ts']);
const { parseBoxscore } = load('normalize');
const { runNhlReplay } = load('replay');
const index = await readIndex();
const seasons = process.argv.slice(2).length ? process.argv.slice(2) : ['20252026', '20262027'];
await mkdir(resolve(archiveDir, 'reports'), { recursive: true });
for (const season of seasons) {
  if (!/^\d{8}$/.test(season)) throw new Error('Invalid season');
  const wanted = new Map();
  const schedules = Object.entries(index.entries).filter(([path]) => path.includes('/club-schedule-season/') && path.endsWith('/' + season));
  if (schedules.length !== 32) throw new Error(`${season}: expected schedules for all 32 teams; found ${schedules.length}.`);
  for (const [path, entry] of schedules) {
    const data = await readArchived(entry);
    for (const g of data.games) if (g.gameType === 2 && ['OFF', 'FINAL'].includes(g.gameState)) wanted.set(String(g.id), g);
  }
  if (!wanted.size) throw new Error(`${season}: no completed regular-season games in archive.`);
  const rows = [], rejected = [], missing = [], sources = [];
  for (const [id, scheduled] of wanted) {
    const entry = index.entries[`/v1/gamecenter/${id}/boxscore`];
    if (!entry) { missing.push(id); continue; }
    const raw = await readArchived(entry);
    try {
      const history = parseBoxscore(raw);
      const team = t => ({ id: String(t.id), abbrev: t.abbrev, name: t.name?.default ?? `${t.placeName?.default} ${t.commonName?.default}` });
      const game = { id, gameDate: history.gameDate, startTimeUTC: history.startTimeUTC, home: team(scheduled.homeTeam), away: team(scheduled.awayTeam), gameType: 2, state: 'FUT' };
      rows.push({ game, history, homeFinal: raw.homeTeam.score, awayFinal: raw.awayTeam.score, sourceSha256: entry.sha256 }); sources.push({ gameId: id, ...entry });
    } catch (error) { rejected.push({ gameId: id, error: error.message }); }
  }
  if (missing.length || rejected.length) {
    await writeFile(resolve(archiveDir, 'reports', `${season}-coverage.json`), JSON.stringify({ wanted: wanted.size, parsed: rows.length, missing, rejected }, null, 2));
    throw new Error(`${season}: missing ${missing.length}, rejected ${rejected.length}; coverage report saved. No partial-season validation published.`);
  }
  const result = runNhlReplay(rows, season);
  const manifest = { season, sources: sources.sort((a, b) => a.gameId.localeCompare(b.gameId)) };
  const manifestBytes = JSON.stringify(manifest);
  const normalizedBytes = JSON.stringify({ season, rows: rows.sort((a, b) => a.game.id.localeCompare(b.game.id)) });
  await writeFile(resolve(archiveDir, 'reports', `${season}-inputs.json.gz`), gzipSync(normalizedBytes, { level: 9 }));
  const { rows: predictions, ...summary } = result;
  const report = { ...summary, reconstructedAt: new Date().toISOString(), inputManifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
    normalizedInputsSha256: createHash('sha256').update(normalizedBytes).digest('hex'), archivedGames: wanted.size };
  await writeFile(resolve(archiveDir, 'reports', `${season}-manifest.json`), manifestBytes);
  await writeFile(resolve(archiveDir, 'reports', `${season}-predictions.json`), JSON.stringify(predictions));
  await writeFile(resolve(archiveDir, 'reports', `${season}-report.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ season, games: report.gamesEvaluated, winLogLoss: report.game.winLogLoss, rollingHomeWinLogLoss: report.game.rollingHomeWinLogLoss, winBrier: report.game.winBrier, totalMae: report.totals.candidate.mae, coverage: report.coverage }, null, 2));
}
