import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createAdvisorDemo } from '@/lib/advisor/demo';
import { defaultAdvisorConstraints, searchAdvisor } from '@/lib/advisor/engine';
import { advisorSnapshot } from '@/lib/advisor/saved';
it('enforces strict snapshot shapes, expiration, private ownership and immutable history in Postgres', async () => {
  const db = new PGlite();
  const a = '00000000-0000-4000-8000-000000000001', b = '00000000-0000-4000-8000-000000000002', outsider = '00000000-0000-4000-8000-000000000003';
  const id = '00000000-0000-4000-8000-000000000011', now = Date.now();
  const data = createAdvisorDemo(['NBA'], new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now), now);
  const result = searchAdvisor(data.events, defaultAdvisorConstraints(['NBA']), now);
  const copy = advisorSnapshot(data, result, result.tickets[0], id, now);
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create schema private;
      create table auth.users(id uuid primary key); create table public.group_members(user_id uuid);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function private.is_member() returns boolean language sql stable security definer set search_path = '' as $$
        select exists(select 1 from public.group_members where user_id = (select auth.uid())) $$;
      grant usage on schema auth, private to authenticated; grant execute on function private.is_member() to authenticated;`);
    for (const user of [a, b, outsider]) await db.query('insert into auth.users values($1)', [user]);
    for (const user of [a, b]) await db.query('insert into public.group_members values($1)', [user]);
    await db.exec(readFileSync('../supabase/migrations/20261115171536_advisor_tickets.sql', 'utf8'));
    const valid = async (payload: unknown) => (await db.query<{ valid: boolean }>('select private.valid_advisor_snapshot($1) as valid', [JSON.stringify(payload)])).rows[0].valid;
    expect(await valid(copy)).toBe(true);
    for (const key of Object.keys(copy)) {
      if (key === 'targetAmerican') continue;
      expect(await valid({ ...copy, [key]: null }), `null ${key}`).toBe(false);
      const missing = { ...copy } as Record<string, unknown>; delete missing[key]; expect(await valid(missing), `missing ${key}`).toBe(false);
    }
    for (const key of Object.keys(copy.legs[0])) {
      if (['line', 'model'].includes(key)) continue;
      expect(await valid({ ...copy, legs: [{ ...copy.legs[0], [key]: null }, copy.legs[1]] }), `null leg ${key}`).toBe(false);
    }
    for (const mutation of [
      { createdAt: 'invalid' }, { oldestQuotedAt: 'invalid' }, { expiresAt: 'infinity' }, { id: 'bad' }, { bookKey: {} },
      { calculatedAmerican: copy.calculatedAmerican + 10 }, { calculatedDecimal: copy.calculatedDecimal + 1 },
      { targetAmerican: -200 }, { targetAmerican: '400' }, { invented: true }, { legs: [copy.legs[0], copy.legs[0]] },
      { expiresAt: new Date(now + 86400000).toISOString() }, { createdAt: copy.expiresAt },
    ]) expect(await valid({ ...copy, ...mutation })).toBe(false);
    await db.exec('set role authenticated');
    const as = async (user: string) => { await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]); };
    const insert = (owner: string, snapshot = copy) => db.query<{ created_at: string }>("insert into public.advisor_tickets(user_id,id,ticket_key,snapshot,created_at) values($1,$2,$3,$4,'1999-01-01') returning created_at", [owner, snapshot.id, snapshot.ticketId, JSON.stringify(snapshot)]);
    await as(a); expect(String((await insert(a)).rows[0].created_at)).not.toContain('1999');
    expect((await db.query('select * from public.advisor_tickets')).rows).toHaveLength(1);
    await as(b); expect((await db.query('select * from public.advisor_tickets')).rows).toHaveLength(0);
    expect((await db.query('delete from public.advisor_tickets where id=$1 returning id', [id])).rows).toHaveLength(0);
    await expect(insert(a)).rejects.toThrow(/row-level security/); await insert(b);
    await expect(db.query("update public.advisor_tickets set ticket_key='changed'")).rejects.toThrow(/permission denied/);
    await as(outsider); expect((await db.query('select * from public.advisor_tickets')).rows).toHaveLength(0);
    await expect(insert(outsider)).rejects.toThrow(/row-level security/);
    await as(a);
    const oldNow = now - 3600000, oldData = createAdvisorDemo(['NBA'], new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(oldNow), oldNow);
    const oldResult = searchAdvisor(oldData.events, defaultAdvisorConstraints(['NBA']), oldNow);
    const expired = advisorSnapshot(oldData, oldResult, oldResult.tickets[0], '00000000-0000-4000-8000-000000000012', oldNow);
    await expect(insert(a, expired)).rejects.toThrow(/expired before save/);
    expect((await db.query('delete from public.advisor_tickets where id=$1 returning id', [id])).rows).toHaveLength(1);
    await db.exec('set role anon'); await expect(db.query('select * from public.advisor_tickets')).rejects.toThrow(/permission denied/);
  } finally { await db.close(); }
}, 20000);
