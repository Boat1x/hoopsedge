import {readFileSync} from 'node:fs';
import {describe,it,expect,vi} from 'vitest';
vi.mock('server-only',()=>({}));
vi.mock('@/lib/supabase/server',()=>({supabaseServer:vi.fn()}));
import {forecastFight,type FighterModel,type FighterMatch} from '@/lib/ufc/model';
import {createFighterInference} from '@/lib/ufc/inference.generated';
import {buildCapture,type StoredCapture} from '@/lib/quant/capture';
import {capturedFightEvidence} from '@/lib/ufc/market-evidence';
import type {Candidate} from '@/lib/quant/types';
import {evaluateCrossSport} from '@/lib/quant/performance';
const model=JSON.parse(readFileSync('public/ufc-assets/fighter-model.json','utf8'))as FighterModel;
const states=Object.values(model.performance).filter(s=>s.statBouts>=10&&s.lastStats===s.lastResult&&!s.statsGap);
const match:FighterMatch={eventId:'600001',fightId:'600002',date:'2026-11-15T22:00:00Z',names:[states[0].name,states[1].name],rounds:3,weight:170,women:false};
describe('UFC model diagnostics',()=>{
 it('retains the production probability and complements stability and challenger when sides reverse',()=>{
  const f=forecastFight(model,match,match.date),r=forecastFight(model,{...match,names:[...match.names].reverse()as[string,string]},match.date);
  expect(f.diagnostics?.status).toBe('available');expect(f.diagnostics?.stability?.replicates).toBe(60);
  expect(f.probability!+r.probability!).toBeCloseTo(1,10);
  expect(f.diagnostics!.stability!.range[0]+r.diagnostics!.stability!.range[1]).toBeCloseTo(1,10);
  expect(f.diagnostics!.challenger!.probability+r.diagnostics!.challenger!.probability).toBeCloseTo(1,10);
  expect(f.evidence.facts.some(x=>x.label.includes('not calibrated'))).toBe(true);
  const range=f.diagnostics!.stability!.range,p=f.probability!;const wording=p>=range[0]&&p<=range[1]?'contains the active point estimate':p<range[0]?'lies above the active point estimate':'lies below the active point estimate';expect(f.evidence.facts.find(x=>x.label.startsWith('Parameter stability'))!.value).toContain(wording);
 });
 it('refuses mismatched diagnostic artifacts and cannot manufacture history for an unknown fighter',()=>{
  const m=structuredClone(model);m.version='different-weights';expect(forecastFight(m,match,match.date).diagnostics?.stability).toBeNull();
  m.version=model.version;(m.winner as Record<string,unknown>).slope=2;
  expect(forecastFight(m,match,match.date).diagnostics?.stability).toBeNull();
  expect(forecastFight(model,{...match,names:['No Such Fighter',match.names[1]]},match.date).diagnostics).toBeNull();
 });
 it('marks non-decisive completed bouts incomplete instead of inventing a winner or leaving history current',()=>{
  const m=structuredClone(model),core=createFighterInference(m);const fs=match.names.map((fullName,i)=>({order:i,athlete:{fullName},winner:false}));
  const before=m.performance[core.key(match.names[0])].wins;
  core.applyBout({date:'2026-11-12T01:00:00Z'},{competitors:fs,status:{period:3,clock:300}},[null,null]);
  expect(m.performance[core.key(match.names[0])].wins).toBe(before);expect(m.performance[core.key(match.names[0])].statsGap).toBe(true);expect(forecastFight(m,match,match.date).probability).toBeNull();
 });
 it('rejects missing total-strike measurements and impossible landed/attempted counters',()=>{
  const core=createFighterInference(model),stats:Record<string,number>={sigStrikesLanded:3,sigStrikesAttempted:5,takedownsLanded:3,takedownsAttempted:2,totalStrikesLanded:5,totalStrikesAttempted:10};
  const packet=(s:Record<string,number>)=>({splits:{categories:[{stats:Object.entries(s).map(([name,value])=>({name,value}))}]}});
  expect(core.boutStats(packet(stats))).toBeNull();stats.takedownsAttempted=4;expect(core.boutStats(packet(stats))).toHaveLength(16);delete stats.totalStrikesLanded;expect(core.boutStats(packet(stats))).toBeNull();
 });
});
const at=Date.parse('2026-11-11T01:00:00Z');
function capture():StoredCapture{
 const estimates=match.names.map((participant,i)=>({id:`ufc:600001:600002:${i}`,sport:'UFC',eventId:'600001:600002',participant,selection:String(i),market:'moneyline',line:null,startsAt:match.date,pModel:i?.4:.6,pPush:0,modelVersion:'active',passReasons:['No verified sportsbook price is attached.'],shadowForecast:{modelVersion:'shadow',pModel:i?.3:.7}}as Candidate));
 const event={id:'provider',sport_key:'mma_mixed_martial_arts',home_team:match.names[0],away_team:match.names[1],commence_time:match.date,bookmakers:[{key:'book',title:'Book',last_update:'2026-11-11T00:59:59Z',markets:[{key:'h2h',outcomes:match.names.map((name,i)=>({name,price:i?-120:100}))}]}]};
 return {id:'a'.repeat(64),created_at:'2026-11-11T01:00:01Z',report:buildCapture('UFC',estimates,[event],'2026-11-11T01:00:00Z','2026-11-10T23:41:00Z',at)};
}
it('keeps stale venue evidence visibly historical and uses its frozen probability',()=>{
 const row=capture(),facts=capturedFightEvidence(row,match.eventId,match.fightId,at+30*60000);
 expect(facts).toHaveLength(2);const value=JSON.parse(facts[0].value);expect(value.status).toContain('stale');expect(value.frozenModelProbability).toBe(.6);expect(value.captureId).toBe(row.id);
 expect(capturedFightEvidence(undefined,match.eventId,match.fightId)[0].value).toContain('No matched');
});
it('freezes UFC shadow forecasts separately and never adds them to primary cohort totals',()=>{
 const r=evaluateCrossSport([capture()],[]);expect(r.coverage.primary_singles).toBe(2);
 const shadow=r.shadow_models.shadow as {coverage:{primary_singles:number;pending:number}};expect(shadow.coverage).toMatchObject({primary_singles:2,pending:2});
});
