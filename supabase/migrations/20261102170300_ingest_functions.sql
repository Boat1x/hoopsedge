-- hoopsedge: publishing and settlement functions (service role only).
--
-- Re-publishing a slate never deletes rows: rows from an earlier run are
-- flagged is_current = false and the app reads only current rows, so bets keep
-- their links to the picks they came from and every run stays auditable.

alter table public.games add column is_current boolean not null default true;
alter table public.player_projections add column is_current boolean not null default true;
alter table public.parlays add column is_current boolean not null default true;

create function public.ingest_slate(p_payload jsonb)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  d date := (p_payload->'slate'->>'slate_date')::date;
  n_games int; n_proj int; n_picks int; n_parlays int;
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

  return jsonb_build_object('slate_date', d, 'games', n_games, 'projections', n_proj,
                            'picks', n_picks, 'parlays', n_parlays);
end;
$$;

create function public.ingest_sim_pack(p_date date, p_game text, p_n int, p_pack_b64 text)
returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  b bytea := decode(p_pack_b64, 'base64');
begin
  insert into public.sim_packs (slate_date, game_id, n_sims, bytes, pack)
  values (p_date, p_game, p_n, length(b), b)
  on conflict (slate_date, game_id) do update
    set n_sims = excluded.n_sims, bytes = excluded.bytes, pack = excluded.pack;
  return length(b);
end;
$$;

create function public.pipeline_settle(p_payload jsonb)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  n_picks int; n_parlays int; n_bets int;
begin
  update public.picks p
     set result = x.result, p_close = x.p_close, closing_price = x.closing_price, settled_at = now()
    from jsonb_to_recordset(coalesce(p_payload->'picks', '[]')) as x(id bigint, result smallint, p_close numeric,
                                                                     closing_price int)
   where p.id = x.id and p.result is null and x.result is not null;
  get diagnostics n_picks = row_count;

  update public.parlays p set result = x.result, settled_at = now()
    from jsonb_to_recordset(coalesce(p_payload->'parlays', '[]')) as x(id bigint, result smallint)
   where p.id = x.id and p.result is null and x.result is not null;
  get diagnostics n_parlays = row_count;

  update public.bets b set result = x.result, payout = x.payout, clv = x.clv, settled_at = now()
    from jsonb_to_recordset(coalesce(p_payload->'bets', '[]')) as x(id bigint, result smallint, payout numeric,
                                                                    clv numeric)
   where b.id = x.id and b.result is null and x.result is not null;
  get diagnostics n_bets = row_count;

  return jsonb_build_object('picks', n_picks, 'parlays', n_parlays, 'bets', n_bets);
end;
$$;

revoke all on function public.ingest_slate(jsonb), public.ingest_sim_pack(date, text, int, text),
                       public.pipeline_settle(jsonb)
  from public, anon, authenticated;
grant execute on function public.ingest_slate(jsonb), public.ingest_sim_pack(date, text, int, text),
                          public.pipeline_settle(jsonb)
  to service_role;
