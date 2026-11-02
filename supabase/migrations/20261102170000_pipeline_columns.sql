-- hoopsedge: settlement/freshness columns, ingest-token and sign-up-code tables.


alter table public.picks
  add column is_current boolean not null default true,
  add column p_close numeric(6, 5) check (p_close between 0 and 1),
  add column settled_at timestamptz;
alter table public.parlays
  add column result smallint check (result in (-1, 0, 1)),
  add column settled_at timestamptz;
alter table public.bets
  add column settled_at timestamptz;

create index picks_unsettled_idx on public.picks (slate_date) where result is null;

comment on column public.player_projections.proj is
  'Per stat: [mean, fair line (the half-point nearest a 50/50 split), P(over fair line)]';

-- SHA-256 hashes of short-lived ingest tokens (the plaintext never reaches the database)
create table private.ingest_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  label      text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table private.ingest_tokens enable row level security;

-- A new account needs a code: a group's invite code (joins that group) or a
-- one-off sign-up code from here (how the first account gets in before any
-- group exists; it may also point at a group).
create table private.signup_codes (
  code       text primary key default encode(extensions.gen_random_bytes(6), 'hex'),
  group_id   uuid references public.groups (id) on delete cascade,
  uses_left  integer not null default 1 check (uses_left >= 0),
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
alter table private.signup_codes enable row level security;

grant usage on schema private to service_role;
grant select on private.ingest_tokens to service_role;
grant select, update on private.signup_codes to service_role;
