import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { compileNhl } from './nhl-runtime.mjs';
const load = await compileNhl(['lib/nhl/transport.ts']);
const { loadNhlSlate, easternDate } = load('provider');
const { createNhlTransport } = load('transport');
const archive = JSON.parse(await readFile('lib/nhl/history-seed.json', 'utf8'));
const requested = [], statuses = [];
const transport = createNhlTransport({ fetcher: async (url, init) => { requested.push(url); const r = await fetch(url, init); statuses.push(r.status); return r; } });
const receipts = new Map();
const read = async path => { if (!receipts.has(path)) receipts.set(path, await transport(path)); return receipts.get(path); };
const start = Date.now(), now = new Date();
const initial = await loadNhlSlate({ date: easternDate(now), asOf: now.toISOString(), read, scheduleOnly: true });
const scheduleFirstElapsedMs = Date.now() - start, requestsBeforeBoard = requested.length;
const slate = await loadNhlSlate({ date: easternDate(now), asOf: now.toISOString(), read, archive });
const calls = requested.length;
const elapsedMs = Date.now() - start, repeatStart = Date.now();
const second = await loadNhlSlate({ date: easternDate(new Date()), asOf: new Date().toISOString(), read, archive });
const report = { checkedAt: new Date().toISOString(), date: slate.date, status: slate.status, games: slate.games.length,
  mode: 'local-provider-integration', cacheUnderTest: 'in-memory receipt map; Next persistent cache and deployed hosting not exercised',
  forecasts: slate.games.filter(g => g.projection).length, playerProjections: slate.games.reduce((n, g) => n + (g.projection?.players.length ?? 0), 0),
  initialGames: initial.games.length, scheduleFirstElapsedMs, requestsBeforeBoard,
  elapsedMs, repeatedElapsedMs: Date.now() - repeatStart, firstLoadNetworkRequests: calls, repeatedLoadNetworkRequests: requested.length - calls, httpStatuses: statuses,
  secondStatus: second.status, sourceReceipts: slate.sources.length, details: slate.games.map(g => ({ game: `${g.game.away.abbrev} at ${g.game.home.abbrev}`, projected: !!g.projection, reason: g.unavailableReason, warnings: g.warnings })) };
await mkdir('test-results', { recursive: true });
await writeFile('test-results/nhl-live-verified.json', JSON.stringify(report, null, 2));
await writeFile('test-results/nhl-live-slate.json', JSON.stringify(slate));
console.log(JSON.stringify(report, null, 2));
if (slate.status !== 'ready' || report.forecasts !== slate.games.length) process.exitCode = 1;
