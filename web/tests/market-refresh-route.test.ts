import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {POST} from '../app/api/publisher/markets/route';
const token='t'.repeat(40),now=Date.parse('2026-11-15T20:07:00Z');
let paid:string[],rows:Map<string,{content:string;revision:string}>,reports:unknown[],failPaid:boolean,revision:number,afterQuota:number|null,freeCharge:string;
function request(action='tick'){return new Request('http://localhost/api/publisher/markets',{method:'POST',headers:{'x-hoopsedge-token':token},body:JSON.stringify({action})});}
beforeEach(()=>{
 vi.useFakeTimers();vi.setSystemTime(now);vi.stubEnv('ODDS_API_KEY','fixture-key');paid=[];rows=new Map();reports=[];failPaid=false;revision=0;afterQuota=null;freeCharge='0';
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=String(input);
  if(url.includes('/functions/v1/publisher')){
   const b=JSON.parse(init?.body as string);
   if(b.action==='health')return Response.json({ok:true,server_time:new Date(now).toISOString()});
   if(b.action==='read')return Response.json({data:rows.get(b.path)??null});
   if(b.action==='write'){const prior=rows.get(b.path);if(prior&&b.revision!==prior.revision)return Response.json({}, {status:409});rows.set(b.path,{content:b.content,revision:String(++revision)});return Response.json({data:{created_at:new Date(now).toISOString()}});}
   if(b.action==='report'){reports.push(b);return Response.json({id:'a'.repeat(64),created_at:new Date(now).toISOString()});}
  }
  if(url.includes('scoreboard'))return Response.json({events:url.includes('basketball')?[{date:'2026-11-15T21:00:00Z',status:{type:{state:'pre',name:'STATUS_SCHEDULED',completed:false}}}]:[]});
  if(url.includes('/v4/sports?')){if(afterQuota!==null)vi.setSystemTime(afterQuota);return new Response('[]',{headers:{'x-requests-last':freeCharge,'x-requests-remaining':'10000'}});}
  if(url.includes('/odds?')){paid.push(url);if(failPaid)throw Error('network failure');return new Response('[]',{headers:{'x-requests-last':'0','x-requests-remaining':'10000'}});}
  throw Error('Unexpected fixture transport');
 }));
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe('current game market worker',()=>{
 it('collects once per durable bucket and leaves idle repeats free',async()=>{
  const first=await POST(request());expect(first.status).toBe(200);expect((await first.json()).results.find((r:any)=>r.sport==='NBA').status).toBe('captured');
  expect(paid).toHaveLength(1);expect([...rows.keys()].some(k=>k.startsWith('raw/game-markets/'))).toBe(true);
  await POST(request());expect(paid).toHaveLength(1);
  expect(reports.some((r:any)=>r.kind==='capture'&&r.sport==='nba')).toBe(true);
 });
 it('health and unauthenticated requests never spend',async()=>{
  expect((await POST(request('health'))).status).toBe(200);
  expect((await POST(new Request('http://localhost',{method:'POST',body:'{}'}))).status).toBe(401);
  expect(paid).toHaveLength(0);
 });
 it('retains an uncertain paid claim and halts after a lost response',async()=>{
  failPaid=true;await POST(request());expect(paid).toHaveLength(1);
  const state=JSON.parse(Buffer.from(rows.get('budgets/mac-proxy-v1.json')!.content,'base64').toString());
  expect(state.halted).toBeTruthy();expect(Object.keys(state.attempts)).toHaveLength(1);
  const halted=await POST(request());expect((await halted.json()).status).toBe('degraded');expect(paid).toHaveLength(1);
 });
 it('does not dispatch a paid request after delayed quota I/O crosses its bucket',async()=>{
  afterQuota=Date.parse('2026-11-15T20:15:01Z');await POST(request());expect(paid).toHaveLength(0);
 });
 it('halts unexpected charges on the documented free quota endpoint',async()=>{
  freeCharge='1';await POST(request());expect(paid).toHaveLength(0);
  expect(JSON.parse(Buffer.from(rows.get('budgets/mac-proxy-v1.json')!.content,'base64').toString()).halted).toBeTruthy();
 });
 it('uses a single paid reservation across concurrent heartbeats',async()=>{
  await Promise.all([POST(request()),POST(request())]);expect(paid).toHaveLength(1);
 });
});
