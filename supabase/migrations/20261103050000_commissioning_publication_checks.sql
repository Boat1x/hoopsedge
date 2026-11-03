-- Commissioning: extend the existing publication lock to ordinary slate timing.
-- No history changes, new tables, schedules or paid-provider calls.
create or replace function public.publish_recorded_analysis(p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  d date := (p_payload->'slate'->>'slate_date')::date;
  m jsonb := p_payload->'slate'->'meta'; old_meta jsonb; guard jsonb;
  receipt jsonb := m->'forward_receipt'; check_row record; quote_row record;
  stored_hash text; previous_run bigint; result jsonb; pack_row record;
begin
  if d is null then raise exception 'Slate date required'; end if;
  perform pg_advisory_xact_lock(730113, d - date '2000-01-01');
  select meta into old_meta from public.slates where slate_date=d for update;
  if coalesce(receipt->>'capture_id','') !~ '^[a-f0-9]{64}$'
    or coalesce(receipt->>'manifest_sha256','') !~ '^[a-f0-9]{64}$'
    or coalesce(receipt->>'path','') <> 'forward/v1/captures/'||(receipt->>'capture_id')||'/manifest.json'
    or nullif(receipt->>'stored_at','') is null
    or (receipt->>'stored_at')::timestamptz > clock_timestamp()
    or coalesce(receipt->'source_archive'->>'sha256','') !~ '^[a-f0-9]{64}$'
    or nullif(m->>'prediction_run_id','') is null or nullif(m->>'quote_snapshot_id','') is null then
    raise exception 'Immutable forward decision receipt required; nothing published';
  end if;
  if m->>'recommendation_status' is distinct from 'disabled_unvalidated'
    or jsonb_array_length(coalesce(p_payload->'parlays','[]'::jsonb)) <> 0
    or exists(select 1 from jsonb_array_elements(p_payload->'picks') p
       where p->>'market'='spread' or coalesce((p->>'is_pick')::boolean,false) or coalesce((p->>'stake_frac')::numeric,0)<>0) then
    raise exception 'Research publication must exclude spreads, recommendations and stakes';
  end if;
  if old_meta->>'quote_snapshot_id'=m->>'quote_snapshot_id' then
    select id into previous_run from public.runs where slate_date=d and meta->>'quote_snapshot_id'=m->>'quote_snapshot_id' order by id desc limit 1;
    if old_meta->'forward_receipt' is distinct from receipt then raise exception 'Snapshot identity conflict'; end if;
    return jsonb_build_object('run_id', previous_run, 'idempotent', true);
  end if;
  guard := m->'refresh_guard';
  if guard is not null and guard <> 'null'::jsonb then
    if old_meta->>'prediction_run_id' is distinct from guard->>'prediction_run_id'
      or old_meta->>'quote_snapshot_id' is distinct from guard->>'quote_snapshot_id'
      or m->>'prediction_run_id' is distinct from old_meta->>'prediction_run_id' then
      raise exception 'Current prediction or snapshot changed during refresh; nothing published';
    end if;
    for check_row in select key, value from jsonb_each(m->'model_pack_hashes') loop
      select encode(extensions.digest(pack,'sha256'),'hex') into stored_hash
        from public.sim_packs where slate_date=d and game_id=check_row.key;
      if stored_hash is distinct from (check_row.value#>>'{}') then
        raise exception 'Missing or incompatible deployed simulation pack';
      end if;
    end loop;
    if coalesce(jsonb_typeof(m->'model_pack_hashes'),'null') <> 'object' or m->'model_pack_hashes'='{}'::jsonb then
      raise exception 'Frozen simulation hashes required';
    end if;
    if exists(select 1 from jsonb_array_elements(p_payload->'games') g where not (m->'model_pack_hashes' ? (g->>'game_id'))) then
      raise exception 'Every prediction game requires its simulation hash';
    end if;
    for check_row in select key, value from jsonb_each(m->'material_by_game')
      where not (guard ? 'monitored_games') or key in
        (select jsonb_array_elements_text(coalesce(guard->'monitored_games','[]'::jsonb)||coalesce(guard->'refreshed_games','[]'::jsonb))) loop
      if check_row.value->>'status'='verified_unchanged' and (
        nullif(check_row.value->>'valid_until','') is null or (check_row.value->>'valid_until')::timestamptz <= clock_timestamp()) then
        raise exception 'Material verification expired while recording; nothing published';
      end if;
    end loop;
    -- Latest server time, under the same lock as publication. An invalidation-only
    -- observation can be retained after tip; a new priced offer cannot.
    for quote_row in select p from jsonb_array_elements(guard->'refreshed_quotes') p loop
      if not exists(select 1 from jsonb_array_elements(p_payload->'picks') p where p @> quote_row.p) then
        raise exception 'Refreshed exact quote is missing from publication';
      end if;
      if coalesce(m->'material_by_game'->(quote_row.p->>'game_id')->>'status','')='verified_unchanged' then
        if exists(select 1 from public.games g where g.slate_date=d and g.game_id=quote_row.p->>'game_id'
             and (g.start_utc is null or g.start_utc <= clock_timestamp()+interval '2 minutes'))
          or nullif(quote_row.p->>'quoted_at','') is null
          or (quote_row.p->>'quoted_at')::timestamptz <= clock_timestamp()-interval '20 minutes'
          or (quote_row.p->>'quoted_at')::timestamptz > clock_timestamp() then
          raise exception 'Quote expired or game crossed the pre-tip cutoff; nothing published';
        end if;
      else
        raise exception 'Required input compatibility is unavailable for a refreshed quote';
      end if;
    end loop;
  elsif old_meta is not null and (m->>'prediction_run_id')::timestamptz <= (old_meta->>'prediction_run_id')::timestamptz then
    raise exception 'A price-only publication requires the current-snapshot refresh guard';
  end if;
  if guard is null or guard='null'::jsonb then
    -- Delayed scheduled jobs must not replace recorded pregame analysis with a
    -- newly computed, post-start run. Archive/settlement work happens separately.
    if not exists(select 1 from jsonb_array_elements(m->'decision_inputs'->'games') g
      where g->>'status' in ('STATUS_PRE','STATUS_SCHEDULED')
        and (g->>'start_utc')::timestamptz > clock_timestamp()+interval '2 minutes') then
      raise exception 'No eligible pregame games; retain the previous recorded analysis';
    end if;
    for quote_row in select p from jsonb_array_elements(p_payload->'picks') p loop
      if not exists(select 1 from jsonb_array_elements(m->'decision_inputs'->'games') g
          where g->>'game_id'=quote_row.p->>'game_id'
            and g->>'status' in ('STATUS_PRE','STATUS_SCHEDULED')
            and (g->>'start_utc')::timestamptz > clock_timestamp()+interval '2 minutes')
        or not exists(select 1 from jsonb_array_elements(p_payload->'games') g
          where g->>'game_id'=quote_row.p->>'game_id'
            and (g->>'start_utc')::timestamptz > clock_timestamp()+interval '2 minutes')
        or nullif(quote_row.p->>'quoted_at','') is null
        or (quote_row.p->>'quoted_at')::timestamptz <= clock_timestamp()-interval '20 minutes'
        or (quote_row.p->>'quoted_at')::timestamptz > clock_timestamp() then
        raise exception 'Quote expired or game crossed the pre-tip cutoff; nothing published';
      end if;
      if m->'material_by_game'->(quote_row.p->>'game_id')->>'status'='verified_unchanged'
        and (nullif(m->'material_by_game'->(quote_row.p->>'game_id')->>'valid_until','') is null
          or (m->'material_by_game'->(quote_row.p->>'game_id')->>'valid_until')::timestamptz <= clock_timestamp()) then
        raise exception 'Material verification expired while recording; nothing published';
      end if;
    end loop;
    -- A new slate's games are inserted before its packs (foreign keys), but
    -- neither becomes visible until this one transaction commits.
    if coalesce(jsonb_array_length(p_payload->'simulation_packs'),0) <> jsonb_array_length(p_payload->'games') then
      raise exception 'Every game requires its frozen simulation pack';
    end if;
    if exists(select 1 from jsonb_array_elements(p_payload->'simulation_packs') p group by p->>'game_id' having count(*)<>1)
      or exists(select 1 from jsonb_array_elements(p_payload->'games') g where not exists
        (select 1 from jsonb_array_elements(p_payload->'simulation_packs') p where p->>'game_id'=g->>'game_id')) then
      raise exception 'Simulation packs must match the exact set of prediction games';
    end if;
    for pack_row in select p from jsonb_array_elements(p_payload->'simulation_packs') p loop
      if encode(extensions.digest(decode(pack_row.p->>'pack_b64','base64'),'sha256'),'hex') is distinct from
         (m->'model_pack_hashes'->>(pack_row.p->>'game_id')) then
        raise exception 'Simulation pack differs from recorded artifact';
      end if;
    end loop;
  end if;
  result := public.ingest_slate(p_payload);
  if guard is null or guard='null'::jsonb then
    for pack_row in select p from jsonb_array_elements(p_payload->'simulation_packs') p loop
      perform public.ingest_sim_pack(d,pack_row.p->>'game_id',(pack_row.p->>'n_sims')::int,pack_row.p->>'pack_b64');
    end loop;
  end if;
  return result;
end $$;
revoke all on function public.publish_recorded_analysis(jsonb) from public, anon, authenticated;
grant execute on function public.publish_recorded_analysis(jsonb) to service_role;
