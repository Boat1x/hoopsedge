import {expect,it} from 'vitest';
import {reviewSelection,type BlindPick} from '../lib/ufc/pick-review';
import type {Candidate} from '../lib/quant/types';
import {performanceQuality} from '../lib/ufc/performance-quality';

const now=Date.parse('2026-11-15T12:00:00Z');
const pick:BlindPick={fightId:'200',athleteId:'1',opponentId:'2',method:null,round:null,lock:false};
const forecast={probability:.8,sample:8,reason:'ready',fighterIds:['1','2'],match:{eventId:'100',fightId:'200',names:['Alpha','Beta'] as [string,string]},quality:[performanceQuality(undefined),performanceQuality(undefined)]};
const offer=(changes:Partial<Candidate>={}):Candidate=>({id:'ufc:100:200:0:capture:source:book:book',sport:'UFC',eventId:'100:200',event:'Alpha vs Beta',participant:'Alpha',participantId:'1',label:'Alpha to win',market:'moneyline',selection:'0',line:null,book:'Book',price:150,quotedAt:new Date(now-10_000).toISOString(),startsAt:new Date(now+3600_000).toISOString(),modelVersion:'frozen-v1',predictionId:'frozen-capture',asOf:new Date(now-5_000).toISOString(),pModel:.3,pMarket:.4,pPush:0,samplingInterval:null,passReasons:[],source:'retained quote',...changes});

it('uses the captured probability for market arithmetic even when the current model moved',()=>{
 const result=reviewSelection(pick,forecast,[offer()],now);
 expect(result.probability).toBe(.8);
 expect(result.edge).toBeCloseTo(-.1);
 expect(result.marketComparison).toMatchObject({probability:.3,ev:-.25,modelVersion:'frozen-v1',predictionId:'frozen-capture'});
 expect(result.underdogValue).toBe(false);
 const reverse=reviewSelection(pick,{...forecast,probability:.3},[offer({pModel:.6})],now);
 expect(reverse.edge).toBeCloseTo(.2);
 expect(reverse.marketComparison?.ev).toBeCloseTo(.5);
 expect(reverse.underdogValue).toBe(true);
});

it('does not equate a fresh price with supported model evidence',()=>{
 for(const changes of [{passReasons:['Changed inputs invalidate this forecast.']},{pModel:null},{pModel:NaN},{pPush:.1},{asOf:'invalid'},{asOf:new Date(now+2000).toISOString()},{predictionId:''},{quotedAt:new Date(now-1200_001).toISOString()}] as Partial<Candidate>[]){
  const result=reviewSelection(pick,forecast,[offer(changes)],now);
  expect(result.edge).toBeNull();expect(result.marketComparison).toBeNull();expect(result.underdogValue).toBe(false);
 }
 const result=reviewSelection(pick,{...forecast,probability:null,reason:'Recent statistics are incomplete.'},[offer({pModel:.8})],now);
 expect(result.marketComparison).toBeNull();expect(result.underdogValue).toBe(false);
});

it('requires the exact event, fighter side and two-way moneyline contract',()=>{
 for(const changes of [{eventId:'other:200'},{participantId:'2'},{selection:'1'},{market:'round'},{line:1.5},{sport:'NHL'}] as Partial<Candidate>[]){
  const result=reviewSelection(pick,forecast,[offer(changes)],now);
  expect(result.price).toBeNull();expect(result.edge).toBeNull();
 }
 expect(()=>reviewSelection({...pick,fightId:'201'},forecast,[offer()],now)).toThrow('matchup changed');
});
