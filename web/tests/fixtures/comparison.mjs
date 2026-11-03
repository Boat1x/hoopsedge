import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';

export const NOW = '2026-11-02T22:05:00Z';
export const RUN = '2026-11-02T22:00:00Z';
export const GAME = '401909910';
export const URL_PATH = `/game/${GAME}?d=2026-11-02`;
const base = JSON.parse(readFileSync(new URL('../../fixtures/slate.json', import.meta.url), 'utf8'));
const players = base.projections.filter(p => p.game_id === '401909907')
  .map(p => ({ ...p, game_id: GAME, team: p.team === 'CLE' ? 'NY' : 'BKN' }));
players[0].player = 'Alexandria Montgomery-Wellington III';
const offers = [
  ['DraftKings', 'draftkings', 110, '2026-11-02T22:04:00Z'],
  ['FanDuel', 'fanduel', 105, '2026-11-02T22:03:00Z'],
  ['The Extremely Long Sportsbook Display Name', 'betmgm', 500, '2026-11-02T21:40:00Z'],
  ['Missing Timestamp Sportsbook', 'betrivers', 200, null],
  ['Invalid Timestamp Sportsbook', 'ballybet', 300, 'not-a-date'],
].map(([book, book_key, price, quoted_at]) => ({ book, book_key, price, quoted_at, fetched_at: RUN,
  material: {status: 'verified_unchanged', checked_at: NOW, valid_until: '2026-11-02T22:10:00Z', material_input_version: 'synthetic-comparison-fixture'}, estimated_ev: .55 * (1 + price / 100) - 1, link: null }));
export const fixture = {
  slate: { ...base.slate, slate_date: '2026-11-02', injury_notes: [],
    meta: { prices_at: RUN, recommendation_status: 'Live calibration unvalidated' } },
  games: base.games.filter(g => g.game_id === GAME).map(g => ({ ...g, start_utc: '2026-11-03T02:00:00Z' })),
  projections: players,
  picks: Array.from({ length: 75 }, (_, i) => {
    const p = players[i % players.length];
    return { ...base.picks[0], game_id: GAME, market: 'player', athlete_id: p.athlete_id,
      player: p.player, selection: i % 2 ? 'under' : 'over', stat: ['pts', 'reb', 'ast'][i % 3],
      line: i + .5, book: offers[2].book, price: 500, p_model: .59, p_fair: .55, p_market: .52,
      fair_price: -122, ev: .155 - i / 10000, stake_frac: 0, is_pick: false,
      quoted_at: offers[2].quoted_at, source_run: RUN,
      extra: { source: 'the-odds-api', p_push: 0, recommendation_eligible: false,
        uncertainty: 'Live calibration unvalidated; no recommended stake. Sampling interval excludes model error.',
        model_sampling_interval: [.58, .60], offers } };
  }),
  parlays: [],
};

if (process.argv.includes('--write')) {
  const dest = new URL('../generated/', import.meta.url);
  mkdirSync(new URL('sims/', dest), { recursive: true });
  writeFileSync(new URL('slate.json', dest), JSON.stringify(fixture));
  // Reuse the existing offline draws, stamp this synthetic run to exercise the
  // real run checks without fetching or running any model/odds pipeline.
  const raw = gunzipSync(readFileSync(new URL('../../fixtures/sims/401909907.bin.gz', import.meta.url)));
  const len = raw.readUInt32LE(0);
  const manifest = JSON.parse(raw.subarray(4, len + 4));
  const header = Buffer.from(JSON.stringify({ ...manifest, game_id: GAME, home: 'NY', away: 'BKN', run: RUN }));
  const prefix = Buffer.alloc(4); prefix.writeUInt32LE(header.length);
  writeFileSync(new URL(`sims/${GAME}.bin.gz`, dest), gzipSync(Buffer.concat([prefix, header, raw.subarray(len + 4)])));
}
