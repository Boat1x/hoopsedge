-- Private chat history uses the existing authenticated identity and group membership.
create table public.ask_conversations (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null check (length(title) <= 160),
  messages jsonb not null default '[]'::jsonb check (jsonb_typeof(messages) = 'array' and octet_length(messages::text) <= 1500000),
  revision integer not null default 0,
  updated_at timestamptz not null default now()
);
create index ask_conversations_owner on public.ask_conversations(user_id, updated_at desc);
alter table public.ask_conversations enable row level security;
create policy ask_owner on public.ask_conversations for all to authenticated
  using (user_id = (select auth.uid()) and private.is_group_member(group_id))
  with check (user_id = (select auth.uid()) and private.is_group_member(group_id));
grant select, insert, update, delete on public.ask_conversations to authenticated;

create table public.ask_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  result jsonb check (octet_length(result::text) <= 1500000),
  primary key (user_id, request_id)
);
create index ask_requests_rate on public.ask_requests(user_id,created_at desc);
alter table public.ask_requests enable row level security;
create policy ask_request_owner on public.ask_requests for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.ask_requests from anon, authenticated;
grant select on public.ask_requests to authenticated;
grant update (result) on public.ask_requests to authenticated;

-- Serialize admission per existing authenticated user, including across server instances.
create function public.claim_ask_request(p_request_id uuid, p_fingerprint text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); prior public.ask_requests; recent_count integer;
begin
  if uid is null or not private.is_member() then raise exception 'Sign in and join a group first'; end if;
  if length(p_fingerprint) <> 64 then raise exception 'Invalid request fingerprint'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  select * into prior from public.ask_requests where user_id=uid and request_id=p_request_id;
  if found then
    if prior.fingerprint <> p_fingerprint then raise exception 'Request ID was reused with different input.'; end if;
    if prior.result is not null then return jsonb_build_object('kind','cached','result',prior.result); end if;
    if prior.created_at < now()-interval '2 minutes' then return jsonb_build_object('kind','expired'); end if;
    return jsonb_build_object('kind','pending');
  end if;
  select count(*) into recent_count from public.ask_requests where user_id=uid and created_at >= now()-interval '1 minute';
  if recent_count >= 8 then raise exception 'Too many chat requests. Try again in a minute.'; end if;
  delete from public.ask_requests where user_id=uid and created_at < now()-interval '7 days';
  insert into public.ask_requests(user_id,request_id,fingerprint) values(uid,p_request_id,p_fingerprint);
  return jsonb_build_object('kind','new');
end;
$$;
revoke all on function public.claim_ask_request(uuid,text) from public, anon;
grant execute on function public.claim_ask_request(uuid,text) to authenticated;
