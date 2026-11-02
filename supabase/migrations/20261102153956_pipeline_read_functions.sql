-- hoopsedge: read-only pipeline functions (service role only).

create function public.check_ingest_token(p_hash text)
returns text
language sql stable security invoker set search_path = ''
as $$
  select t.label from private.ingest_tokens t where t.token_hash = lower(p_hash) and t.expires_at > now();
$$;

create function public.pipeline_pending(p_before date)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'picks', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'slate_date', p.slate_date, 'game_id', p.game_id,
                                          'market', p.market, 'selection', p.selection, 'line', p.line,
                                          'stat', p.stat, 'athlete_id', p.athlete_id, 'price', p.price))
      from public.picks p where p.result is null and p.slate_date < p_before), '[]'::jsonb),
    'parlays', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'slate_date', x.slate_date, 'legs', x.legs))
      from public.parlays x where x.result is null and x.slate_date < p_before), '[]'::jsonb),
    'bets', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'slate_date', b.slate_date, 'kind', b.kind,
                                          'legs', b.legs, 'price', b.price, 'stake', b.stake))
      from public.bets b where b.result is null and b.slate_date < p_before), '[]'::jsonb));
$$;

create function public.invite_lookup(p_code text)
returns table (kind text, group_id uuid, group_name text)
language sql stable security invoker set search_path = ''
as $$
  select 'group', g.id, g.name from public.groups g where g.invite_code = lower(btrim(p_code))
  union all
  select 'signup', c.group_id, g.name
  from private.signup_codes c left join public.groups g on g.id = c.group_id
  where c.code = lower(btrim(p_code)) and c.uses_left > 0 and (c.expires_at is null or c.expires_at > now())
  limit 1;
$$;

revoke all on function public.check_ingest_token(text), public.pipeline_pending(date), public.invite_lookup(text)
  from public, anon, authenticated;
grant execute on function public.check_ingest_token(text), public.pipeline_pending(date), public.invite_lookup(text)
  to service_role;
