import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createDatabase,postgresQuery} from '../../../supabase/functions/ufc-api/database.js';
import {createUfcHandler} from '../../../supabase/functions/ufc-api/handler.js';
import {syncPredictions,gradePredictions,backfillPublishedShares} from '../../../supabase/functions/ufc-api/core/predictions.js';
import {withEventHistory} from '../../../supabase/functions/ufc-api/core/event-history.js';
let pg,db;
before(async()=>{
 pg=new PGlite();
 await pg.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE TABLE public.profiles (user_id text primary key,display_name text); INSERT INTO public.profiles VALUES (\'nba-owner\',\'NBA profile\');');
 await pg.exec(await readFile(new URL('../../../supabase/migrations/20261110223000_unified_ufc.sql',import.meta.url),'utf8'));
 db=createDatabase(fn=>pg.transaction(async tx=>{
  await tx.exec('SET LOCAL ROLE slide_ufc_runtime; SET LOCAL search_path=ufc,pg_catalog;');
  return fn(async(q,args)=>{const r=await tx.query(q,args);return {rows:r.rows,count:r.affectedRows??r.rows.length}});
 }));
});
after(async()=>{await pg?.close()});
const event={id:'100',name:'Test card',date:'2099-01-01T00:00:00Z',startTime:'2099-01-01T00:00:00Z',fights:[{id:'200',rounds:3,fighters:[{id:'1',name:'Alpha One'},{id:'2',name:'Beta Two'}],quote:{source:'Test book',fighters:{'1':{ml:-110,methods:{Submission:300}},'2':{ml:100}}}}]};
const pick={fightId:'200',athleteId:'1',opponentId:'2',fighter:'Alpha One',opponent:'Beta Two',method:'Submission',round:2,lock:true};
const draft={event:'100',eventName:'Test card',date:'2099-01-01',picks:[pick],revision:0};
const service={get:async()=>event,list:async()=>[event]};
const call=async(path,method='GET',body,user='alice',member=true,origin)=>{
 const handler=createUfcHandler({database:db,eventService:service,authenticate:async()=>user?{id:user,member}:null});
 const res=await handler(new Request('https://test.supabase.co/functions/v1/ufc-api/'+path,{method,headers:{'content-type':'application/json',...(user?{authorization:'Bearer test'}:{}),...(origin?{origin}:{})},body:body===undefined?undefined:JSON.stringify(body)}));
 return {status:res.status,data:await res.json()};
};
test('translation preserves quoted question marks and bound hostile values',async()=>{
 assert.deepEqual(postgresQuery("SELECT '?' AS x, ? AS y"),{text:"SELECT '?' AS x, $1 AS y",parameters:1});
 assert.equal((await db.prepare('SELECT ?::text AS v').bind("'; DROP SCHEMA public CASCADE; --").first()).v,"'; DROP SCHEMA public CASCADE; --");
});
test('private schema cannot read or overwrite NBA tables and direct app roles have no UFC access',async()=>{
 await assert.rejects(()=>db.prepare('SELECT * FROM public.profiles').all());
 assert.equal((await pg.query('SELECT display_name FROM public.profiles')).rows[0].display_name,'NBA profile');
 await assert.rejects(()=>pg.transaction(async tx=>{await tx.exec('SET LOCAL ROLE authenticated');await tx.query('SELECT * FROM ufc.profiles')}));
});
test('every UFC operation requires a Slide identity and group; cross-origin writes are rejected',async()=>{
 assert.equal((await call('v1/events','GET',undefined,null)).status,401);
 assert.equal((await call('v1/events','GET',undefined,'outsider',false)).status,403);
 assert.equal((await call('v1/profile','POST',{username:'hacker'},'alice',true,'https://evil.test')).status,403);
 assert.equal((await call('v1/account','DELETE',{confirm:'DELETE'})).status,409);
 assert.equal((await call('v1/link-legacy','POST',{})).status,409);
});
test('Postgres saves are isolated, revision guarded and record the original quote',async()=>{
 let r=await call('v1/profile','POST',{username:'alice'});assert.equal(r.status,200,JSON.stringify(r));
 r=await call('v1/drafts/100','PUT',draft);assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.data.revision,1);assert.equal(r.data.record.tracked,1);
 assert.equal((await call('v1/drafts/100','GET',undefined,'bob')).data.draft,null);
 assert.equal((await call('v1/drafts/100','PUT',draft)).status,409);
 const record=await call('v1/me/record');assert.equal(record.status,200,JSON.stringify(record));assert.equal(record.data.records[0].odds.pick,-110);
});
test('shares rebuild fighter data, tail transactionally, and respect blocking',async()=>{
 const r=await call('v1/shares','POST',{...draft,picks:[{...pick,fighter:'Forged name'}]});assert.equal(r.status,201,JSON.stringify(r));assert.equal(r.data.picks[0].fighter,'Alpha One');
 await call('v1/profile','POST',{username:'bobby'},'bob');
 const tailed=await call('v1/shares/'+r.data.id+'/tail','POST',{revision:0},'bob');assert.equal(tailed.status,200,JSON.stringify(tailed));
 assert.equal((await call('v1/drafts/100','GET',undefined,'bob')).data.draft.picks[0].athleteId,'1');
 assert.equal((await call('v1/shares/'+r.data.id+'/tail','POST',{revision:0},'bob')).data.alreadyTailed,true);
 await call('v1/blocks/alice','PUT',{},'bob');assert.equal((await call('v1/feed','GET',undefined,'bob')).data.cards.length,0);
});
test('D1 batch semantics preserve rollback and affected-row counts',async()=>{
 await assert.rejects(()=>db.batch([db.prepare('INSERT INTO profiles VALUES (?,?,?)').bind('rollback','rollback','now'),db.prepare('INSERT INTO profiles VALUES (?,?,?)').bind('rollback','duplicate','now')]));
 assert.equal(await db.prepare('SELECT * FROM profiles WHERE user_id=?').bind('rollback').first(),null);
 assert.equal((await db.prepare('INSERT OR IGNORE INTO profiles VALUES (?,?,?)').bind('supabase:alice','ignored','now').run()).meta.changes,0);
});
test('legacy verified share backfill is portable, latest-first and idempotent',async()=>{
 await db.prepare("DELETE FROM app_jobs WHERE name='backfill_shares'").run();
 await db.prepare('INSERT INTO app_shares (id,owner_id,event_id,payload,verified_eligible,cutoff,created_at) VALUES (?,?,?,?,?,?,?)').bind('legacy_old_card','old:owner','100',JSON.stringify({...draft,picks:[{...pick,market:'Moneyline',odds:2.2}]}),1,event.startTime,'2026-10-01T00:00:00Z').run();
 await backfillPublishedShares(db,Date.now());await backfillPublishedShares(db,Date.now());
 const rows=(await db.prepare('SELECT * FROM app_predictions WHERE user_id=?').bind('old:owner').all()).results;assert.equal(rows.length,1);assert.equal(rows[0].pick_odds,120);
});
test('started predictions freeze and confirmed results are audited and graded',async()=>{
 const at=Date.parse('2099-01-02T00:00:00Z');
 const frozen=await syncPredictions(db,{userId:'supabase:alice',event,picks:[{...pick,athleteId:'2',opponentId:'1'}],now:at});assert.equal(frozen.frozen,1);
 const ended=structuredClone(event);ended.completed=true;ended.fights[0].completed=true;ended.fights[0].result={winnerId:'1',method:'Submission',round:2};
 const history=withEventHistory({database:()=>db,service:{get:async()=>ended}});
 await gradePredictions(db,{userId:'supabase:alice',eventService:history,now:at});
 const row=await db.prepare('SELECT * FROM app_predictions WHERE user_id=?').bind('supabase:alice').first();assert.equal(row.athlete_id,'1');assert.equal(row.winner_grade,'won');assert.equal(row.method_grade,'won');assert.ok(row.audit_id);
});
test('UFC recommendations close at the start time even before a result is final',async()=>{
 const {recommend}=await import('../../../supabase/functions/ufc-api/core/pick-engine.js');
 const e=structuredClone(event);e.fights.push({...structuredClone(e.fights[0]),id:'201'});
 assert.ok(recommend(e,[pick,{...pick,fightId:'201'}],Date.parse('2026-11-10')).length>0);
 assert.deepEqual(recommend(e,[pick,{...pick,fightId:'201'}],Date.parse('2099-01-01')),[]);
});
test('event feed negotiates JSON in the edge runtime and removes prices when a fight starts',async()=>{
 const {createEventService}=await import('../../../supabase/functions/ufc-api/core/events.js');
 const at=Date.parse('2026-11-14T22:00:00Z');let now=at-30000;
 const raw={id:'100',date:new Date(at).toISOString(),name:'Live card',competitions:[{id:'200',date:new Date(at).toISOString(),competitors:[{id:'1',athlete:{id:'1',fullName:'Alpha'}},{id:'2',athlete:{id:'2',fullName:'Beta'}}]}]};
 const feed=createEventService({clock:()=>now,fetcher:async(url,options)=>{
  assert.equal(options.headers['User-Agent'],'Mozilla/5.0');assert.equal(options.headers.Accept,'application/json');assert.equal(options.redirect,'manual');
  return Response.json(String(url).includes('scoreboard')?{events:[raw]}:{items:[{provider:{name:'Test book'},homeAthleteOdds:{athlete:{$ref:'https://sports.core.api.espn.com/athletes/1'},moneyLine:-110}}]});
 }});
 assert.equal((await feed.get('100')).fights[0].quote.fighters['1'].ml,-110);
 now=at;assert.equal((await feed.get('100')).fights[0].quote,null);
});
test('research gateway allows only known UFC resources and never follows redirects',async()=>{
 const {approvedFeedURL,createFeedSource}=await import('../../../supabase/functions/ufc-api/feed-source.js');
 for(const url of ['http://127.0.0.1/','https://site.api.espn.com.evil.test/apis/site/v2/sports/mma/ufc/scoreboard','https://x:password@site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard','https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard','https://sports.core.api.espn.com/v2/sports/mma/athletes/1/statistics?redirect=evil'])assert.equal(approvedFeedURL(url),null);
 const raw='https://sports.core.api.espn.com/v2/sports/mma/athletes/123/statistics?lang=en&region=us';
 assert.equal(approvedFeedURL(raw),raw);let calls=0;
 const source=createFeedSource({fetcher:async(url,options)=>{calls++;assert.equal(url,raw);assert.equal(options.redirect,'manual');return Response.json({items:[]})}});
 assert.equal((await source('http://127.0.0.1')).status,400);assert.equal(calls,0);
 assert.equal((await source(raw)).status,200);assert.equal((await source(raw)).status,200);assert.equal(calls,1);
 assert.equal((await call('v1/source?url='+encodeURIComponent(raw),'GET',undefined,null)).status,401);
});
test('full personal review is private and preserves original ticket legs with observed results',async()=>{
 await call('v1/profile','POST',{username:'review_user'},'reviewer');
 await call('v1/drafts/100','PUT',draft,'reviewer');
 const ticket={event:'100',category:'Winner picks',legs:[{fightId:'200',athleteId:'2',label:'Beta Two',market:'Moneyline',decimal:2},{fightId:'201',athleteId:'3',label:'Gamma',market:'Moneyline',decimal:2}]};
 assert.equal((await call('v1/tickets','POST',ticket,'reviewer')).status,201);
 const review=await call('v1/me/review','GET',undefined,'reviewer');
 assert.equal(review.status,200,JSON.stringify(review));assert.equal(review.data.records.length,1);assert.equal(review.data.tickets.length,1);assert.equal(review.data.tickets[0].ticket.legs[0].athleteId,'2');
 const other=await call('v1/me/review','GET',undefined,'someone_else');assert.equal(other.data.records.length,0);assert.equal(other.data.tickets.length,0);
 assert.equal((await call('v1/me/review','GET',undefined,null)).status,401);
});
