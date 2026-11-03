import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { compileNhl } from './nhl-runtime.mjs';
const load = await compileNhl(['lib/nhl/replay.ts']);
const { runNhlReplay } = load('replay');
const seasons = process.argv.slice(2).length ? process.argv.slice(2) : ['20252026', '20262027'];
function compare(actual, expected, path = '') {
  if (typeof actual === 'number' && typeof expected === 'number' && Math.abs(actual - expected) < 1e-10) return;
  if (actual === expected) return;
  if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
    if (Object.keys(actual).length !== Object.keys(expected).length) throw new Error('Shape differs: ' + path);
    for (const key of Object.keys(actual)) compare(actual[key], expected[key], path + '.' + key);
    return;
  }
  throw new Error('Replay differs: ' + path);
}
for (const season of seasons) {
  const report = JSON.parse(await readFile(`../docs/evidence/nhl-${season}-report.json`, 'utf8'));
  const body = gunzipSync(await readFile(`../docs/evidence/nhl-${season}-inputs.json.gz`));
  if (createHash('sha256').update(body).digest('hex') !== report.normalizedInputsSha256) throw new Error('Normalized archive hash mismatch');
  const payload = JSON.parse(body.toString('utf8'));
  if (payload.season !== season) throw new Error('Archive season mismatch');
  const manifestBody = await readFile(`../docs/evidence/nhl-${season}-manifest.json`);
  if (createHash('sha256').update(manifestBody).digest('hex') !== report.inputManifestSha256) throw new Error('Manifest hash mismatch');
  const sources = new Map(JSON.parse(manifestBody).sources.map(s => [s.gameId, s.sha256]));
  if (sources.size !== payload.rows.length || payload.rows.some(r => sources.get(r.game.id) !== r.sourceSha256)) throw new Error('Game/source coverage mismatch');
  const { rows, ...summary } = runNhlReplay(payload.rows, season);
  for (const key of Object.keys(summary)) compare(summary[key], report[key], key);
  compare(rows, JSON.parse(await readFile(`../docs/evidence/nhl-${season}-predictions.json`, 'utf8')), 'predictions');
  console.log(`Verified ${season}: ${rows.length} forecasts and every reported metric reproduced offline; hashes match.`);
}
