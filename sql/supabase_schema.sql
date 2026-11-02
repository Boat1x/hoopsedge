-- hoopsedge: Postgres / Supabase schema for the multi-user app (phase 2).
-- The Python pipeline writes slates/picks/parlays with the service role;
-- members read them and record their own bets. Mirrors live/tracker.py.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- groups
create table public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(name) between 1 and 80),
  owner_id    uuid not null references auth.users (id) on delete restrict,
  created_at  timestamptz not null default now()
);

create table public.group_members (
  group_id    uuid not null references public.groups (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        text not null default 'member' check (role in ('owner', 'admin', 'member')),
  joined_at   timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_idx on public.group_members (user_id);

-- security definer helper so policies don't recurse through group_members RLS
create or replace function public.is_group_member(gid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.group_members m
                 where m.group_id = gid and m.user_id = (select auth.uid()));
$$;
revoke all on function public.is_group_member(uuid) from public;
grant execute on function public.is_group_member(uuid) to authenticated;

-- ---------------------------------------------------------------- model output (pipeline-owned)
create table public.slates (
  id             uuid primary key default gen_random_uuid(),
  slate_date     date not null,
  model_version  text not null,
  created_at     timestamptz not null default now(),
  meta           jsonb not null default '{}'::jsonb,
  unique (slate_date, model_version)
);

create table public.picks (
  id             bigint generated always as identity primary key,
  slate_id       uuid not null references public.slates (id) on delete cascade,
  game_id        text not null,
  market         text not null check (market in ('spread', 'moneyline', 'total', 'team_total', 'player')),
  selection      text not null,
  line           numeric(6, 1),
  stat           text,
  athlete_id     text,
  player         text,
  book           text,
  price          integer not null check (price <= -100 or price >= 100),
  p_model        numeric(6, 5) not null check (p_model between 0 and 1),
  p_market       numeric(6, 5) check (p_market between 0 and 1),
  p_fair         numeric(6, 5) not null check (p_fair between 0 and 1),
  ev             numeric(7, 5) not null,
  stake_frac     numeric(6, 5) not null default 0 check (stake_frac between 0 and 0.05),
  closing_price  integer,
  result         smallint check (result in (-1, 0, 1)),
  unique (slate_id, game_id, market, selection, line, stat, athlete_id, book)
);
create index picks_slate_idx on public.picks (slate_id);
create index picks_unsettled_idx on public.picks (game_id) where result is null;

create table public.parlays (
  id                bigint generated always as identity primary key,
  slate_id          uuid not null references public.slates (id) on delete cascade,
  same_game         boolean not null,
  legs              jsonb not null check (jsonb_typeof(legs) = 'array' and jsonb_array_length(legs) between 2 and 6),
  p_hit             numeric(6, 5) not null check (p_hit between 0 and 1),
  correlation_lift  numeric(6, 3) not null,
  fair_american     integer not null,
  offered_american  integer,          -- null for SGPs (books don't publish SGP prices)
  ev                numeric(7, 5),
  stake_frac        numeric(6, 5) not null default 0
);
create index parlays_slate_idx on public.parlays (slate_id);

-- ---------------------------------------------------------------- user bets
create table public.bets (
  id           bigint generated always as identity primary key,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  group_id     uuid references public.groups (id) on delete set null,
  pick_id      bigint references public.picks (id) on delete set null,
  parlay_id    bigint references public.parlays (id) on delete set null,
  kind         text not null check (kind in ('straight', 'parlay', 'sgp')),
  description  text not null check (length(description) <= 500),
  price        integer not null check (price <= -100 or price >= 100),
  stake        numeric(12, 2) not null check (stake > 0),
  placed_at    timestamptz not null default now(),
  result       smallint check (result in (-1, 0, 1)),
  payout       numeric(12, 2),
  check (num_nonnulls(pick_id, parlay_id) <= 1)
);
create index bets_user_idx on public.bets (user_id, placed_at desc);
create index bets_group_idx on public.bets (group_id, placed_at desc) where group_id is not null;

-- ---------------------------------------------------------------- RLS
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.slates enable row level security;
alter table public.picks enable row level security;
alter table public.parlays enable row level security;
alter table public.bets enable row level security;

create policy groups_read on public.groups for select to authenticated
  using (public.is_group_member(id));
create policy groups_create on public.groups for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy members_read on public.group_members for select to authenticated
  using (public.is_group_member(group_id));
-- membership changes go through a server-side invite flow (service role)

-- model output: any signed-in user can read; only the service role writes
create policy slates_read on public.slates for select to authenticated using (true);
create policy picks_read on public.picks for select to authenticated using (true);
create policy parlays_read on public.parlays for select to authenticated using (true);

-- bets: see your own + your groups'; write only your own, into groups you belong to
create policy bets_read on public.bets for select to authenticated
  using (user_id = (select auth.uid()) or (group_id is not null and public.is_group_member(group_id)));
create policy bets_insert on public.bets for insert to authenticated
  with check (user_id = (select auth.uid()) and result is null and payout is null
              and (group_id is null or public.is_group_member(group_id)));
create policy bets_update_own on public.bets for update to authenticated
  using (user_id = (select auth.uid()) and result is null)
  with check (user_id = (select auth.uid()) and (group_id is null or public.is_group_member(group_id)));
create policy bets_delete_own on public.bets for delete to authenticated
  using (user_id = (select auth.uid()) and result is null);

-- grading (result, payout) is done by the service role after games finish:
-- members can only edit the descriptive columns of their own open bets.
revoke update on public.bets from authenticated;
grant update (description, price, stake, group_id) on public.bets to authenticated;
