// Single-process, paced, resumable official-feed archive. No alternate hosts or proxies.
import { readFile, writeFile, mkdir, rename, open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const archiveDir = resolve(root, 'data/raw/nhl');
const origin = 'https://api-web.nhle.com';
const teams = 'ANA BOS BUF CAR CBJ CGY CHI COL DAL DET EDM FLA LAK MIN MTL NJD NSH NYI NYR OTT PHI PIT SEA SJS STL TBL TOR UTA VAN VGK WPG WSH'.split(' ');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hash = body => createHash('sha256').update(body).digest('hex');

export async function readIndex() {
  try { return JSON.parse(await readFile(resolve(archiveDir, 'index.json'), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return { version: 1, entries: {} }; throw e; }
}
export async function readArchived(entry) {
  if (!entry || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error('Invalid archive content hash');
  const body = await readFile(resolve(archiveDir, 'objects', `${entry.sha256}.json`));
  if (hash(body) !== entry.sha256) throw new Error('Archive content hash mismatch');
  return JSON.parse(body.toString('utf8'));
}
export async function collect({ seasons, date, interval = 600 } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || new Date(date + 'T12:00:00Z').toISOString().slice(0, 10) !== date) throw new Error('Supply a valid Eastern cutoff date.');
  const firstYear = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 9 ? 1 : 0);
  seasons ??= [`${firstYear}${firstYear + 1}`, `${firstYear - 1}${firstYear}`];
  if (interval < 500) throw new Error('Minimum request spacing is 500ms.');
  await mkdir(resolve(archiveDir, 'objects'), { recursive: true });
  const lockPath = resolve(archiveDir, 'collector.lock');
  const index = await readIndex();
  const lock = await open(lockPath, 'wx');
  let lastRequest = 0, fetched = 0, cached = 0, rateLimits = 0;
  const save = async () => {
    const tmp = resolve(archiveDir, 'index.tmp');
    await writeFile(tmp, JSON.stringify(index)); await rename(tmp, resolve(archiveDir, 'index.json'));
  };
  async function get(path, final = false) {
    const old = index.entries[path];
    if (old && (final || Date.now() - Date.parse(old.fetchedAt) < 180_000)) { cached++; return readArchived(old); }
    for (let attempt = 0; attempt < 5; attempt++) {
      await sleep(Math.max(0, lastRequest + interval - Date.now())); lastRequest = Date.now();
      let response = await fetch(origin + path, { headers: { Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
      let resolvedUrl = origin + path;
      if ([301, 302, 307, 308].includes(response.status)) {
        const team = path.match(/^\/v1\/roster\/([A-Z]{2,3})\/current$/)?.[1];
        const destination = new URL(response.headers.get('location') ?? '', origin);
        if (!team || destination.origin !== origin || !new RegExp(`^/v1/roster/${team}/[0-9]{8}$`).test(destination.pathname) || destination.search) throw new Error(`Unexpected provider redirect: ${path}`);
        await sleep(Math.max(0, lastRequest + interval - Date.now())); lastRequest = Date.now();
        resolvedUrl = destination.href;
        response = await fetch(resolvedUrl, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
      }
      if (response.status === 403) throw new Error(`Provider denied access: ${path}. Collection stopped.`);
      if (response.status === 429 || response.status >= 500) {
        if (response.status === 429) rateLimits++;
        const retry = response.headers.get('retry-after');
        const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : retry ? Date.parse(retry) - Date.now() : 0;
        const wait = Math.max(60_000 * 2 ** attempt, Number.isFinite(delay) ? delay : 0);
        console.log(JSON.stringify({ event: 'provider-cooldown', status: response.status, seconds: wait / 1000, path }));
        await sleep(wait); continue;
      }
      if (!response.ok) throw new Error(`Feed ${response.status}: ${path}`);
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Unexpected feed content type');
      const body = Buffer.from(await response.arrayBuffer());
      if (body.length > 4_000_000) throw new Error('Feed response too large');
      const data = JSON.parse(body.toString('utf8')), sha256 = hash(body);
      await writeFile(resolve(archiveDir, 'objects', `${sha256}.json`), body, { flag: 'wx' }).catch(e => { if (e.code !== 'EEXIST') throw e; });
      index.entries[path] = { url: origin + path, resolvedUrl, fetchedAt: new Date().toISOString(), sha256 };
      await save(); fetched++;
      if (fetched % 25 === 0) console.log(JSON.stringify({ event: 'progress', fetched, cached, rateLimits, path }));
      return data;
    }
    throw new Error(`Retry budget exhausted: ${path}`);
  }
  try {
    await get(`/v1/schedule/${date}`);
    for (const season of seasons) {
      const games = new Map();
      for (const team of teams) {
        const schedule = await get(`/v1/club-schedule-season/${team}/${season}`);
        if (!Array.isArray(schedule.games)) throw new Error('Schedule games missing');
        for (const game of schedule.games) if (game.gameType === 2 && ['OFF', 'FINAL'].includes(game.gameState) && game.gameDate < date) games.set(game.id, game);
        if (season === seasons[0]) await get(`/v1/roster/${team}/current`);
      }
      console.log(JSON.stringify({ event: 'season', season, completedGames: games.size }));
      for (const game of [...games.values()].sort((a, b) => b.gameDate.localeCompare(a.gameDate) || b.id - a.id)) await get(`/v1/gamecenter/${game.id}/boxscore`, true);
    }
    const receipt = { finishedAt: new Date().toISOString(), fetched, cached, rateLimits, entries: Object.keys(index.entries).length, seasons, date, minimumRequestSpacingMs: interval };
    await writeFile(resolve(archiveDir, 'collection.json'), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ event: 'complete', ...receipt }));
  } finally {
    await lock.close();
    // Only the lock created by this process is unlinked.
    const { unlink } = await import('node:fs/promises'); await unlink(lockPath);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const date = process.argv[2] ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const firstYear = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 9 ? 1 : 0);
  await collect({ date, seasons: process.argv.includes('--current-only') ? [`${firstYear}${firstYear + 1}`] : undefined });
}
