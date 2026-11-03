-- Run inside BEGIN/ROLLBACK after the migration. No fixture rows survive.
create or replace function pg_temp.expect_analysis_rejected(p jsonb, expected text)
returns void language plpgsql as $$
begin
  begin
    perform public.publish_recorded_analysis(p);
  exception when others then
    if position(expected in sqlerrm)>0 then return; end if;
    raise exception 'Unexpected rejection: %', sqlerrm;
  end;
  raise exception 'Unsafe publication accepted; expected %', expected;
end $$;

do $$
declare
  d date := date '2100-01-01';
  at timestamptz := clock_timestamp()-interval '1 second';
  prediction text := (clock_timestamp()-interval '3 minutes')::text;
  p jsonb; base jsonb; refresh jsonb; changed jsonb; result jsonb; n int; q jsonb;
  receipt jsonb := jsonb_build_object('capture_id',repeat('a',64),'manifest_sha256',repeat('b',64),
    'path','forward/v1/captures/'||repeat('a',64)||'/manifest.json','stored_at',clock_timestamp()-interval '1 second',
    'source_archive',jsonb_build_object('sha256',repeat('c',64),'url','https://example.test/fixture.tar.gz'));
begin
  if exists(select 1 from public.slates where slate_date=d) then raise exception 'Reserved test date is occupied'; end if;
  p := jsonb_build_object('slate',jsonb_build_object('slate_date',d,'model_version','fixture','n_sims',1,'min_edge',0,
    'meta',jsonb_build_object('prediction_run_id',prediction,'quote_snapshot_id','fixture-first','prices_at',at,
      'forward_receipt',receipt,'recommendation_status','disabled_unvalidated',
      'decision_inputs',jsonb_build_object('games',jsonb_build_array(jsonb_build_object('game_id','fixture-game','status','STATUS_SCHEDULED','start_utc',clock_timestamp()+interval '1 hour'))),
      'material_by_game',jsonb_build_object('fixture-game',jsonb_build_object('status','verified_unchanged','valid_until',clock_timestamp()+interval '5 minutes')),
      'model_pack_hashes',jsonb_build_object('fixture-game',encode(extensions.digest(decode('AA==','base64'),'sha256'),'hex')))),
    'games',jsonb_build_array(jsonb_build_object('game_id','fixture-game','start_utc',clock_timestamp()+interval '1 hour','home_abbr','H','away_abbr','A')),
    'projections','[]'::jsonb,'picks','[]'::jsonb,'parlays','[]'::jsonb,
    'simulation_packs',jsonb_build_array(jsonb_build_object('game_id','fixture-game','n_sims',1,'pack_b64','AA==')),
    'ledger',jsonb_build_object('seed',7,'prices_at',at,'n_candidates',0,'published_by','rollback-only fixture',
      'candidates_path','fixtures/never-published.csv.gz','candidates_sha256',repeat('d',64)));
  perform pg_temp.expect_analysis_rejected(p #- '{slate,meta,forward_receipt}','receipt required');
  perform pg_temp.expect_analysis_rejected(p-'simulation_packs','Every game requires');
  perform pg_temp.expect_analysis_rejected(jsonb_set(p,'{slate,meta,model_pack_hashes,fixture-game}','"bad"'),'differs from recorded artifact');
  perform pg_temp.expect_analysis_rejected(jsonb_set(p,'{slate,meta,decision_inputs,games,0,status}','"STATUS_IN_PROGRESS"'),'No eligible pregame games');
  q:=jsonb_build_object('game_id','fixture-game','market','moneyline','selection','home','line',null,'stat',null,'athlete_id',null,'price',-110,'quoted_at',at,
    'book','Fixture','p_model',0.5,'p_market',0.5,'p_fair',0.5,'ev',0,'is_pick',false,'stake_frac',0,'label','Fixture home');
  changed:=jsonb_set(p,'{picks}',jsonb_build_array(q));
  perform pg_temp.expect_analysis_rejected(jsonb_set(changed,'{slate,meta,material_by_game,fixture-game,valid_until}',to_jsonb(clock_timestamp())),'verification expired');
  perform pg_temp.expect_analysis_rejected(jsonb_set(changed,'{picks,0,quoted_at}',to_jsonb(clock_timestamp()-interval '20 minutes')),'Quote expired');
  perform pg_temp.expect_analysis_rejected(jsonb_set(changed,'{games,0,start_utc}',to_jsonb(clock_timestamp()+interval '119 seconds')),'pre-tip cutoff');
  perform pg_temp.expect_analysis_rejected(jsonb_set(changed,'{picks,0,quoted_at}',to_jsonb(clock_timestamp()+interval '1 second')),'Quote expired');
  result:=public.publish_recorded_analysis(p);
  if (select count(*) from public.sim_packs where slate_date=d)<>1 then raise exception 'Atomic full pack missing'; end if;
  result:=public.publish_recorded_analysis(p);
  if result->>'idempotent'<>'true' or (select count(*) from public.runs where slate_date=d)<>1 then raise exception 'Duplicate decision publication'; end if;
  base:=public.refresh_analysis_base(d,prediction);
  if base->'slate'->'meta'->>'quote_snapshot_id'<>'fixture-first' then raise exception 'Incorrect current snapshot'; end if;
  refresh:=jsonb_set(p-'simulation_packs','{slate,meta,quote_snapshot_id}','"fixture-next"');
  refresh:=jsonb_set(refresh,'{slate,meta,refresh_guard}',jsonb_build_object('prediction_run_id',prediction,'quote_snapshot_id','fixture-first','refreshed_games',jsonb_build_array('fixture-game'),'refreshed_quotes','[]'::jsonb));
  refresh:=jsonb_set(refresh,'{slate,meta,material_by_game}',jsonb_build_object('fixture-game',jsonb_build_object('status','verified_unchanged','valid_until',clock_timestamp()+interval '5 minutes')));
  perform pg_temp.expect_analysis_rejected(jsonb_set(refresh,'{slate,meta,refresh_guard,prediction_run_id}','"wrong"'),'changed during refresh');
  perform pg_temp.expect_analysis_rejected(jsonb_set(refresh,'{slate,meta,refresh_guard,quote_snapshot_id}','"wrong"'),'changed during refresh');
  perform pg_temp.expect_analysis_rejected(jsonb_set(refresh,'{slate,meta,model_pack_hashes,fixture-game}','"wrong"'),'incompatible deployed simulation');
  perform pg_temp.expect_analysis_rejected(jsonb_set(refresh,'{slate,meta,material_by_game,fixture-game,valid_until}',to_jsonb(clock_timestamp()-interval '1 second')),'verification expired');
  q:=jsonb_build_object('game_id','fixture-game','market','moneyline','selection','home','line',null,'stat',null,'athlete_id',null,'price',-110,'quoted_at',at);
  refresh:=jsonb_set(refresh,'{slate,meta,refresh_guard,refreshed_quotes}',jsonb_build_array(q));
  perform pg_temp.expect_analysis_rejected(refresh,'exact quote is missing');
  refresh:=jsonb_set(refresh,'{picks}',jsonb_build_array(q||jsonb_build_object('book','Fixture','p_model',0.5,'p_market',0.5,'p_fair',0.5,'ev',0,'is_pick',false,'stake_frac',0,'label','Fixture home')));
  changed:=jsonb_set(refresh,'{slate,meta,material_by_game,fixture-game,status}','"required_unavailable"');
  perform pg_temp.expect_analysis_rejected(changed,'compatibility is unavailable');
  update public.games set start_utc=clock_timestamp()+interval '119 seconds' where slate_date=d;
  perform pg_temp.expect_analysis_rejected(refresh,'pre-tip cutoff');
  update public.games set start_utc=clock_timestamp()+interval '1 hour' where slate_date=d;
  changed:=jsonb_set(refresh,'{picks,0,quoted_at}',to_jsonb(clock_timestamp()-interval '21 minutes'));
  changed:=jsonb_set(changed,'{slate,meta,refresh_guard,refreshed_quotes,0,quoted_at}',changed#>'{picks,0,quoted_at}');
  perform pg_temp.expect_analysis_rejected(changed,'Quote expired');
  perform public.publish_recorded_analysis(refresh);
  if (select count(*) from public.runs where slate_date=d)<>2 then raise exception 'Expected precisely two decision publications'; end if;
end $$;
select 'recorded analysis rejection, integrity, atomicity and idempotency checks passed; transaction will roll back' as result;
