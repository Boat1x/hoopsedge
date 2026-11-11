-- Mac publisher replaces repository-wide GitHub credentials with a bounded ingest token.
create table private.publisher_objects (
  path text primary key check (length(path) <= 400 and path !~ '(^|/)\.\.(/|$)'),
  content text not null check (length(content) <= 1600000),
  sha text not null check (sha ~ '^[a-f0-9]{40}$'),
  revision uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.publisher_objects enable row level security;
revoke all on private.publisher_objects from public, anon, authenticated;
grant all on private.publisher_objects to service_role;

create function public.publisher_store(p_action text, p_path text, p_content text default null,
  p_sha text default null, p_revision uuid default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v private.publisher_objects; result jsonb;
begin
  if p_path !~ '^(forward/v1/|raw/|budgets/)' or length(p_path)>400 or p_path ~ '(^|/)\.\.(/|$)' then
    raise exception 'Invalid publisher path';
  end if;
  if p_action = 'list' then
    select coalesce(jsonb_agg(jsonb_build_object('path',path,'sha',sha,'created_at',created_at) order by path),'[]'::jsonb)
      into result from private.publisher_objects where starts_with(path,p_path);
    return result;
  elsif p_action = 'read' then
    select * into v from private.publisher_objects where path=p_path;
    return case when found then to_jsonb(v) else 'null'::jsonb end;
  elsif p_action = 'write' then
    if p_revision is null then
      insert into private.publisher_objects(path,content,sha) values(p_path,p_content,p_sha)
        on conflict do nothing returning * into v;
    else
      -- Only budget accounting is mutable. Captures, claims and source receipts cannot be rewritten.
      if p_path !~ '^budgets/[a-z0-9-]+\.json$' then raise exception 'Immutable publisher record'; end if;
      update private.publisher_objects set content=p_content,sha=p_sha,revision=gen_random_uuid(),updated_at=now()
        where path=p_path and revision=p_revision returning * into v;
    end if;
    if not found then return jsonb_build_object('conflict',true); end if;
    return to_jsonb(v)-'content';
  end if;
  raise exception 'Unknown store operation';
end $$;
revoke all on function public.publisher_store(text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.publisher_store(text,text,text,text,uuid) to service_role;

create table public.quant_reports (
  id text primary key check (id ~ '^[a-f0-9]{64}$'),
  kind text not null check (kind in ('performance','publisher')),
  sport text not null check (sport in ('nba','nhl','ufc')),
  report jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.quant_reports enable row level security;
revoke all on public.quant_reports from public,anon,authenticated;
grant select on public.quant_reports to authenticated;
grant all on public.quant_reports to service_role;
create policy quant_reports_read on public.quant_reports for select to authenticated using (true);
create index quant_reports_recent on public.quant_reports(kind,sport,created_at desc);
