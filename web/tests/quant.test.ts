import {describe,it,expect} from 'vitest';
import {priceResearch,powerNoVig,portfolioRisk} from '../lib/quant/math';
import {validateRequest,reserveProxy} from '../lib/publisher/odds';
import {researchTools} from '../lib/quant/research';
describe('quant pricing',()=>{
 it('conditions probabilities and accounts for pushes in EV',()=>{const p=priceResearch(.6,.1,100)!;expect(p.win).toBeCloseTo(.54);expect(p.loss).toBeCloseTo(.36);expect(p.ev).toBeCloseTo(.18);expect(p.fairDecimal).toBeCloseTo(1/.6);});
 it('does not turn missing prices into a fabricated edge',()=>{expect(priceResearch(.6,0,null)?.ev).toBeNull();expect(priceResearch(null,0,110)).toBeNull();expect(priceResearch(.5,1,110)).toBeNull();expect(priceResearch(.5,-.1,110)).toBeNull();});
 it('preserves pair symmetry for power devig',()=>{expect(powerNoVig(-110,-110)).toBeCloseTo(.5);expect(powerNoVig(-180,160)!+powerNoVig(160,-180)!).toBeCloseTo(1);expect(powerNoVig(0,110)).toBeNull();});
 it('stresses explicit probability assumptions within the simplex',()=>{expect(priceResearch(.95,0,-200,.15)?.decisive).toBe(1);});
 it('does not grant correlation diversification credit',()=>{const rows=[{id:'a',sport:'NBA',event:'A at B',participant:'a',stake:10,price:100,probability:.6,push:0},{id:'b',sport:'NBA',event:'A at B',participant:'b',stake:20,price:100,probability:.6,push:0}];const risk=portfolioRisk(rows,1000);expect(risk.eventStressLoss).toBe(30);expect(risk.worstCaseLoss).toBe(30);expect(risk.estimatedProfit).toBeCloseTo(6);expect(()=>portfolioRisk([...rows,rows[0]],100)).toThrow('Duplicate');});
 it('cannot invent missing model selections for the LLM',()=>{expect(()=>researchTools([],{candidateId:'fake',shift:0,bankroll:1000,positions:[]})).toThrow('unavailable');});
});
describe('bounded publisher proxy',()=>{
 const body={path:'/sports/basketball_nba/odds',params:{markets:'h2h,totals',regions:'us'},scheduled_for:'2026-11-10T23:41:00Z'};
 const now=Date.parse('2026-11-11T00:00:00Z');
 it('allows the existing slot and rejects history/extra markets or credentials',()=>{expect(validateRequest(body,now).cost).toBe(2);expect(()=>validateRequest({...body,path:'/historical/sports/basketball_nba/odds'},now)).toThrow();expect(()=>validateRequest({...body,params:{apiKey:'secret'}},now)).toThrow();expect(()=>validateRequest({...body,scheduled_for:'2026-11-10T23:42:00Z'},now)).toThrow();});
 it('accepts the actual NBA model input request, including spreads used only for minutes',()=>{expect(validateRequest({...body,params:{markets:'h2h,spreads,totals',bookmakers:'draftkings,fanduel,betmgm,williamhill_us,betrivers,fanatics,hardrockbet,ballybet,betparx,bovada',oddsFormat:'american',includeLinks:'true',includeSids:'true',includeBetLimits:'true'}},now).cost).toBe(3);});
 it('retains failed-attempt reservations and enforces caps',()=>{const r=validateRequest(body,now);const state=reserveProxy({attempts:{}},r);expect(()=>reserveProxy(state,r)).toThrow('already');state.attempts.other={slot:r.scheduled_for,day:r.day,cost:98};expect(()=>reserveProxy(state,{...r,key:'new'})).toThrow('cap');});
});
