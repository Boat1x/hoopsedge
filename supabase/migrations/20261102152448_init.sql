-- hoopsedge: friends-only picks app.
--
-- Access model
--   * Everyone signs in (Supabase Auth). Nothing is readable anonymously.
--   * Model output (slates, games, projections, picks, parlays, sim packs) is
--     readable by any signed-in user who belongs to at least one group, so a
--     random sign-up sees nothing until someone shares an invite code.
--   * Bets are private to their owner, plus visible to members of the group
--     the bet was logged in. Members can edit only the descriptive columns of
--     their own unsettled bets; grading is done by the pipeline (service role).
--   * Groups are created and joined only through RPCs, never by direct insert.

create schema if not exists private;
grant usage on schema private to authenticated;

-- --------------------------------------------------------------- profiles
create table public.profiles (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (length(btrim(display_name)) between 1 and 40),
  bankroll     numeric(12, 2) not null default 1000 check (bankroll >= 0 and bankroll <= 10000000),
  kelly_mult   numeric(4, 3) not null default 0.25 check (kelly_mult > 0 and kelly_mult <= 1),
  created_at   timestamptz not null default now()
);

create function private.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (new.id,
          left(coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
                        nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
                        'player'), 40))
  on conflict (user_id) do nothing;
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- --------------------------------------------------------------- groups
create table public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 1 and 60),
  invite_code text not null unique default encode(extensions.gen_random_bytes(6), 'hex'),
  owner_id    uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index groups_owner_idx on public.groups (owner_id);

create table public.group_members (
  group_id  uuid not null references public.groups (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  role      text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_idx on public.group_members (user_id);

-- helpers live in a schema PostgREST doesn't expose; security definer so
-- policies can consult memberships without recursing through RLS
create function private.is_group_member(gid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.group_members m
                 where m.group_id = gid and m.user_id = (select auth.uid()));
$$;

create function private.is_member()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.group_members m where m.user_id = (select auth.uid()));
$$;

create function private.shares_group_with(uid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1
                 from public.group_members a
                 join public.group_members b on b.group_id = a.group_id
                 where a.user_id = (select auth.uid()) and b.user_id = uid);
$$;

create function private.owns_group(gid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.groups g where g.id = gid and g.owner_id = (select auth.uid()));
$$;

revoke all on function private.is_group_member(uuid), private.is_member(),
                       private.shares_group_with(uuid), private.owns_group(uuid) from public;
grant execute on function private.is_group_member(uuid), private.is_member(),
                          private.shares_group_with(uuid), private.owns_group(uuid) to authenticated;

-- RPCs the app calls
create function public.create_group(p_name text)
returns public.groups
language plpgsql security definer set search_path = ''
as $$
declare
  g public.groups;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  insert into public.groups (name, owner_id) values (btrim(p_name), (select auth.uid())) returning * into g;
  insert into public.group_members (group_id, user_id, role) values (g.id, (select auth.uid()), 'owner');
  return g;
end;
$$;

create function public.join_group(p_code text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  gid uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  select id into gid from public.groups where invite_code = lower(btrim(p_code));
  if gid is null then
    raise exception 'That invite code does not match a group' using errcode = 'P0002';
  end if;
  insert into public.group_members (group_id, user_id) values (gid, (select auth.uid()))
  on conflict do nothing;
  return gid;
end;
$$;

revoke all on function public.create_group(text), public.join_group(text) from public, anon;
grant execute on function public.create_group(text), public.join_group(text) to authenticated;

-- --------------------------------------------------------------- model output (pipeline-owned)
create table public.slates (
  slate_date     date primary key,
  run_at         timestamptz not null default now(),
  model_version  text not null,
  data_through   date,
  n_sims         integer not null check (n_sims > 0),
  min_edge       numeric(5, 4) not null,
  blend_weights  jsonb not null default '{}'::jsonb,
  injury_notes   jsonb not null default '[]'::jsonb check (jsonb_typeof(injury_notes) = 'array'),
  meta           jsonb not null default '{}'::jsonb
);

create table public.games (
  slate_date        date not null references public.slates (slate_date) on delete cascade,
  game_id           text not null,
  start_utc         timestamptz,
  home_abbr         text not null,
  away_abbr         text not null,
  home_name         text,
  away_name         text,
  proj_home         numeric(5, 1),
  proj_away         numeric(5, 1),
  fair_home_spread  numeric(4, 1),
  proj_total        numeric(5, 1),
  p_home_win        numeric(5, 4) check (p_home_win between 0 and 1),
  p_ot              numeric(5, 4) check (p_ot between 0 and 1),
  book              text,
  book_home_spread  numeric(4, 1),
  book_total        numeric(5, 1),
  book_home_ml      integer,
  book_away_ml      integer,
  primary key (slate_date, game_id)
);

create table public.player_projections (
  slate_date  date not null,
  game_id     text not null,
  athlete_id  text not null,
  player      text not null,
  team        text not null,
  minutes     numeric(4, 1),
  status_note text,
  proj        jsonb not null check (jsonb_typeof(proj) = 'object'),
  primary key (slate_date, game_id, athlete_id),
  foreign key (slate_date, game_id) references public.games (slate_date, game_id) on delete cascade
);

create table public.picks (
  id            bigint generated always as identity primary key,
  slate_date    date not null,
  game_id       text not null,
  market        text not null check (market in ('spread', 'moneyline', 'total', 'team_total', 'player')),
  selection     text not null,
  line          numeric(6, 1),
  stat          text,
  athlete_id    text,
  player        text,
  book          text,
  price         integer not null check (price <= -100 or price >= 100),
  p_model       numeric(6, 5) not null check (p_model between 0 and 1),
  p_market      numeric(6, 5) check (p_market between 0 and 1),
  p_fair        numeric(6, 5) not null check (p_fair between 0 and 1),
  ev            numeric(8, 5) not null,
  fair_price    integer,
  stake_frac    numeric(6, 5) not null default 0 check (stake_frac between 0 and 0.05),
  is_pick       boolean not null default false,
  label         text not null,
  result        smallint check (result in (-1, 0, 1)),
  closing_price integer,
  foreign key (slate_date, game_id) references public.games (slate_date, game_id) on delete cascade,
  constraint picks_leg_key unique nulls not distinct (slate_date, game_id, market, selection, line, stat, athlete_id, book)
);
create index picks_slate_pick_idx on public.picks (slate_date, is_pick);
create index picks_game_idx on public.picks (slate_date, game_id);

create table public.parlays (
  id                bigint generated always as identity primary key,
  slate_date        date not null references public.slates (slate_date) on delete cascade,
  same_game         boolean not null,
  game_id           text,
  legs              jsonb not null check (jsonb_typeof(legs) = 'array' and jsonb_array_length(legs) between 2 and 6),
  p_hit             numeric(6, 5) not null check (p_hit between 0 and 1),
  correlation_lift  numeric(6, 3) not null,
  fair_american     integer not null,
  offered_american  integer,
  ev                numeric(8, 5),
  stake_frac        numeric(6, 5) not null default 0
);
create index parlays_slate_idx on public.parlays (slate_date);

-- joint simulation draws per game, gzip-compressed, for in-browser SGP pricing
create table public.sim_packs (
  slate_date date not null,
  game_id    text not null,
  n_sims     integer not null check (n_sims > 0),
  bytes      integer not null check (bytes > 0),
  pack       bytea not null,
  primary key (slate_date, game_id),
  foreign key (slate_date, game_id) references public.games (slate_date, game_id) on delete cascade
);

create function public.get_sim_pack(p_date date, p_game text)
returns text
language sql stable security invoker set search_path = ''
as $$
  select encode(s.pack, 'base64') from public.sim_packs s where s.slate_date = p_date and s.game_id = p_game;
$$;
revoke all on function public.get_sim_pack(date, text) from public, anon;
grant execute on function public.get_sim_pack(date, text) to authenticated;

-- --------------------------------------------------------------- bets
create table public.bets (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  group_id    uuid references public.groups (id) on delete set null,
  slate_date  date not null,
  kind        text not null check (kind in ('straight', 'parlay', 'sgp')),
  description text not null check (length(btrim(description)) between 1 and 300),
  legs        jsonb not null default '[]'::jsonb check (jsonb_typeof(legs) = 'array'),
  price       integer not null check (price <= -100 or price >= 100),
  stake       numeric(12, 2) not null check (stake > 0 and stake <= 1000000),
  p_fair      numeric(6, 5) check (p_fair between 0 and 1),
  pick_id     bigint references public.picks (id) on delete set null,
  placed_at   timestamptz not null default now(),
  result      smallint check (result in (-1, 0, 1)),
  payout      numeric(12, 2) check (payout >= 0),
  clv         numeric(6, 4)
);
create index bets_user_idx on public.bets (user_id, placed_at desc);
create index bets_group_idx on public.bets (group_id, placed_at desc) where group_id is not null;
create index bets_pick_idx on public.bets (pick_id) where pick_id is not null;
create index bets_unsettled_idx on public.bets (slate_date) where result is null;

create function public.group_leaderboard(p_group uuid)
returns table (user_id uuid, display_name text, bets bigint, settled bigint, staked numeric,
               profit numeric, roi numeric, avg_clv numeric)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_group_member(p_group) then
    raise exception 'not a member of this group' using errcode = '42501';
  end if;
  return query
    select m.user_id, p.display_name,
           count(b.id),
           count(b.result),
           coalesce(sum(b.stake) filter (where b.result is not null), 0),
           coalesce(sum(b.payout - b.stake) filter (where b.result is not null), 0),
           case when coalesce(sum(b.stake) filter (where b.result is not null), 0) > 0
                then round(sum(b.payout - b.stake) filter (where b.result is not null)
                           / sum(b.stake) filter (where b.result is not null), 4) end,
           round(avg(b.clv), 4)
    from public.group_members m
    join public.profiles p on p.user_id = m.user_id
    left join public.bets b on b.user_id = m.user_id and b.group_id = p_group
    where m.group_id = p_group
    group by m.user_id, p.display_name
    order by 6 desc, 2;
end;
$$;
revoke all on function public.group_leaderboard(uuid) from public, anon;
grant execute on function public.group_leaderboard(uuid) to authenticated;

-- --------------------------------------------------------------- RLS
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.slates enable row level security;
alter table public.games enable row level security;
alter table public.player_projections enable row level security;
alter table public.picks enable row level security;
alter table public.parlays enable row level security;
alter table public.sim_packs enable row level security;
alter table public.bets enable row level security;

-- nothing here is for anonymous visitors
revoke all on public.profiles, public.groups, public.group_members, public.slates, public.games,
              public.player_projections, public.picks, public.parlays, public.sim_packs, public.bets from anon;

create policy profiles_read on public.profiles for select to authenticated
  using (user_id = (select auth.uid()) or private.shares_group_with(user_id));
create policy profiles_update_own on public.profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke insert, update, delete on public.profiles from authenticated;
grant update (display_name, bankroll, kelly_mult) on public.profiles to authenticated;

create policy groups_read on public.groups for select to authenticated
  using (private.is_group_member(id));
create policy groups_rename on public.groups for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy groups_delete on public.groups for delete to authenticated
  using (owner_id = (select auth.uid()));
revoke insert, update on public.groups from authenticated;
grant update (name) on public.groups to authenticated;

create policy members_read on public.group_members for select to authenticated
  using (private.is_group_member(group_id));
create policy members_leave_or_remove on public.group_members for delete to authenticated
  using (user_id = (select auth.uid()) or private.owns_group(group_id));
revoke insert, update on public.group_members from authenticated;

create policy slates_read on public.slates for select to authenticated using (private.is_member());
create policy games_read on public.games for select to authenticated using (private.is_member());
create policy projections_read on public.player_projections for select to authenticated using (private.is_member());
create policy picks_read on public.picks for select to authenticated using (private.is_member());
create policy parlays_read on public.parlays for select to authenticated using (private.is_member());
create policy sim_packs_read on public.sim_packs for select to authenticated using (private.is_member());
revoke insert, update, delete on public.slates, public.games, public.player_projections, public.picks,
                                 public.parlays, public.sim_packs from authenticated;

create policy bets_read on public.bets for select to authenticated
  using (user_id = (select auth.uid()) or (group_id is not null and private.is_group_member(group_id)));
create policy bets_insert_own on public.bets for insert to authenticated
  with check (user_id = (select auth.uid()) and result is null and payout is null and clv is null
              and (group_id is null or private.is_group_member(group_id)));
create policy bets_update_own on public.bets for update to authenticated
  using (user_id = (select auth.uid()) and result is null)
  with check (user_id = (select auth.uid()) and (group_id is null or private.is_group_member(group_id)));
create policy bets_delete_own on public.bets for delete to authenticated
  using (user_id = (select auth.uid()) and result is null);
revoke update on public.bets from authenticated;
grant update (description, price, stake, group_id) on public.bets to authenticated;
