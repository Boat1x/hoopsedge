import {afterEach,describe,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import type {Candidate} from '@/lib/quant/types';
vi.mock('server-only',()=>({}));
import {collectFinalResults} from '@/lib/quant/settlement';

const start='2026-11-11T03:00:00.000Z';
const pair=(sport:'NHL'|'UFC',eventId=sport==='NHL'?'2026020001':'600001:600002'):Candidate[]=>
 ['Home Fighter','Away Fighter'].map((participant,i)=>({sport,eventId,startsAt:start,participant,selection:sport==='NHL'?(i?'away':'home'):String(i)} as Candidate));
const nhl=()=>({id:2026020001,startTimeUTC:'2026-11-11T03:00:00Z',gameState:'OFF',homeTeam:{score:4},awayTeam:{score:2}});
const ufc=()=>({events:[{id:'600001',date:start,competitions:[{id:'600002',date:start,status:{type:{completed:true}},competitors:[{order:2,winner:false,athlete:{fullName:'Away Fighter'}},{order:1,winner:true,athlete:{fullName:'Home Fighter'}}]}]}]});
function mock(body:unknown,status=200){return vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify(body),{status})));}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
describe('official settlement collection',()=>{
 it('records the exact NHL event, equivalent timestamp and original evidence hash',async()=>{
  vi.useFakeTimers().setSystemTime(new Date('2026-11-12T00:00:00Z'));const body=nhl();mock(body);
  const results=await collectFinalResults('NHL',pair('NHL'));
  expect(results).toHaveLength(1);expect(results[0]).toMatchObject({winnerSelection:'home',startsAt:start,sourceEvidence:body,sourceSha256:createHash('sha256').update(JSON.stringify(body)).digest('hex')});
 });
 it.each(['ongoing','wrong-event','rescheduled','tied','invalid-score'])('keeps NHL %s unresolved',async(kind)=>{
  vi.useFakeTimers().setSystemTime(new Date('2026-11-12T00:00:00Z'));const body=nhl();
  if(kind==='ongoing')body.gameState='LIVE';if(kind==='wrong-event')body.id++;
  if(kind==='rescheduled')body.startTimeUTC='2026-11-11T04:00:00Z';if(kind==='tied')body.awayTeam.score=4;
  if(kind==='invalid-score')body.awayTeam.score=NaN;mock(body);
  expect(await collectFinalResults('NHL',pair('NHL'))).toEqual([]);
 });
 it('matches the UFC card, bout and ordered named fighters before assigning the winner',async()=>{
  vi.useFakeTimers().setSystemTime(new Date('2026-11-12T00:00:00Z'));mock(ufc());
  const results=await collectFinalResults('UFC',pair('UFC'));expect(results).toHaveLength(1);expect(results[0].winnerSelection).toBe('0');
 });
 it.each(['ongoing','wrong-fight','rescheduled','draw','both-winners','different-fighter'])('keeps UFC %s unresolved',async(kind)=>{
  vi.useFakeTimers().setSystemTime(new Date('2026-11-12T00:00:00Z'));const body=ufc(),fight=body.events[0].competitions[0];
  if(kind==='ongoing')fight.status.type.completed=false;if(kind==='wrong-fight')fight.id='600003';
  if(kind==='rescheduled')fight.date='2026-11-11T04:00:00Z';if(kind==='draw')fight.competitors.forEach(c=>c.winner=false);
  if(kind==='both-winners')fight.competitors.forEach(c=>c.winner=true);if(kind==='different-fighter')fight.competitors[0].athlete.fullName='Different Fighter';mock(body);
  expect(await collectFinalResults('UFC',pair('UFC'))).toEqual([]);
 });
 it.each(['Draw','No Contest'])('requires explicit %s evidence before refund settlement',async(text)=>{
  vi.useFakeTimers().setSystemTime(new Date('2026-11-12T00:00:00Z'));
  const body=ufc();const fight=body.events[0].competitions[0];fight.competitors.forEach(c=>c.winner=false);
  Object.assign(fight,{details:[{type:{text}}]});mock(body);
  expect((await collectFinalResults('UFC',pair('UFC')))[0]).toMatchObject({outcome:text==='Draw'?'draw':'no-contest',winnerSelection:'void'});
 });
 it('does not request future or malformed events',async()=>{
  vi.useFakeTimers().setSystemTime(new Date('2026-11-10T00:00:00Z'));mock(nhl());
  expect(await collectFinalResults('NHL',[...pair('NHL'),...pair('NHL','../../bad')])).toEqual([]);expect(fetch).not.toHaveBeenCalled();
  vi.setSystemTime(new Date('2026-11-12T00:00:00Z'));
  expect(await collectFinalResults('NHL',pair('NHL','../../bad'))).toEqual([]);expect(fetch).not.toHaveBeenCalled();
 });
 it('paces even unresolved requests and stops at the request bound',async()=>{
  vi.useFakeTimers().setSystemTime(new Date('2026-11-12T00:00:00Z'));mock({});
  const pending=collectFinalResults('NHL',Array.from({length:15},(_,i)=>pair('NHL',String(2026020001+i))).flat());
  await vi.advanceTimersByTimeAsync(599);expect(fetch).toHaveBeenCalledTimes(1);
  await vi.runAllTimersAsync();expect(await pending).toEqual([]);expect(fetch).toHaveBeenCalledTimes(12);
 });
 it.each([403,429])('stops after provider refusal %s without retries',async(status)=>{
  vi.useFakeTimers().setSystemTime(new Date('2026-11-12T00:00:00Z'));mock({},status);
  expect(await collectFinalResults('NHL',[...pair('NHL'),...pair('NHL','2026020002')])).toEqual([]);expect(fetch).toHaveBeenCalledTimes(1);
 });
});
