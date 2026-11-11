import {readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import vm from 'node:vm';
import {createFighterInference} from '@/lib/ufc/inference.generated';
import {forecastFight,type FighterModel,type FighterMatch} from '@/lib/ufc/model';
import {commonOutcomes} from '@/lib/ufc/outcomes';
const json=(path:string)=>JSON.parse(readFileSync(path,'utf8'));
const model=json('public/ufc-assets/fighter-model.json') as FighterModel;
const core=createFighterInference(model);
const winnerFixtures=json('../integrations/onlyfights/research-artifacts/inference-fixtures.json');
const featureFixtures=json('../integrations/onlyfights/research-artifacts/feature-fixtures.json');
const heads=json('../integrations/onlyfights/research-artifacts/head-fixtures.json');
const states=Object.values(model.performance).filter(s=>s.statBouts>=10&&!s.statsGap&&s.lastStats===s.lastResult);
const match:FighterMatch={eventId:'1',fightId:'2',date:'2026-11-15T22:00:00Z',names:[states[0].name,states[1].name],rounds:3,weight:170,women:false};
describe('shared UFC inference',()=>{
 it('preserves joint common-method mass and symmetry without treating conditional heads as joint accuracy',()=>{
  const x=winnerFixtures[0].x as number[],reverse=x.map((v,i)=>i<model.ownFeatureCount?-v:v),p=core.winner(x);
  const a=commonOutcomes(model,x,p,3)!,b=commonOutcomes(model,reverse,1-p,3)!;
  expect(a.joint.flat().reduce((s,r)=>s+r.probability,0)).toBeCloseTo(1,12);
  expect(a.joint[0].reduce((s,r)=>s+r.probability,0)).toBeCloseTo(p,12);
  expect(a.joint[0]).toEqual(b.joint[1]);expect(a.duration).toEqual(b.duration);
  expect(a.duration?.map(r=>r.line)).toEqual([1.5,2.5]);
 });
 it('withholds a contradictory duration curve instead of quoting impossible nested-event probabilities',()=>{
  const x=winnerFixtures[0].x as number[],m=structuredClone(model);
  m.totals={kind:'trees',init:[0],rate:1,temperature:1,trees:[[{l:[1,-1,-1],r:[2,-1,-1],f:[x.length,-2,-2],t:[2,0,0],v:[0,-1,1]}]]};
  expect(createFighterInference(m).duration(x,3)).toBeNull();
 });
 it('applies archived non-decisive exclusions while preserving every imported model weight',()=>{
  const original=json('../integrations/onlyfights/public/fighter-model.json');
  for(const head of ['winner','method','round','totals'])expect(model[head]).toEqual(original[head]);
  const audit=json('lib/ufc/artifacts/diagnostics.json');expect(audit.historyWarnings.length).toBeGreaterThan(0);
  for(const row of audit.historyWarnings)if(model.performance[row.key])expect(model.performance[row.key].statsGap).toBe(true);
 });
 it('reproduces Python winner and all conditional-head fixtures',()=>{
  for(const f of winnerFixtures)expect(core.winner(f.x)).toBeCloseTo(f.winner,10);
  for(const [head,rows] of Object.entries(heads))for(const f of rows as {x:number[];p:number[]}[]){const p=core.distribution(model[head],f.x);p.forEach((v:number,i:number)=>expect(v).toBeCloseTo(f.p[i],8))}
 });
 it('reproduces historical feature snapshots without reading future fighter state',()=>{
  for(const f of featureFixtures){const features=core.features(f.state,f.date);expect(features.length).toBe(f.features.length);features.forEach((v:number,i:number)=>expect(v).toBeCloseTo(f.features[i],9))}
 });
 it('keeps browser and server probabilities identical and symmetric',()=>{
  const context=vm.createContext({window:{}});vm.runInContext(readFileSync('public/ufc-assets/model-core.js','utf8'),context);
  const browser=context.window.SlideFighterModel.create(model);
  for(const f of winnerFixtures){expect(browser.winner(f.x)).toBe(core.winner(f.x));const reverse=f.x.map((v:number,i:number)=>i<model.ownFeatureCount?-v:v);expect(core.winner(f.x)+core.winner(reverse)).toBeCloseTo(1,12)}
 });
 it('withholds historical leakage, incomplete histories, and missing fighters',()=>{
  expect(forecastFight(model,{...match,date:'2026-10-01T22:00:00Z'},match.date).reason).toContain('Historical');
  expect(forecastFight(model,{...match,names:['Unmatched Fighter',match.names[1]]},match.date).probability).toBeNull();
  const modified=structuredClone(model);modified.performance[core.key(match.names[0])].statsGap=true;
  expect(forecastFight(modified,match,match.date).reason).toContain('incomplete');
 });
 it('reports signed sensitivities as noncausal evidence without changing the model',()=>{
  const out=forecastFight(model,match,match.date);expect(out.reason).toBe('ready');expect(out.probability).toBeGreaterThan(0);expect(out.probability).toBeLessThan(1);
  expect(out.drivers.length).toBeGreaterThan(0);expect(out.drivers.every(d=>d.direction===(d.percentagePoints>0?'supports':'opposes'))).toBe(true);
  expect(out.evidence.facts.some(f=>f.value.includes('not a causal effect'))).toBe(true);
  for(const d of out.drivers){const fact=out.evidence.facts.find(f=>f.label.endsWith(': '+d.label))!;
   expect(fact.value).toContain(`Neutralizing this feature alone ${d.direction==='supports'?'lowers':'raises'} ${match.names[0]}'s`);
  }
  expect(out.evidence.facts.some(f=>f.value.includes('not untouched prospective'))).toBe(true);
 });
});
