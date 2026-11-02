-- hoopsedge: an append-only ledger of every published run.
--
-- `picks` keeps one row per leg per slate, and each new run overwrites that
-- row's price and chances: it is what the app shows now. The ledger keeps what
-- every run said, for good:
--   * runs: one row per publish (who published it, model version, when the
--     prices were taken, box-score cutoff, seed, simulations, weights, and the
--     path and SHA-256 of the run's full candidate file)
--   * run_picks: one row per recommendation that run made, with the exact
--     book, price, quote time and chances
-- Neither table can be updated, deleted or truncated, the service role
-- included. The candidate file (every leg the run priced, selected or not) goes
-- to the private `ledger` storage bucket, named by its hash.

create table public.runs (
  id bigint generated always as identity primary key,
  slate_date date not null,
  published_at timestamptz not null default now(),
  published_by text,
  model_version text,
  data_through date,
  prices_at timestamptz,
  n_sims int,
  seed int,
  min_edge numeric,
  blend_weights jsonb not null default '{}',
  meta jsonb not null default '{}',
  candidates_path text,
  candidates_sha256 text,
  n_candidates int
);
create index runs_slate_date on public.runs (slate_date, published_at);

create table public.run_picks (
  id bigint generated always as identity primary key,
  run_id bigint not null references public.runs (id),
  pick_id bigint,              -- the picks row for this leg at publish time (no FK: the ledger stands alone)
  game_id text not null,
  market text not null,
  selection text not null,
  line numeric,
  stat text,
  athlete_id text,
  player text,
  book text,
  price int not null,
  quoted_at timestamptz,       -- when the book last updated the price, if the feed said
  p_model numeric,
  p_market numeric,
  p_fair numeric not null,
  ev numeric not null,
  fair_price int,
  stake_frac numeric not null default 0,
  label text
);
create index run_picks_run on public.run_picks (run_id);
create index run_picks_pick on public.run_picks (pick_id);

create function private.append_only() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'public.% is append-only', tg_table_name using errcode = '42501';
end;
$$;

create trigger runs_append_only before update or delete on public.runs
  for each row execute function private.append_only();
create trigger runs_no_truncate before truncate on public.runs
  for each statement execute function private.append_only();
create trigger run_picks_append_only before update or delete on public.run_picks
  for each row execute function private.append_only();
create trigger run_picks_no_truncate before truncate on public.run_picks
  for each statement execute function private.append_only();

alter table public.runs enable row level security;
alter table public.run_picks enable row level security;
create policy runs_read on public.runs for select to authenticated using (private.is_member());
create policy run_picks_read on public.run_picks for select to authenticated using (private.is_member());
revoke insert, update, delete, truncate on public.runs, public.run_picks from anon, authenticated;

-- each run's candidate file; no storage policies, so only the service role reaches it
insert into storage.buckets (id, name, public) values ('ledger', 'ledger', false)
on conflict (id) do nothing;

-- publishing now also writes the ledger, in the same transaction as the picks
create or replace function public.ingest_slate(p_payload jsonb)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  d date := (p_payload->'slate'->>'slate_date')::date;
  n_games int; n_proj int; n_picks int; n_parlays int; n_logged int;
  v_run bigint;
begin
  if d is null then
    raise exception 'payload.slate.slate_date is required' using errcode = '22023';
  end if;

  insert into public.slates (slate_date, run_at, model_version, data_through, n_sims, min_edge,
                             blend_weights, injury_notes, meta)
  select d, now(), x.model_version, x.data_through, x.n_sims, x.min_edge,
         coalesce(x.blend_weights, '{}'), coalesce(x.injury_notes, '[]'), coalesce(x.meta, '{}')
  from jsonb_to_record(p_payload->'slate') as x(model_version text, data_through date, n_sims int,
                                                min_edge numeric, blend_weights jsonb, injury_notes jsonb, meta jsonb)
  on conflict (slate_date) do update set
    run_at = excluded.run_at, model_version = excluded.model_version, data_through = excluded.data_through,
    n_sims = excluded.n_sims, min_edge = excluded.min_edge, blend_weights = excluded.blend_weights,
    injury_notes = excluded.injury_notes, meta = excluded.meta;

  update public.games set is_current = false where slate_date = d;
  insert into public.games (slate_date, game_id, start_utc, home_abbr, away_abbr, home_name, away_name,
                            proj_home, proj_away, fair_home_spread, proj_total, p_home_win, p_ot,
                            book, book_home_spread, book_total, book_home_ml, book_away_ml, is_current)
  select d, x.game_id, x.start_utc, x.home_abbr, x.away_abbr, x.home_name, x.away_name,
         x.proj_home, x.proj_away, x.fair_home_spread, x.proj_total, x.p_home_win, x.p_ot,
         x.book, x.book_home_spread, x.book_total, x.book_home_ml, x.book_away_ml, true
  from jsonb_to_recordset(p_payload->'games') as x(game_id text, start_utc timestamptz, home_abbr text,
       away_abbr text, home_name text, away_name text, proj_home numeric, proj_away numeric,
       fair_home_spread numeric, proj_total numeric, p_home_win numeric, p_ot numeric, book text,
       book_home_spread numeric, book_total numeric, book_home_ml int, book_away_ml int)
  on conflict (slate_date, game_id) do update set
    start_utc = excluded.start_utc, home_abbr = excluded.home_abbr, away_abbr = excluded.away_abbr,
    home_name = excluded.home_name, away_name = excluded.away_name, proj_home = excluded.proj_home,
    proj_away = excluded.proj_away, fair_home_spread = excluded.fair_home_spread,
    proj_total = excluded.proj_total, p_home_win = excluded.p_home_win, p_ot = excluded.p_ot,
    book = excluded.book, book_home_spread = excluded.book_home_spread, book_total = excluded.book_total,
    book_home_ml = excluded.book_home_ml, book_away_ml = excluded.book_away_ml, is_current = true;
  get diagnostics n_games = row_count;

  update public.player_projections set is_current = false where slate_date = d;
  insert into public.player_projections (slate_date, game_id, athlete_id, player, team, minutes, status_note,
                                         proj, is_current)
  select d, x.game_id, x.athlete_id, x.player, x.team, x.minutes, x.status_note, x.proj, true
  from jsonb_to_recordset(p_payload->'projections') as x(game_id text, athlete_id text, player text, team text,
       minutes numeric, status_note text, proj jsonb)
  on conflict (slate_date, game_id, athlete_id) do update set
    player = excluded.player, team = excluded.team, minutes = excluded.minutes,
    status_note = excluded.status_note, proj = excluded.proj, is_current = true;
  get diagnostics n_proj = row_count;

  -- picks keep their ids across re-runs so logged bets stay linked to them
  update public.picks set is_current = false, is_pick = false where slate_date = d;
  insert into public.picks (slate_date, game_id, market, selection, line, stat, athlete_id, player, book,
                            price, p_model, p_market, p_fair, ev, fair_price, stake_frac, is_pick, label,
                            is_current)
  select d, x.game_id, x.market, x.selection, x.line, x.stat, x.athlete_id, x.player, x.book,
         x.price, x.p_model, x.p_market, x.p_fair, x.ev, x.fair_price, coalesce(x.stake_frac, 0),
         coalesce(x.is_pick, false), x.label, true
  from jsonb_to_recordset(p_payload->'picks') as x(game_id text, market text, selection text, line numeric,
       stat text, athlete_id text, player text, book text, price int, p_model numeric, p_market numeric,
       p_fair numeric, ev numeric, fair_price int, stake_frac numeric, is_pick boolean, label text)
  on conflict on constraint picks_leg_key do update set
    player = excluded.player, price = excluded.price, p_model = excluded.p_model, p_market = excluded.p_market,
    p_fair = excluded.p_fair, ev = excluded.ev, fair_price = excluded.fair_price,
    stake_frac = excluded.stake_frac, is_pick = excluded.is_pick, label = excluded.label, is_current = true;
  get diagnostics n_picks = row_count;

  update public.parlays set is_current = false where slate_date = d;
  insert into public.parlays (slate_date, same_game, game_id, legs, p_hit, correlation_lift, fair_american,
                              offered_american, ev, stake_frac, is_current)
  select d, x.same_game, x.game_id, x.legs, x.p_hit, x.correlation_lift, x.fair_american,
         x.offered_american, x.ev, coalesce(x.stake_frac, 0), true
  from jsonb_to_recordset(p_payload->'parlays') as x(same_game boolean, game_id text, legs jsonb, p_hit numeric,
       correlation_lift numeric, fair_american int, offered_american int, ev numeric, stake_frac numeric);
  get diagnostics n_parlays = row_count;

  -- the ledger: what this run said, kept for good
  insert into public.runs (slate_date, published_by, model_version, data_through, prices_at, n_sims, seed,
                           min_edge, blend_weights, meta, candidates_path, candidates_sha256, n_candidates)
  select d, l.published_by, x.model_version, x.data_through, l.prices_at, x.n_sims, l.seed, x.min_edge,
         coalesce(x.blend_weights, '{}'), coalesce(x.meta, '{}'), l.candidates_path, l.candidates_sha256,
         l.n_candidates
  from jsonb_to_record(p_payload->'slate') as x(model_version text, data_through date, n_sims int,
                                                min_edge numeric, blend_weights jsonb, meta jsonb),
       jsonb_to_record(coalesce(p_payload->'ledger', '{}')) as l(published_by text, prices_at timestamptz,
                                                              seed int, candidates_path text,
                                                              candidates_sha256 text, n_candidates int)
  returning id into v_run;

  insert into public.run_picks (run_id, pick_id, game_id, market, selection, line, stat, athlete_id, player, book,
                                price, quoted_at, p_model, p_market, p_fair, ev, fair_price, stake_frac, label)
  select v_run, p.id, x.game_id, x.market, x.selection, x.line, x.stat, x.athlete_id, x.player, x.book,
         x.price, x.quoted_at, x.p_model, x.p_market, x.p_fair, x.ev, x.fair_price, coalesce(x.stake_frac, 0),
         x.label
  from jsonb_to_recordset(p_payload->'picks') as x(game_id text, market text, selection text, line numeric,
       stat text, athlete_id text, player text, book text, price int, quoted_at timestamptz, p_model numeric,
       p_market numeric, p_fair numeric, ev numeric, fair_price int, stake_frac numeric, is_pick boolean,
       label text)
  left join public.picks p
    on p.slate_date = d and p.game_id = x.game_id and p.market = x.market and p.selection = x.selection
   and p.line is not distinct from x.line and p.stat is not distinct from x.stat
   and p.athlete_id is not distinct from x.athlete_id and p.book is not distinct from x.book
  where coalesce(x.is_pick, false);
  get diagnostics n_logged = row_count;

  return jsonb_build_object('slate_date', d, 'games', n_games, 'projections', n_proj,
                            'picks', n_picks, 'parlays', n_parlays, 'run_id', v_run, 'logged', n_logged);
end;
$$;
