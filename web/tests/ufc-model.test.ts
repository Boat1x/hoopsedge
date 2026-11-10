import {readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import vm from 'node:vm';
import {createFighterInference} from '@/lib/ufc/inference.generated';
import {forecastFight,type FighterModel,type FighterMatch} from '@/lib/ufc/model';
const json=(path:string)=>JSON.parse(readFileSync(path,'utf8'));
const model=json('public/ufc-assets/fighter-model.json') as FighterModel;
const core=createFighterInference(model);
const winnerFixtures=json('../integrations/onlyfights/research-artifacts/inference-fixtures.json');
const featureFixtures=json('../integrations/onlyfights/research-artifacts/feature-fixtures.json');
const heads=json('../integrations/onlyfights/research-artifacts/head-fixtures.json');
const states=Object.values(model.performance).filter(s=>s.statBouts>=10&&!s.statsGap&&s.lastStats===s.lastResult);
const match:FighterMatch={eventId:'1',fightId:'2',date:'2026-11-15T22:00:00Z',names:[states[0].name,states[1].name],rounds:3,weight:170,women:false};
describe('shared UFC inference',()=>{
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
  expect(out.evidence.facts.some(f=>f.value.includes('not untouched prospective'))).toBe(true);
 });
});
