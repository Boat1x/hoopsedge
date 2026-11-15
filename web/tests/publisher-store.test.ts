import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { describe,it,expect } from 'vitest';
describe('publisher database privileges and immutable CAS',()=>{
 it('limits writes to service role and preserves the original capture',async()=>{
  const db=new PGlite();
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls; create schema private; grant usage on schema private to service_role;');
  await db.exec(readFileSync('../supabase/migrations/20261111005023_quant_publisher_store.sql','utf8'));
  const put=async(path:string,revision:string|null=null)=> (await db.query<{v:{revision:string;conflict?:boolean}}>("select public.publisher_store('write',$1,'YQ==',$2,$3::uuid) v",[path,'a'.repeat(40),revision])).rows[0].v;
  const first=await put('forward/v1/test.json');
  expect((await put('forward/v1/test.json')).conflict).toBe(true);
  await expect(put('forward/v1/test.json',first.revision)).rejects.toThrow('Immutable');
  const budget=await put('budgets/daily.json');
  expect((await put('budgets/daily.json',budget.revision)).revision).not.toBe(budget.revision);
  expect((await put('budgets/daily.json',budget.revision)).conflict).toBe(true);
  await expect(put('raw/../secrets')).rejects.toThrow('Invalid');
  await db.exec('set role authenticated');
  await expect(put('raw/test')).rejects.toThrow('permission denied');
  await expect(db.query('select * from private.publisher_objects')).rejects.toThrow('permission denied');
  expect((await db.query('select * from public.quant_reports')).rows).toEqual([]);
  await expect(db.exec("insert into public.quant_reports values(repeat('a',64),'publisher','nba','{}')")).rejects.toThrow('permission denied');
  await db.close();
 });
});

it('accepts well-formed cross-sport captures but rejects missing or mismatched provenance',async()=>{
 const db=new PGlite();await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema private;grant usage on schema private to service_role;');
 await db.exec(readFileSync('../supabase/migrations/20261111005023_quant_publisher_store.sql','utf8'));
 await db.exec(readFileSync('../supabase/migrations/20261111015000_cross_sport_captures.sql','utf8'));
 const report={schema:'slide-market-capture-v1',sport:'NHL',estimates:[],offers:[],sourceEvents:[],source:'the-odds-api',sourceSha256:'b'.repeat(64)};
 const insert=(r:unknown)=>db.query("insert into public.quant_reports(id,kind,sport,report) values(repeat('a',64),'capture','nhl',$1)",[JSON.stringify(r)]);
 await expect(insert({})).rejects.toThrow('quant_capture_shape');await expect(insert({...report,sport:'UFC'})).rejects.toThrow('quant_capture_shape');await insert(report);
 await db.exec('set role authenticated');expect((await db.query('select id from public.quant_reports')).rows).toHaveLength(1);await expect(db.exec('delete from public.quant_reports')).rejects.toThrow('permission denied');await db.close();
});

it('stores price-only NBA evidence without inventing estimates and keeps client writes denied',async()=>{
 const db=new PGlite();await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema private;grant usage on schema private to service_role;');
 for(const name of ['20261111005023_quant_publisher_store.sql','20261111015000_cross_sport_captures.sql','20261115161757_nfl_market_captures.sql','20261115195001_current_game_market_captures.sql'])await db.exec(readFileSync('../supabase/migrations/'+name,'utf8'));
 const report={schema:'slide-game-market-capture-v1',sport:'NBA',source:'the-odds-api',sourceSha256:'b'.repeat(64),sourceEvents:[],offers:[],exclusions:{},scheduledFor:'2026-11-15T20:00:00Z',receivedAt:'2026-11-15T20:01:00Z',computedAt:'2026-11-15T20:01:00Z'};
 const insert=(r:unknown)=>db.query("insert into public.quant_reports(id,kind,sport,report) values(repeat('c',64),'capture','nba',$1)",[JSON.stringify(r)]);
 await expect(insert({...report,sport:'NFL'})).rejects.toThrow('quant_capture_shape');
 await expect(insert({...report,sourceEvents:null})).rejects.toThrow('quant_capture_shape');
 await insert(report);await db.exec('set role authenticated');
 expect((await db.query('select report from public.quant_reports')).rows).toHaveLength(1);
 await expect(insert(report)).rejects.toThrow('permission denied');await db.close();
});
