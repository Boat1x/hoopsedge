import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("enforces account-only parlay access, group membership, immutable saves and server timestamps in PostgreSQL", async () => {
  const db = new PGlite();
  const a = "00000000-0000-4000-8000-000000000001", b = "00000000-0000-4000-8000-000000000002", outsider = "00000000-0000-4000-8000-000000000003";
  const id = "00000000-0000-4000-8000-000000000011";
  const legs = [{ gameId: "game-1", side: "home", label: "Team A", matchup: "B at A", startTime: "2026-11-16T00:30:00Z" },
    { gameId: "game-2", side: "away", label: "Team C", matchup: "C at D", startTime: "2026-11-16T01:00:00Z" }];
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create schema private;
      create table auth.users(id uuid primary key); create table public.group_members(user_id uuid);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function private.is_member() returns boolean language sql stable security definer set search_path = '' as $$
        select exists(select 1 from public.group_members where user_id = (select auth.uid())) $$;
      grant usage on schema auth, private to authenticated; grant execute on function private.is_member() to authenticated;`);
    for (const user of [a, b, outsider]) await db.query("insert into auth.users values($1)", [user]);
    for (const user of [a, b]) await db.query("insert into public.group_members values($1)", [user]);
    await db.exec(readFileSync("../supabase/migrations/20261115161753_personal_parlays.sql", "utf8"));
    await db.exec("set role authenticated");
    const as = async (user: string) => { await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]); };
    await as(a);
    const insert = (owner: string, content = legs) => db.query<{ created_at: string }>("insert into public.personal_parlays(user_id,id,sport,legs,created_at) values($1,$2,'NHL',$3,'1999-01-01') returning created_at", [owner, id, JSON.stringify(content)]);
    const saved = await insert(a);
    expect(String(saved.rows[0].created_at)).not.toContain("1999");
    expect((await db.query("select * from public.personal_parlays")).rows).toHaveLength(1);
    await as(b);
    expect((await db.query("select * from public.personal_parlays")).rows).toHaveLength(0);
    expect((await db.query("delete from public.personal_parlays where id=$1 returning id", [id])).rows).toHaveLength(0);
    await expect(insert(a)).rejects.toThrow(/row-level security/);
    await insert(b); // IDs are private to each owner, avoiding cross-account collision leaks.
    expect((await db.query("select user_id from public.personal_parlays")).rows).toEqual([{ user_id: b }]);
    await expect(db.query("update public.personal_parlays set user_id=$1", [a])).rejects.toThrow(/permission denied/);
    await as(outsider);
    expect((await db.query("select * from public.personal_parlays")).rows).toEqual([]);
    await expect(insert(outsider)).rejects.toThrow(/row-level security/);
    await as(a);
    await expect(db.query("insert into public.personal_parlays(user_id,id,sport,legs) values($1,$2,'NBA',$3)", [a, "00000000-0000-4000-8000-000000000012", JSON.stringify([legs[0], legs[0]])])).rejects.toThrow(/check constraint/);
    expect((await db.query("delete from public.personal_parlays where id=$1 returning id", [id])).rows).toHaveLength(1);
    await db.exec("set role anon");
    await expect(db.query("select * from public.personal_parlays")).rejects.toThrow(/permission denied/);
  } finally { await db.close(); }
}, 20_000);
