import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
vi.mock('server-only',()=>({}));
vi.mock('@/lib/quant/data',()=>({getQuantDesk:vi.fn()}));
vi.mock('@/lib/quant/settlement',()=>({collectFinalResults:vi.fn()}));
vi.mock('@/lib/publisher/ufc-evaluate',()=>({publishUfcEvaluation:vi.fn()}));
import {POST} from '@/app/api/publisher/research/route';
import {collectFinalResults} from '@/lib/quant/settlement';
import {publishUfcEvaluation} from '@/lib/publisher/ufc-evaluate';
import {buildCapture,type QuoteEvent,type StoredCapture} from '@/lib/quant/capture';
import type {Candidate} from '@/lib/quant/types';
import type {FinalResult} from '@/lib/quant/performance';

const at=Date.parse('2026-11-11T01:00:00Z'),now=Date.parse('2026-11-15T20:05:00Z');
const pair:Candidate[]=['home','away'].map((selection,i)=>({id:`nhl:2026020001:${selection}`,sport:'NHL',eventId:'2026020001',event:'NSH at LAK',participant:i?'Nashville Predators':'Los Angeles Kings',label:selection,market:'moneyline',line:null,selection,book:null,price:null,quotedAt:null,startsAt:'2026-11-11T03:00:00Z',modelVersion:'v1',predictionId:'frozen',asOf:'2026-11-11T01:00:00Z',pModel:i?.4:.6,pPush:0,pMarket:null,samplingInterval:null,passReasons:['No verified sportsbook price is attached.'],source:'fixture'}));
const source:QuoteEvent={id:'provider',sport_key:'icehockey_nhl',commence_time:pair[0].startsAt!,home_team:pair[0].participant,away_team:pair[1].participant,bookmakers:[{key:'fanduel',title:'FanDuel',last_update:'2026-11-11T00:59:50Z',markets:[{key:'h2h',outcomes:[{name:pair[0].participant,price:110},{name:pair[1].participant,price:-130}]}]}]};
function modelCapture():StoredCapture{
 const row={id:'a'.repeat(64),created_at:'2026-11-11T01:00:01Z',report:buildCapture('NHL',structuredClone(pair),[structuredClone(source)],'2026-11-11T00:59:59Z','2026-11-10T23:41:00Z',at)};
 // Match the publisher's bounded wire representation: retained provider source
 // and descriptive model context are deliberately omitted from this reader.
 delete (row.report as Partial<typeof row.report>).sourceEvents;
 return row;
}
function quoteCapture(index=0){return {id:`quote-${index}`,created_at:'2026-11-15T20:01:00Z',report:{schema:'slide-game-market-capture-v1',sport:'NHL',offers:[{quoteOnly:true}]}};}
const final:FinalResult={schema:'slide-final-result-v1',sport:'NHL',eventId:'2026020001',startsAt:pair[0].startsAt!,winnerSelection:'home',observedAt:'2026-11-11T06:00:00Z',sourceUrl:'https://api-web.nhle.com/v1/gamecenter/2026020001/boxscore',sourceSha256:'b'.repeat(64)};
let captures:unknown[],settled:unknown[],reads:{kind:string;offset:number}[],published:{kind:string;sport:string;report:any}[];
function request(sport='NHL'){return new Request('http://localhost/api/publisher/research',{method:'POST',headers:{'x-hoopsedge-token':'t'.repeat(40)},body:JSON.stringify({sport,action:'evaluate',scheduledFor:'2026-11-15T20:00:00Z'})});}

beforeEach(()=>{
 vi.useFakeTimers();vi.setSystemTime(now);vi.clearAllMocks();captures=[];settled=[];reads=[];published=[];
 vi.mocked(collectFinalResults).mockResolvedValue([]);vi.mocked(publishUfcEvaluation).mockResolvedValue({coverage:{test:true},closing:{},paper:{}} as never);
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  expect(String(input)).toContain('/functions/v1/publisher');
  const body=JSON.parse(init?.body as string);
  if(body.action==='health')return Response.json({ok:true});
  if(body.action==='reports'){
   reads.push({kind:body.kind,offset:body.offset});
   expect(body.sport).toBe('nhl');
   const all=body.kind==='capture'?captures:settled,rows=all.slice(body.offset,body.offset+50);
   return Response.json({rows,next:rows.length===50?body.offset+50:null});
  }
  if(body.action==='report'){published.push(body);return Response.json({id:'receipt'});}
  throw Error('Unexpected publisher action');
 }));
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

describe('NHL mixed capture evaluation',()=>{
 it('excludes quote-only snapshots from both candidates and model performance while reporting read counts',async()=>{
  captures=[modelCapture(),quoteCapture()];
  vi.mocked(collectFinalResults).mockResolvedValue([final]);
  const response=await POST(request()),body=await response.json();
  expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');
  expect(collectFinalResults).toHaveBeenCalledWith('NHL',pair);
  expect(body.coverage).toMatchObject({capture_reports_read:2,model_capture_reports:1,quote_only_capture_reports:1,settlement_reports_read:0,snapshot_records:2,primary_singles:2,pending:0});
  expect(published.map(r=>r.kind)).toEqual(['settlement','performance']);
  expect(published[1].report.singles_by_model_version.v1.probabilities.model.brier).toBeCloseTo(.16);
 });
 it('retains all historical model captures across pages and freezes the first eligible contract',async()=>{
  const later=modelCapture();later.id='c'.repeat(64);later.created_at='2026-11-11T01:00:02Z';later.report.estimates[0].pModel=.99;
  captures=[modelCapture(),...Array.from({length:100},(_,i)=>quoteCapture(i)),later];settled=[{report:final}];
  const response=await POST(request()),body=await response.json();
  expect(response.status).toBe(200);
  expect(reads).toEqual([{kind:'capture',offset:0},{kind:'capture',offset:50},{kind:'capture',offset:100},{kind:'settlement',offset:0}]);
  expect(collectFinalResults).toHaveBeenCalledWith('NHL',[]);
  expect(body.coverage).toMatchObject({capture_reports_read:102,model_capture_reports:2,quote_only_capture_reports:100,settlement_reports_read:1,snapshot_records:4,primary_singles:2,pending:0,exclusions:{repeat_same_contract:2}});
  expect(published[0].report.singles_by_model_version.v1.probabilities.model.brier).toBeCloseTo(.16);
 });
 it('reports quote-only history explicitly without inventing a model cohort',async()=>{
  captures=[quoteCapture()];
  const response=await POST(request()),body=await response.json();
  expect(response.status).toBe(200);expect(collectFinalResults).toHaveBeenCalledWith('NHL',[]);
  expect(body.coverage).toMatchObject({capture_reports_read:1,model_capture_reports:0,quote_only_capture_reports:1,snapshot_records:0,primary_singles:0});
  expect(published[0].report.singles_by_model_version).toEqual({});
 });
 it.each(['missing-estimates','null-estimate','missing-pass-reasons','duplicate-estimate','invalid-probability','wrong-market','wrong-start','missing-offers','orphan-offer','invalid-offer-price'])('fails explicitly for malformed legacy %s without publishing partial history',async kind=>{
  const row=modelCapture(),report=row.report as any;
  if(kind==='missing-estimates')delete report.estimates;
  if(kind==='null-estimate')report.estimates[0]=null;
  if(kind==='missing-pass-reasons')delete report.estimates[0].passReasons;
  if(kind==='duplicate-estimate')report.estimates.push(report.estimates[0]);
  if(kind==='invalid-probability')report.estimates[0].pModel=1.2;
  if(kind==='wrong-market')report.estimates[0].line=3.5;
  if(kind==='wrong-start')report.estimates[0].startsAt='invalid';
  if(kind==='missing-offers')delete report.offers;
  if(kind==='orphan-offer')report.offers[0].candidateId='not-captured';
  if(kind==='invalid-offer-price')report.offers[0].price=0;
  captures=[...Array.from({length:50},(_,i)=>quoteCapture(i)),row];
  const response=await POST(request());expect(response.status).toBe(503);
  expect((await response.json()).error).toContain('Stored model capture is malformed');
  expect(reads.map(r=>r.offset)).toEqual([0,50]);expect(published).toEqual([]);expect(collectFinalResults).not.toHaveBeenCalled();
 });
 it('retains valid null probabilities as unsupported research rather than a fabricated forecast',async()=>{
  const row=modelCapture();row.report.estimates.forEach(c=>{c.pModel=null;});captures=[row,quoteCapture()];
  const response=await POST(request()),body=await response.json();expect(response.status).toBe(200);
  expect(body.coverage).toMatchObject({model_capture_reports:1,primary_singles:0,exclusions:{ineligible_at_durable_receipt:2}});
 });
 it.each(['unknown-schema','wrong-sport'])('does not silently discard %s',async kind=>{
  const row=quoteCapture();if(kind==='unknown-schema')row.report.schema='future-unknown';else row.report.sport='NBA';captures=[row];
  const response=await POST(request());expect(response.status).toBe(503);expect(published).toEqual([]);
 });
 it('fails closed at the existing page limit instead of publishing a truncated cohort',async()=>{
  captures=Array.from({length:1000},(_,i)=>quoteCapture(i));
  const response=await POST(request());expect(response.status).toBe(503);
  expect((await response.json()).error).toContain('coverage exceeds bounded reader');
  expect(reads).toHaveLength(20);expect(reads.at(-1)).toEqual({kind:'capture',offset:950});
  expect(published).toEqual([]);expect(collectFinalResults).not.toHaveBeenCalled();
 });
 it('rejects a repeated pagination cursor without publishing',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(_input,init)=>{const body=JSON.parse(init?.body as string);return Response.json(body.action==='health'?{ok:true}:{rows:[quoteCapture()],next:0});}));
  const response=await POST(request());expect(response.status).toBe(503);
  expect((await response.json()).error).toContain('pagination is invalid');expect(published).toEqual([]);
 });
 it('rejects unauthenticated requests before reading history',async()=>{
  const response=await POST(new Request('http://localhost',{method:'POST',body:'{}'}));expect(response.status).toBe(401);expect(fetch).not.toHaveBeenCalled();
 });
 it('keeps the dedicated UFC evaluator and NFL not-commissioned state intact',async()=>{
  const ufc=await POST(request('UFC'));expect(ufc.status).toBe(200);expect(publishUfcEvaluation).toHaveBeenCalledOnce();
  const nfl=await POST(request('NFL'));expect(nfl.status).toBe(200);expect((await nfl.json()).status).toBe('not-commissioned');
  expect(reads).toEqual([]);expect(published).toEqual([]);
 });
});
