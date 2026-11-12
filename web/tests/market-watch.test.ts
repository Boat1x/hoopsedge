import {describe,it,expect} from 'vitest';
import {marketBoard,normalizeSnapshot,matchUfcEvents,ageMarketRow} from '@/lib/markets/engine';
import {demoSnapshots} from '@/lib/markets/demo';
import type {Snapshot} from '@/lib/markets/types';
const now=Date.parse('2026-11-12T18:00:00Z');
const snapshot=()=>demoSnapshots(now).filter(s=>s.sport==='NBA').at(-1)!;
const events=(s:Snapshot)=>s.events as {commence_time:string;bookmakers:{key:string;title:string;last_update:string;markets:{key:string;outcomes:{name:string;price:number;point?:number}[]}[]}[]}[];

describe('exact-contract market watch',()=>{
 it('keeps recorded quotes visible without stale market edges or signals',()=>{
  const rows=marketBoard([snapshot()],now+300000,true);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every(r=>!r.best.fresh&&r.best.edge===null&&r.best.referenceEdge===null&&r.signal===null)).toBe(true);
  const aged=ageMarketRow(marketBoard([snapshot()],now)[0],now+300000);
  expect(aged.best.fresh).toBe(false);expect(aged.best.edge).toBeNull();expect(aged.signal).toBeNull();expect(aged.offers.length).toBeGreaterThan(0);
 });
 it('ranks fresh quotes before better stale prices, and excludes stale comparison books',()=>{
  const s=snapshot(),book=events(s)[0].bookmakers[0];book.last_update=new Date(now-300000).toISOString();
  const row=marketBoard([s],now,true).find(r=>r.selection==='Boston Celtics'&&r.market==='h2h')!;
  expect(row.best.bookKey).not.toBe('draftkings');expect(row.offers.find(o=>o.bookKey==='draftkings')?.edge).toBeNull();
  events(s)[0].bookmakers[1].last_update=book.last_update;
  expect(marketBoard([s],now,true).filter(r=>r.market==='h2h').every(r=>r.offers.every(o=>o.edge===null))).toBe(true);
 });
 it('requires a verified UFC matchup rather than relabeling every MMA promotion',()=>{
  const s=demoSnapshots(now).filter(s=>s.sport==='UFC').at(-1)!;
  const schedule=[{names:['Alex Example','Jordan Demo'],startsAt:new Date(now+2*3600000).toISOString()}];
  const matches=matchUfcEvents(s.events,schedule);expect(Object.keys(matches)).toEqual(['fixture-UFC']);
  delete s.ufcStarts;expect(normalizeSnapshot(s)).toEqual([]);
  s.ufcStarts=matches;expect(normalizeSnapshot(s)[0].startsAt).toBe(schedule[0].startsAt);
  expect(matchUfcEvents(s.events,[...schedule,...schedule])).toEqual({});
  expect(matchUfcEvents(s.events,[{...schedule[0],names:['Other','Promotion']}])).toEqual({});
 });
 it('finds independent cross-book gaps and reference movement across all three sports',()=>{
  const rows=marketBoard(demoSnapshots(now),now);
  for(const sport of ['NBA','NHL','UFC']){
   const row=rows.find(r=>r.sport===sport&&r.best.bookKey==='draftkings'&&r.market==='h2h')!;
   expect(row.best.price).toBe(120);expect(row.best.edge).toBeGreaterThan(.02);expect(row.best.referenceEdge).toBeGreaterThan(.02);expect(row.signal).toBe('Reference move');expect(row.best.change).toBe(0);
  }
 });
 it('drops expired, future, started and removed markets without resurrecting older prices',()=>{
  const s=snapshot();expect(marketBoard([s],now+120001)).toEqual([]);
  expect(marketBoard([s],now-2000)).toEqual([]);
  events(s)[0].commence_time=new Date(now+120000).toISOString();expect(marketBoard([s],now)).toEqual([]);
  const all=demoSnapshots(now);const empty={...snapshot(),id:'empty',receivedAt:new Date(now+1000).toISOString(),events:[]};
  expect(marketBoard([...all,empty],now+1000).filter(r=>r.sport==='NBA')).toEqual([]);
 });
 it('requires valid, exact two-way paired prices and known source timestamps',()=>{
  for(const mutate of [
   (s:Snapshot)=>{delete (events(s)[0].bookmakers[0] as Partial<ReturnType<typeof events>[number]['bookmakers'][number]>).last_update},
   (s:Snapshot)=>{events(s)[0].bookmakers[0].last_update=new Date(now+2000).toISOString()},
   (s:Snapshot)=>{events(s)[0].bookmakers[0].markets[0].outcomes[0].price=0},
   (s:Snapshot)=>{events(s)[0].bookmakers[0].markets[0].outcomes.push({name:'Draw',price:500})},
  ]){const s=snapshot();mutate(s);expect(normalizeSnapshot(s).filter(q=>q.bookKey==='draftkings'&&q.market==='h2h')).toEqual([])}
 });
 it('excludes duplicate events and duplicate book identities',()=>{
  const s=snapshot();(s.events as unknown[]).push(events(s)[0]);expect(normalizeSnapshot(s)).toEqual([]);
  const b=snapshot();events(b)[0].bookmakers.push(events(b)[0].bookmakers[0]);expect(normalizeSnapshot(b).some(q=>q.bookKey==='draftkings')).toBe(false);
 });
 it('never treats gaps between sparse scheduled captures as recent movement',()=>{
  const all=demoSnapshots(now).filter(s=>s.sport==='NBA'&&s.id.endsWith('-0'));
  const s=all[0];s.receivedAt=new Date(now-6*3600000).toISOString();events(s)[0].bookmakers.forEach(b=>b.last_update=s.receivedAt);
  const rows=marketBoard([s,snapshot()],now);expect(rows.every(r=>r.signal!=='Reference move'&&r.signal!=='Broad move')).toBe(true);
 });
 it('excludes the offered book and related variants; LowVig cannot replace a present BetOnline reference',()=>{
  const s=snapshot(),list=events(s)[0].bookmakers;
  list.push({...structuredClone(list.find(b=>b.key==='betonlineag')!),key:'lowvig',title:'LowVig'});
  const row=marketBoard([s],now).find(r=>r.best.bookKey==='draftkings'&&r.market==='h2h')!;
  expect(row.best.referenceProbability).not.toBeNull();expect(row.offers.find(o=>o.bookKey==='betonlineag')?.referenceProbability).toBeNull();
  const fewer=snapshot();events(fewer)[0].bookmakers=events(fewer)[0].bookmakers.slice(0,3);
  expect(marketBoard([fewer],now).every(r=>r.offers.every(o=>o.edge===null&&o.referenceEdge===null))).toBe(true);
 });
 it('separates changed total thresholds, reports the line shift, and never compares their prices',()=>{
  const before=demoSnapshots(now).filter(s=>s.sport==='NBA')[2],after=snapshot();
  for(const b of events(after)[0].bookmakers.slice(0,3))b.markets[1].outcomes.forEach(o=>o.point=222.5);
  const rows=marketBoard([before,after],now).filter(r=>r.market==='totals'&&r.selection==='Over');
  expect(rows).toHaveLength(2);expect(rows.find(r=>r.line===222.5)?.best.previousLine).toBe(221.5);
  expect(rows.every(r=>r.best.edge===null)).toBe(true);
 });
 it('rejects mismatched total pairs and non-complementary spreads',()=>{
  const s=snapshot();const m=events(s)[0].bookmakers[0].markets[1];m.outcomes[0].point=222.5;
  expect(normalizeSnapshot(s).some(q=>q.bookKey==='draftkings'&&q.market==='totals')).toBe(false);
  m.key='spreads';m.outcomes=[{name:'Boston Celtics',point:-3.5,price:-110},{name:'New York Knicks',point:4.5,price:-110}];
  expect(normalizeSnapshot(s).some(q=>q.bookKey==='draftkings'&&q.market==='spreads')).toBe(false);
 });
 it('cannot manufacture a move from conflicting or regressing provider timestamps',()=>{
  const previous=demoSnapshots(now).filter(s=>s.sport==='NBA')[2],after=snapshot();
  const b=events(after)[0].bookmakers[0];b.last_update=events(previous)[0].bookmakers[0].last_update;b.markets[0].outcomes[0].price=110;
  expect(marketBoard([previous,after],now).some(r=>r.offers.some(o=>o.bookKey==='draftkings'&&o.market==='h2h'))).toBe(false);
  b.last_update=new Date(now-60000).toISOString();
  expect(marketBoard([previous,after],now).some(r=>r.offers.some(o=>o.bookKey==='draftkings'))).toBe(false);
 });
 it('withholds reference gaps when references disagree materially',()=>{
  const s=snapshot(),b=events(s)[0].bookmakers.find(b=>b.key==='pinnacle')!;
  b.markets[0].outcomes[0].price=-200;b.markets[0].outcomes[1].price=180;
  expect(marketBoard([s],now).filter(r=>r.market==='h2h').every(r=>r.best.referenceEdge===null)).toBe(true);
 });
});
