import { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const migration = '20261115201031_publication_transaction_deadline.sql';
const sql = (name: string) => readFileSync(`../supabase/migrations/${name}`, 'utf8');
const pack = Buffer.from('explicit synthetic SQL fixture; not a real forecast');
const packHash = createHash('sha256').update(pack).digest('hex');
const iso = (ms: number) => new Date(ms).toISOString();

function payload(now = Date.now()) {
  const game = { game_id: 'fixture-game', start_utc: iso(now + 3_600_000), home_abbr: 'AAA', away_abbr: 'BBB',
    home_name: 'Fixture Home', away_name: 'Fixture Away', proj_home: 110, proj_away: 105,
    fair_home_spread: -5, proj_total: 215, p_home_win: 0.55, p_ot: 0.03 };
  return {
    slate: { slate_date: iso(now).slice(0, 10), model_version: 'synthetic-test', n_sims: 100, min_edge: 0.01,
      meta: { prediction_run_id: iso(now - 60_000), quote_snapshot_id: 'snapshot-original', recommendation_status: 'disabled_unvalidated',
        forward_receipt: { capture_id: '1'.repeat(64), manifest_sha256: '2'.repeat(64),
          path: `forward/v1/captures/${'1'.repeat(64)}/manifest.json`, stored_at: iso(now - 10_000), source_archive: { sha256: '3'.repeat(64) } },
        decision_inputs: { games: [{ ...game, status: 'STATUS_PRE' }] },
        material_by_game: { 'fixture-game': { status: 'verified_unchanged', checked_at: iso(now - 5_000), valid_until: iso(now + 240_000) } } as Record<string, { status: string; checked_at: string; valid_until: string }>,
        model_pack_hashes: { 'fixture-game': packHash } as Record<string, string>,
      },
    },
    games: [game],
    projections: [{ game_id: game.game_id, athlete_id: 'fixture-player', player: 'Fixture Player', team: 'AAA', minutes: 30, proj: { pts: [20, 19.5, 0.51] } }],
    picks: [{ game_id: game.game_id, market: 'moneyline', selection: 'home', line: null, stat: null, athlete_id: null,
      player: null, book: 'fixture-book', price: -110, p_model: 0.55, p_market: 0.5, p_fair: 0.55, ev: 0.05,
      fair_price: -122, stake_frac: 0, is_pick: false, label: 'Fixture Home moneyline', quoted_at: iso(now - 5_000) }],
    parlays: [],
    ledger: { published_by: 'synthetic regression', prices_at: iso(now - 5_000), seed: 7, n_candidates: 1,
      candidates_path: 'fixture/never-a-production-source.csv.gz', candidates_sha256: '4'.repeat(64) },
    simulation_packs: [{ game_id: game.game_id, n_sims: 100, pack_b64: pack.toString('base64') }],
  };
}
type Payload = ReturnType<typeof payload>;
type DatabaseState = { slates: number; games: number; projections: number; picks: number; runs: number; packs: number;
  ledger: unknown; prices: number[] | null; pack_values: string[] | null };

function recovery() {
  const p = payload(); p.picks = []; p.ledger.n_candidates = 0;
  return { ...p, slate: { ...p.slate, meta: { ...p.slate.meta, recovery: {
    schema: 'archived-forecast-recovery-v1', eligible_games: ['fixture-game'],
  } } } };
}

function refresh(base: Payload) {
  const next = structuredClone(base);
  next.slate.meta.quote_snapshot_id = 'snapshot-refreshed';
  next.slate.meta.forward_receipt.capture_id = '5'.repeat(64);
  next.slate.meta.forward_receipt.path = `forward/v1/captures/${'5'.repeat(64)}/manifest.json`;
  next.picks[0].price = -105;
  return { ...next, slate: { ...next.slate, meta: { ...next.slate.meta, refresh_guard: {
    prediction_run_id: base.slate.meta.prediction_run_id, quote_snapshot_id: base.slate.meta.quote_snapshot_id,
    monitored_games: ['fixture-game'], refreshed_games: ['fixture-game'], refreshed_quotes: structuredClone(next.picks),
  } } } };
}

describe('recorded publication transaction', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create schema private; create schema extensions;
      create role anon; create role authenticated; create role service_role bypassrls;
      create function private.is_member() returns boolean language sql as $$select true$$;
      -- PGlite lacks pgcrypto; its built-in SHA-256 supplies the identical digest
      -- operation needed by the real migration, including rejection of bad packs.
      create function extensions.digest(bytea,text) returns bytea language sql immutable as $$select sha256($1)$$;`);
    const init = sql('20261102152448_init.sql');
    await db.exec(init.slice(init.indexOf('create table public.slates'), init.indexOf('-- --------------------------------------------------------------- bets')));
    await db.exec(`alter table public.games add column is_current boolean not null default true;
      alter table public.player_projections add column is_current boolean not null default true;
      alter table public.parlays add column is_current boolean not null default true;
      alter table public.picks add column is_current boolean not null default true;
      create index picks_unsettled_idx on public.picks(slate_date) where result is null;`);
    const ledger = sql('20261102201500_run_ledger.sql');
    await db.exec(ledger.slice(ledger.indexOf('create table public.runs'), ledger.indexOf("-- each run's candidate file")));
    await db.exec(sql('20261102210000_run_ledger_parlays.sql'));
    await db.exec(sql('20261102220000_runs_complete.sql'));
    const ingest = sql('20261102154657_ingest_functions.sql');
    await db.exec(ingest.slice(ingest.indexOf('create function public.ingest_sim_pack'), ingest.indexOf('create function public.pipeline_settle')));
    await db.exec(sql(migration));
    await db.exec(`grant usage on schema public, private, extensions to service_role;
      grant all on all tables in schema public to service_role;
      grant usage on all sequences in schema public to service_role;
      create sequence public.write_witness;
      grant usage,select on sequence public.write_witness to service_role;
      create function private.delay_publication() returns trigger language plpgsql as $$begin
        if current_setting('test.delay_publication',true)='on' then
          perform nextval('public.write_witness');
          perform pg_sleep(0.65);
        end if;
        return new;
      end$$;
      create trigger publication_test_delay after insert on public.sim_packs for each row execute function private.delay_publication();
      create trigger publication_refresh_test_delay after insert on public.runs for each row execute function private.delay_publication();`);
  }, 20_000);
  beforeEach(async () => {
    await db.exec(`reset role; set test.delay_publication='off';
      alter table public.runs disable trigger user; alter table public.run_picks disable trigger user; alter table public.run_parlays disable trigger user;
      truncate public.slates, public.games, public.player_projections, public.picks, public.parlays, public.sim_packs, public.runs, public.run_picks, public.run_parlays cascade;
      alter table public.runs enable trigger user; alter table public.run_picks enable trigger user; alter table public.run_parlays enable trigger user;
      alter sequence public.write_witness restart with 1;
      set role service_role;`);
  });
  afterAll(async () => { await db?.close(); });

  const publish = (p: unknown) => db.query<{ result: { run_id: number; idempotent?: boolean } }>('select public.publish_recorded_analysis($1::jsonb) as result', [JSON.stringify(p)]);
  const state = async () => (await db.query<DatabaseState>(`select
    (select count(*) from public.slates) slates, (select count(*) from public.games) games,
    (select count(*) from public.player_projections) projections, (select count(*) from public.picks) picks,
    (select count(*) from public.runs) runs, (select count(*) from public.sim_packs) packs,
    (select jsonb_agg(meta order by id) from public.runs) ledger,
    (select jsonb_agg(price order by id) from public.picks) prices,
    (select jsonb_agg(encode(pack,'hex') order by game_id) from public.sim_packs) pack_values`).then(r => r.rows[0]));

  it('publishes original evidence once and makes the same recorded retry idempotent', async () => {
    const p = payload(), original = structuredClone(p);
    const first = (await publish(p)).rows[0].result;
    const before = await state();
    expect((await publish(p)).rows[0].result).toEqual({ run_id: first.run_id, idempotent: true });
    expect(await state()).toEqual(before);
    expect(p).toEqual(original);
    expect((await db.query<{ meta: unknown }>('select meta from public.slates')).rows[0].meta).toEqual(original.slate.meta);
  });

  for (const mode of ['ordinary', 'refresh'] as const) for (const cause of ['quote', 'material', 'cutoff'] as const) {
    it(`${mode}: rolls back all writes when ${cause} expires during ingestion`, async () => {
      const p = payload();
      if (mode === 'refresh') await publish(p);
      const before = await state();
      await db.exec("set test.delay_publication='on'");
      const refreshed = mode === 'refresh' ? refresh(p) : null;
      const candidate = refreshed ?? p;
      const boundary = Date.now() + 450;
      if (cause === 'quote') candidate.picks[0].quoted_at = iso(boundary - 1_200_000);
      if (cause === 'material') candidate.slate.meta.material_by_game['fixture-game'].valid_until = iso(boundary);
      if (cause === 'cutoff') {
        candidate.games[0].start_utc = iso(boundary + 120_000);
        candidate.slate.meta.decision_inputs.games[0].start_utc = candidate.games[0].start_utc;
        if (mode === 'refresh') await db.query('update public.games set start_utc=$1', [candidate.games[0].start_utc]);
      }
      if (refreshed) refreshed.slate.meta.refresh_guard.refreshed_quotes = structuredClone(candidate.picks);
      await expect(publish(candidate)).rejects.toThrow(/expired|pregame|cutoff/);
      // nextval survives rollback: this proves rejection happened after writes,
      // rather than only exercising the existing pre-ingest guard.
      expect((await db.query<{ is_called: boolean }>('select is_called from public.write_witness')).rows[0].is_called).toBe(true);
      expect(await state()).toEqual(before);
    });
  }

  it('forecast-only recovery checks material with no priced picks, including after pack writes', async () => {
    const p = recovery();
    const before = await state();
    await db.exec("set test.delay_publication='on'");
    p.slate.meta.material_by_game['fixture-game'].valid_until = iso(Date.now() + 450);
    await expect(publish(p)).rejects.toThrow(/material expired/i);
    expect((await db.query<{ is_called: boolean }>('select is_called from public.write_witness')).rows[0].is_called).toBe(true);
    expect(await state()).toEqual(before);
    await db.exec("set test.delay_publication='off'");
    const next = structuredClone(p);
    next.slate.meta.material_by_game['fixture-game'].checked_at = iso(Date.now());
    next.slate.meta.material_by_game['fixture-game'].valid_until = iso(Date.now() + 240_000);
    next.slate.meta.quote_snapshot_id = 'synthetic-new-recorded-attestation';
    await publish(next);
    expect((await state()).picks).toBe(0);
    expect((await state()).packs).toBe(1);
    expect(p.slate.meta.material_by_game['fixture-game'].valid_until).not.toEqual(next.slate.meta.material_by_game['fixture-game'].valid_until);
  });

  it('a future invalidated game cannot mask an eligible recovery game crossing cutoff', async () => {
    const p = recovery();
    const other = { ...p.games[0], game_id: 'fixture-future-invalidated' };
    p.games.push(other);
    p.slate.meta.decision_inputs.games.push({ ...other, status: 'STATUS_PRE' });
    p.slate.meta.material_by_game[other.game_id] = { status: 'material_changed', checked_at: iso(Date.now()), valid_until: iso(Date.now() + 240_000) };
    p.slate.meta.model_pack_hashes[other.game_id] = packHash;
    p.simulation_packs.push({ ...p.simulation_packs[0], game_id: other.game_id });
    const before = await state();
    await db.exec("set test.delay_publication='on'");
    p.games[0].start_utc = iso(Date.now() + 120_450);
    p.slate.meta.decision_inputs.games[0].start_utc = p.games[0].start_utc;
    await expect(publish(p)).rejects.toThrow(/Recovery material expired or eligible game crossed/);
    expect((await db.query<{ is_called: boolean }>('select is_called from public.write_witness')).rows[0].is_called).toBe(true);
    expect(await state()).toEqual(before);
  });

  it('recovery eligible IDs require exact original/published start and verified material', async () => {
    const unknown = recovery(); unknown.slate.meta.recovery.eligible_games = ['unknown'];
    await expect(publish(unknown)).rejects.toThrow(/Recovery material expired or eligible game crossed/);
    const mismatch = recovery(); mismatch.games[0].start_utc = iso(Date.now() + 7_200_000);
    await expect(publish(mismatch)).rejects.toThrow(/Recovery material expired or eligible game crossed/);
    const invalid = recovery(); invalid.slate.meta.material_by_game['fixture-game'].status = 'required_unavailable';
    await expect(publish(invalid)).rejects.toThrow(/Recovery material expired or eligible game crossed/);
    expect((await state()).runs).toBe(0);
  });

  it('rejects already expired forecast-only material before writing and preserves unavailable research', async () => {
    const p = payload(); p.picks = []; p.ledger.n_candidates = 0;
    p.slate.meta.material_by_game['fixture-game'].valid_until = iso(Date.now() - 1);
    await expect(publish(p)).rejects.toThrow(/Material verification expired/);
    expect((await state()).runs).toBe(0);
    p.slate.meta.material_by_game['fixture-game'].status = 'required_unavailable';
    await publish(p);
    expect((await db.query<{ meta: Payload['slate']['meta'] }>('select meta from public.slates')).rows[0].meta.material_by_game['fixture-game'].status).toBe('required_unavailable');
  });

  it('retains immutable receipt, frozen pack, research-only and guarded-refresh checks', async () => {
    const p = payload();
    const badPack = structuredClone(p); badPack.simulation_packs[0].pack_b64 = Buffer.from('changed').toString('base64');
    await expect(publish(badPack)).rejects.toThrow(/Simulation pack differs/);
    const badReceipt = structuredClone(p); badReceipt.slate.meta.forward_receipt.path = 'other';
    await expect(publish(badReceipt)).rejects.toThrow(/Immutable forward/);
    const recommendation = structuredClone(p); recommendation.picks[0].is_pick = true;
    await expect(publish(recommendation)).rejects.toThrow(/Research publication/);
    await publish(p);
    const stale = refresh(p); stale.slate.meta.refresh_guard.quote_snapshot_id = 'wrong-current-snapshot';
    await expect(publish(stale)).rejects.toThrow(/changed during refresh/);
    const current = refresh(p); await publish(current);
    expect((await state()).runs).toBe(2);
    expect((await state()).prices).toEqual([-105]);
  });

  it('keeps the 30-second ceiling exclusive to the service-role publication RPC', async () => {
    const config = await db.query<{ proconfig: string[]; prosecdef: boolean }>("select proconfig,prosecdef from pg_proc where oid='public.publish_recorded_analysis(jsonb)'::regprocedure");
    expect(config.rows[0].proconfig).toContain('statement_timeout=30s');
    expect(config.rows[0].prosecdef).toBe(false);
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      await expect(publish(payload())).rejects.toThrow(/permission denied for function/);
    }
    await db.exec('reset role');
    expect((await db.query<{ rolconfig: string[] | null }>("select rolconfig from pg_roles where rolname in ('anon','authenticated','service_role')")).rows.every(r => r.rolconfig === null)).toBe(true);
  });
});
