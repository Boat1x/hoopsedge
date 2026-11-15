-- Personal selections are private account notes, not placed or settled wagers.
create function private.valid_personal_parlay_legs(payload jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare leg jsonb; game_ids text[] := '{}'; start_time timestamptz;
begin
  if payload is null or jsonb_typeof(payload) <> 'array' then return false; end if;
  if jsonb_array_length(payload) < 2 or jsonb_array_length(payload) > 8
    or octet_length(payload::text) > 12000 then return false; end if;
  for leg in select value from jsonb_array_elements(payload) loop
    if jsonb_typeof(leg) <> 'object'
      or not (leg ?& array['gameId','side','label','matchup','startTime'])
      or (leg - array['gameId','side','label','matchup','startTime']) <> '{}'::jsonb
      or jsonb_typeof(leg->'gameId') <> 'string' or (leg->>'gameId') !~ '^[A-Za-z0-9:_-]{1,100}$'
      or (leg->>'gameId') = any(game_ids)
      or jsonb_typeof(leg->'side') <> 'string' or (leg->>'side') not in ('home','away')
      or jsonb_typeof(leg->'label') <> 'string' or length(trim(leg->>'label')) not between 1 and 200
      or jsonb_typeof(leg->'matchup') <> 'string' or length(trim(leg->>'matchup')) not between 1 and 300
      or jsonb_typeof(leg->'startTime') <> 'string'
      or (leg->>'startTime') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$' then return false;
    end if;
    begin start_time := (leg->>'startTime')::timestamptz;
    exception when others then return false; end;
    if not isfinite(start_time) then return false; end if;
    game_ids := array_append(game_ids, leg->>'gameId');
  end loop;
  return true;
end;
$$;
revoke all on function private.valid_personal_parlay_legs(jsonb) from public, anon;
grant execute on function private.valid_personal_parlay_legs(jsonb) to authenticated;

create table public.personal_parlays (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  sport text not null check (sport in ('NBA','NHL','NFL')),
  legs jsonb not null check (private.valid_personal_parlay_legs(legs)),
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index personal_parlays_owner_sport_created on public.personal_parlays(user_id, sport, created_at desc);

create function private.stamp_personal_parlay()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.created_at := now();
  return new;
end;
$$;
revoke all on function private.stamp_personal_parlay() from public, anon, authenticated;
create trigger personal_parlays_server_timestamp before insert on public.personal_parlays
  for each row execute function private.stamp_personal_parlay();

alter table public.personal_parlays enable row level security;
create policy personal_parlays_owner_read on public.personal_parlays for select to authenticated
  using (user_id = (select auth.uid()) and private.is_member());
create policy personal_parlays_owner_insert on public.personal_parlays for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_member());
create policy personal_parlays_owner_delete on public.personal_parlays for delete to authenticated
  using (user_id = (select auth.uid()) and private.is_member());
revoke all on public.personal_parlays from public, anon, authenticated;
grant select, insert, delete on public.personal_parlays to authenticated;
