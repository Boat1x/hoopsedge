-- Schedule evidence is independent of forecasts, odds, and immutable decision records.
create table public.schedule_days (
  sport text not null check (sport = 'nba'),
  schedule_date date not null,
  status text not null check (status in ('verified', 'unavailable')),
  coverage text not null check (coverage in ('complete', 'partial')),
  games jsonb not null check (jsonb_typeof(games) = 'array'),
  source text not null,
  source_at timestamptz,
  received_at timestamptz,
  source_hash text not null check (source_hash ~ '^[0-9a-f]{64}$'),
  persisted_at timestamptz not null default now(),
  primary key (sport, schedule_date)
);
alter table public.schedule_days enable row level security;
create policy schedule_group_read on public.schedule_days for select to authenticated
  using (exists (select 1 from public.group_members where user_id = (select auth.uid())));
revoke all on public.schedule_days from anon, authenticated;
grant select on public.schedule_days to authenticated;
grant all on public.schedule_days to service_role;
