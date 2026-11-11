import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
const fx=vi.hoisted(()=>({store:vi.fn(),desk:vi.fn(),schedule:vi.fn(),evaluate:vi.fn()}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/publisher/store',async original=>({...await original<typeof import('@/lib/publisher/store')>(),publisherStore:()=>fx.store}));
vi.mock('@/lib/quant/data',()=>({getQuantDesk:fx.desk}));
vi.mock('@/lib/ufc/analysis-data',()=>({upcomingUfcSchedule:fx.schedule}));
vi.mock('@/lib/publisher/ufc-evaluate',()=>({publishUfcEvaluation:fx.evaluate}));
vi.mock('@/lib/quant/capture',()=>({buildCapture:()=>({offers:[],estimates:[],exclusions:{}})}));
import {POST} from '@/app/api/publisher/ufc/route';
const token='t'.repeat(40),request=(action='tick',credential=token)=>new Request('https://slide.test/api/publisher/ufc',{method:'POST',headers:{'x-hoopsedge-token':credential},body:JSON.stringify({action,scheduledFor:'untrusted'})});
let objects:Map<string,{content:string;revision:number}>,revision:number;
const quota=()=>new Response('[]',{headers:{'x-requests-remaining':'9000'}});
const prices=()=>new Response('[]',{headers:{'x-requests-remaining':'8999','x-requests-last':'1'}});
beforeEach(()=>{
 vi.clearAllMocks();vi.useFakeTimers().setSystemTime(new Date('2026-11-11T04:10:00Z'));vi.stubEnv('ODDS_API_KEY','fixture-private-provider-key');objects=new Map();revision=0;
 fx.store.mockImplementation(async(action,fields={})=>{
  if(action==='health')return {server_time:new Date().toISOString()};
  if(action==='read')return {data:objects.get(fields.path)??null};
  if(action==='write'){const row=objects.get(fields.path);if((fields.revision??null)!==(row?.revision??null))throw Error('Conflict');objects.set(fields.path,{content:fields.content,revision:++revision});return {data:{}};}
  if(action==='report')return {id:'receipt',created_at:new Date().toISOString()};throw Error('Unexpected action');
 });
 fx.schedule.mockResolvedValue([{sport:'UFC',startsAt:'2026-11-15T03:00:00Z'}]);fx.desk.mockResolvedValue({candidates:[{id:'fighter'}]});fx.evaluate.mockResolvedValue({coverage:{bouts:0}});vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(quota()).mockResolvedValue(prices()));
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();vi.unstubAllGlobals()});
describe('UFC publisher bounded paid path',()=>{
 it('authenticates before source calls, and health is read only',async()=>{expect((await POST(request('tick','bad'))).status).toBe(401);expect(fx.store).not.toHaveBeenCalled();expect((await POST(request('health'))).status).toBe(200);expect(fetch).not.toHaveBeenCalled();expect(fx.schedule).not.toHaveBeenCalled()});
 it('registers policy, reserves and archives before capturing, with one paid attempt per bucket',async()=>{
  const first=await POST(request()),body=await first.json();expect(body.status).toBe('captured');expect(fetch).toHaveBeenCalledTimes(2);const calls=fx.store.mock.calls;const registration=calls.findIndex(([a,f])=>a==='report'&&f.report.schema==='ufc-policy-registration-v1'),reserve=calls.findIndex(([a,f])=>a==='write'&&f.path==='budgets/mac-proxy-v1.json'),archive=calls.findIndex(([a,f])=>a==='write'&&f.path.startsWith('raw/')),capture=calls.findIndex(([a,f])=>a==='report'&&f.kind==='capture');expect(registration).toBeLessThan(reserve);expect(reserve).toBeLessThan(archive);expect(archive).toBeLessThan(capture);expect((await (await POST(request())).json()).status).toBe('already-attempted');expect(fetch).toHaveBeenCalledTimes(2);expect(fx.desk).toHaveBeenCalledTimes(1);
 });
 it('refuses paid collection at the quota reserve',async()=>{vi.mocked(fetch).mockReset().mockResolvedValue(new Response('[]',{headers:{'x-requests-remaining':'4000'}}));expect((await POST(request())).status).toBe(503);expect(fetch).toHaveBeenCalledTimes(1);expect(objects.has('budgets/mac-proxy-v1.json')).toBe(false)});
 it('atomically deduplicates concurrent tick requests',async()=>{vi.mocked(fetch).mockReset().mockImplementation(async input=>String(input).endsWith('fixture-private-provider-key')?quota():prices());const responses=await Promise.all([POST(request()),POST(request())]);expect(responses.every(r=>r.status===200)).toBe(true);const paid=vi.mocked(fetch).mock.calls.filter(([input])=>String(input).includes('/odds?'));expect(paid).toHaveLength(1)});
 it.each([403,429])('halts after provider refusal %s and never retries the paid request',async status=>{vi.mocked(fetch).mockReset().mockResolvedValueOnce(quota()).mockResolvedValue(new Response('private reflected body',{status}));expect((await POST(request())).status).toBe(503);expect((await POST(request())).status).toBe(503);expect(fetch).toHaveBeenCalledTimes(2);const state=JSON.parse(Buffer.from(objects.get('budgets/mac-proxy-v1.json')!.content,'base64').toString());expect(state.halted).toContain('refused');expect(Object.keys(state.attempts)).toHaveLength(1)});
 it('does not spend credits when no card is in the schedule',async()=>{fx.schedule.mockResolvedValue([]);expect((await (await POST(request())).json()).status).toBe('no-upcoming-card');expect(fetch).not.toHaveBeenCalled();expect(fx.desk).not.toHaveBeenCalled()});
 it('uses earlier matched provider starts for the near-start cadence',async()=>{objects.set('budgets/ufc-schedule-v1.json',{revision:++revision,content:Buffer.from(JSON.stringify({observedAt:'2026-11-11T04:00:00Z',starts:['2026-11-11T05:00:00Z']})).toString('base64')});const body=await (await POST(request())).json();expect(body.plan.phase).toBe('near-start');expect(body.plan.nextStart).toBe('2026-11-11T05:00:00.000Z')});
});
