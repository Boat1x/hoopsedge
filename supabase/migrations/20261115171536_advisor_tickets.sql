-- Private saved research copies. Never a live quote, wager or performance record.
create function private.valid_advisor_snapshot(payload jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare leg jsonb; key text; seen text[] := '{}'; event_key text; product numeric := 1; price numeric;
  oldest timestamptz := 'infinity'; expiry timestamptz := 'infinity'; saved_at timestamptz; quoted_at timestamptz; starts_at timestamptz;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' or octet_length(payload::text) > 64000
    or payload->>'pricingBasis' <> 'same-book-single-price-product'
    or not (payload ?& array['id','createdAt','ticketId','bookKey','book','calculatedAmerican','calculatedDecimal','oldestQuotedAt','expiresAt','targetAmerican','pricingBasis','legs'])
    or (payload - array['id','createdAt','ticketId','bookKey','book','calculatedAmerican','calculatedDecimal','oldestQuotedAt','expiresAt','targetAmerican','pricingBasis','legs']) <> '{}'::jsonb
    or jsonb_typeof(payload->'legs') <> 'array' or jsonb_array_length(payload->'legs') not between 2 and 8
    or length(payload->>'ticketId') not between 1 and 4096 or (payload->>'bookKey') !~ '^[a-z0-9_-]{1,80}$'
    or length(trim(payload->>'book')) not between 1 and 160
    or jsonb_typeof(payload->'calculatedDecimal') <> 'number' or jsonb_typeof(payload->'calculatedAmerican') <> 'number'
    or (payload->>'calculatedDecimal')::numeric <= 1 or (payload->>'calculatedDecimal')::numeric > 1000000
    or abs((payload->>'calculatedAmerican')::numeric) < 100 then return false; end if;
  foreach key in array array['id','createdAt','ticketId','bookKey','book','oldestQuotedAt','expiresAt','pricingBasis'] loop
    if jsonb_typeof(payload->key) is distinct from 'string' or length(trim(payload->>key)) = 0 then return false; end if;
  end loop;
  if (payload->>'id') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    or payload->>'pricingBasis' <> 'same-book-single-price-product'
    or jsonb_typeof(payload->'legs') is distinct from 'array'
    or jsonb_typeof(payload->'calculatedDecimal') is distinct from 'number'
    or jsonb_typeof(payload->'calculatedAmerican') is distinct from 'number' then return false; end if;
  if payload->'targetAmerican' <> 'null'::jsonb and
    (jsonb_typeof(payload->'targetAmerican') is distinct from 'number' or (payload->>'targetAmerican')::numeric not between 100 and 100000) then return false; end if;
  saved_at := (payload->>'createdAt')::timestamptz;
  if not isfinite(saved_at) or not isfinite((payload->>'oldestQuotedAt')::timestamptz) or not isfinite((payload->>'expiresAt')::timestamptz) then return false; end if;
  for leg in select value from jsonb_array_elements(payload->'legs') loop
    if jsonb_typeof(leg) <> 'object' or not (leg ?& array['eventId','selectionId','quoteId','sport','event','label','market','line','startsAt','american','quotedAt','sourceId'])
      or (leg - array['eventId','selectionId','quoteId','sport','event','label','market','line','startsAt','american','quotedAt','sourceId','model']) <> '{}'::jsonb
      or leg->>'sport' not in ('NBA','NHL','NFL','UFC')
      or length(leg->>'eventId') not between 1 and 2048 or length(leg->>'selectionId') not between 1 and 2048
      or length(leg->>'quoteId') not between 1 and 2048 or length(leg->>'sourceId') not between 1 and 2048
      or length(trim(leg->>'event')) not between 1 and 300 or length(trim(leg->>'label')) not between 1 and 300
      or leg->>'market' not in ('moneyline','spread','total','team_total','player')
      or jsonb_typeof(leg->'american') <> 'number' then return false; end if;
    foreach key in array array['eventId','selectionId','quoteId','sport','event','label','market','startsAt','quotedAt','sourceId'] loop
      if jsonb_typeof(leg->key) is distinct from 'string' or length(trim(leg->>key)) = 0 then return false; end if;
    end loop;
    if jsonb_typeof(leg->'american') is distinct from 'number'
      or leg->'line' <> 'null'::jsonb and (jsonb_typeof(leg->'line') is distinct from 'number' or abs((leg->>'line')::numeric) > 1000000) then return false; end if;
    event_key := (leg->>'sport') || ':' || (leg->>'eventId');
    if event_key = any(seen) then return false; end if;
    seen := array_append(seen, event_key);
    price := (leg->>'american')::numeric;
    if abs(price) not between 100 and 1000000 or trunc(price) <> price then return false; end if;
    product := product * case when price > 0 then 1 + price/100 else 1 - 100/price end;
    starts_at := (leg->>'startsAt')::timestamptz; quoted_at := (leg->>'quotedAt')::timestamptz;
    if not isfinite(starts_at) or not isfinite(quoted_at) or quoted_at > saved_at then return false; end if;
    oldest := least(oldest, quoted_at); expiry := least(expiry, quoted_at + interval '20 minutes', starts_at - interval '2 minutes');
  end loop;
  if abs(product - (payload->>'calculatedDecimal')::numeric) > 0.00000001 * product then return false; end if;
  if abs((case when product >= 2 then round((product-1)*100) else round(-100/(product-1)) end) - (payload->>'calculatedAmerican')::numeric) > 1 then return false; end if;
  if (payload->>'oldestQuotedAt')::timestamptz <> oldest or (payload->>'expiresAt')::timestamptz <> expiry or saved_at >= expiry then return false; end if;
  return true;
exception when others then return false;
end;
$$;
revoke all on function private.valid_advisor_snapshot(jsonb) from public, anon;
grant execute on function private.valid_advisor_snapshot(jsonb) to authenticated;

create table public.advisor_tickets (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  ticket_key text not null check (length(ticket_key) between 1 and 4096),
  snapshot jsonb not null check (private.valid_advisor_snapshot(snapshot)),
  created_at timestamptz not null default now(),
  primary key (user_id, id),
  unique (user_id, ticket_key),
  check (snapshot->>'id' = id::text),
  check (snapshot->>'ticketId' = ticket_key)
);
create index advisor_tickets_owner_created on public.advisor_tickets(user_id, created_at desc);

create function private.stamp_advisor_ticket()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.created_at := clock_timestamp();
  if (new.snapshot->>'expiresAt')::timestamptz <= new.created_at then
    raise check_violation using message = 'Advisor ticket expired before save';
  end if;
  return new;
end;
$$;
revoke all on function private.stamp_advisor_ticket() from public, anon, authenticated;
create trigger advisor_tickets_server_timestamp before insert on public.advisor_tickets
  for each row execute function private.stamp_advisor_ticket();

alter table public.advisor_tickets enable row level security;
create policy advisor_tickets_owner_read on public.advisor_tickets for select to authenticated
  using (user_id = (select auth.uid()) and private.is_member());
create policy advisor_tickets_owner_insert on public.advisor_tickets for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_member());
create policy advisor_tickets_owner_delete on public.advisor_tickets for delete to authenticated
  using (user_id = (select auth.uid()) and private.is_member());
revoke all on public.advisor_tickets from public, anon, authenticated;
grant select, insert, delete on public.advisor_tickets to authenticated;
