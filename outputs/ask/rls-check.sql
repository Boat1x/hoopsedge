-- Transactional fixtures only; every insert is rolled back. No real account is used.
begin;
insert into auth.users(id,email) values
 ('00000000-1111-4000-8000-000000000001','ask-rls-a@example.invalid'),
 ('00000000-1111-4000-8000-000000000002','ask-rls-b@example.invalid');
insert into public.groups(id,name,owner_id) values
 ('00000000-2222-4000-8000-000000000001','Ask RLS fixture A','00000000-1111-4000-8000-000000000001'),
 ('00000000-2222-4000-8000-000000000002','Ask RLS fixture B','00000000-1111-4000-8000-000000000002');
insert into public.group_members(group_id,user_id,role) values
 ('00000000-2222-4000-8000-000000000001','00000000-1111-4000-8000-000000000001','owner'),
 ('00000000-2222-4000-8000-000000000002','00000000-1111-4000-8000-000000000002','owner');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-1111-4000-8000-000000000001',true);
insert into public.ask_conversations(id,user_id,group_id,title) values
 ('00000000-3333-4000-8000-000000000001','00000000-1111-4000-8000-000000000001','00000000-2222-4000-8000-000000000001','Private fixture');
do $$ begin
 if (select count(*) from public.ask_conversations where id='00000000-3333-4000-8000-000000000001') <> 1 then raise exception 'Owner cannot read history'; end if;
 begin
  insert into public.ask_conversations(id,user_id,group_id,title) values ('00000000-3333-4000-8000-000000000002','00000000-1111-4000-8000-000000000001','00000000-2222-4000-8000-000000000002','Wrong group');
  raise exception 'Cross-group insert was permitted';
 exception when insufficient_privilege then null; end;
 if public.claim_ask_request('00000000-4444-4000-8000-000000000001',repeat('a',64))->>'kind' <> 'new' then raise exception 'Request not claimed'; end if;
 if public.claim_ask_request('00000000-4444-4000-8000-000000000001',repeat('a',64))->>'kind' <> 'pending' then raise exception 'Duplicate request not blocked'; end if;
end $$;
update public.ask_requests set result='{"ok":true}' where request_id='00000000-4444-4000-8000-000000000001';
do $$ declare i integer; begin
 if public.claim_ask_request('00000000-4444-4000-8000-000000000001',repeat('a',64))->>'kind' <> 'cached' then raise exception 'Receipt not cached'; end if;
 for i in 2..8 loop perform public.claim_ask_request(('00000000-4444-4000-8000-'||lpad(i::text,12,'0'))::uuid,repeat('a',64)); end loop;
 begin
  perform public.claim_ask_request('00000000-4444-4000-8000-000000000009',repeat('a',64));
  raise exception 'Admission cap not enforced';
 exception when raise_exception then if sqlerrm not like 'Too many chat requests%' then raise; end if; end;
 begin delete from public.ask_requests; raise exception 'User could erase rate receipts'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-1111-4000-8000-000000000002',true);
do $$ begin
 if exists(select 1 from public.ask_conversations where id='00000000-3333-4000-8000-000000000001') then raise exception 'Cross-user history leaked'; end if;
 if exists(select 1 from public.ask_requests where request_id='00000000-4444-4000-8000-000000000001') then raise exception 'Cross-user receipt leaked'; end if;
end $$;
reset role;
delete from public.group_members where user_id='00000000-1111-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-1111-4000-8000-000000000001',true);
do $$ begin
 if exists(select 1 from public.ask_conversations where id='00000000-3333-4000-8000-000000000001') then raise exception 'Former group member retained history access'; end if;
end $$;
rollback;
select 'PASS: owner access, cross-user/group isolation, revoked membership, atomic admission, idempotent receipts, and receipt deletion denied; all fixtures rolled back' as result;
