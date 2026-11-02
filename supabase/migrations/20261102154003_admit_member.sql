-- hoopsedge: admit a newly created account through an invite or sign-up code (service role only).
create function public.admit_member(p_user uuid, p_code text)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_code text := lower(btrim(p_code));
  v_group uuid;
  v_name text;
  c private.signup_codes;
begin
  select g.id, g.name into v_group, v_name from public.groups g where g.invite_code = v_code;
  if v_group is null then
    select * into c from private.signup_codes s
     where s.code = v_code and s.uses_left > 0 and (s.expires_at is null or s.expires_at > now())
     for update;
    if c.code is null then
      raise exception 'That code does not match a group or an open invite' using errcode = 'P0002';
    end if;
    update private.signup_codes set uses_left = uses_left - 1 where code = c.code;
    v_group := c.group_id;
    if v_group is not null then
      select g.name into v_name from public.groups g where g.id = v_group;
    end if;
  end if;
  if v_group is not null then
    insert into public.group_members (group_id, user_id, role) values (v_group, p_user, 'member')
    on conflict (group_id, user_id) do nothing;
  end if;
  return jsonb_build_object('group_id', v_group, 'group_name', v_name);
end;
$$;
revoke all on function public.admit_member(uuid, text) from public, anon, authenticated;
grant execute on function public.admit_member(uuid, text) to service_role;
