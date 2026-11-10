import { createFighterInference } from './inference.generated';
import type { AnalysisEvidence } from '../analysis/types';

export interface FighterState {
  name: string; statBouts: number; statsMinutes: number; lastStats: string | null; lastResult: string | null; statsGap?: boolean;
  totals: number[]; opponentTotals: number[]; resultCount: number; [key:string]: unknown;
}
export interface FighterModel {
  version: string; trainedAt: string; performanceCutoff: string; ownFeatureCount: number;
  training: {cutoff:string}; features: {key:string;label:string;group:string}[];
  performance: Record<string,FighterState>; winner: {test:{n:number;accuracy:number;brier:number;logLoss:number;start:string;end:string}};
  [key:string]: unknown;
}
export interface FighterMatch { eventId:string; fightId:string; date:string; names:[string,string]; rounds:3|5; weight:number; women:boolean }
export interface FighterDriver {label:string;direction:'supports'|'opposes';percentagePoints:number}
export interface FighterForecast {probability:number|null;reason:string;sample:number;drivers:FighterDriver[];evidence:AnalysisEvidence}
export function forecastFight(model:FighterModel,match:FighterMatch,checkedAt:string):FighterForecast {
  const core=createFighterInference(model),a=model.performance[core.key(match.names[0])],b=model.performance[core.key(match.names[1])];
  const facts:AnalysisEvidence['facts']=[],add=(label:string,value:string)=>facts.push({id:`E${facts.length+1}`,label,value});
  const day=match.date.slice(0,10),sample=Math.min(a?.statBouts??0,b?.statBouts??0);
  let reason='ready',probability:number|null=null;const drivers:FighterDriver[]=[];
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(match.date))||![3,5].includes(match.rounds)||!Number.isFinite(match.weight)||match.weight<100||match.weight>300)reason='Fight date or format is unavailable.';
  else if(day<=model.training.cutoff||[a,b].some(s=>s&&(String(s.lastResult??'')>=day||String(s.lastStats??'')>=day)))reason='Historical pre-fight snapshot unavailable. Current fighter state contains later information.';
  else if(!a||!b||sample<2)reason='Not enough detailed UFC history. Both fighters need at least two detailed prior bouts.';
  else if([a,b].some(s=>s.statsGap||!s.lastStats||!s.lastResult||s.lastStats<s.lastResult))reason='Recent fight statistics are incomplete. Forecast withheld.';
  else {
    const fa:number[]=core.features(a,match.date),fb:number[]=core.features(b,match.date);
    const x=[...fa.map((v,i)=>v-fb[i]),...fa.map((v,i)=>(v+fb[i])/2),match.rounds,match.weight,Number(match.women)];
    if(fa.length!==model.ownFeatureCount||fb.length!==fa.length||x.some(v=>!Number.isFinite(v)))reason='Fighter features failed validation.';
    else{
      probability=core.winner(x);
      for(let j=0;j<model.ownFeatureCount;j++){
        const neutral=x.slice();neutral[j]=0;
        const delta=(probability!-core.winner(neutral))*100;
        if(Math.abs(delta)>.05)drivers.push({label:model.features[j].label,direction:delta>0?'supports':'opposes',percentagePoints:delta});
      }
      drivers.sort((a,b)=>Math.abs(b.percentagePoints)-Math.abs(a.percentagePoints));
    }
  }
  add('Matchup',`${match.names[0]} versus ${match.names[1]}; ${match.rounds} scheduled rounds, ${match.weight} lb. Event ${match.eventId}, fight ${match.fightId}.`);
  add('Winner forecast',probability==null?reason:`${match.names[0]} ${(probability*100).toFixed(1)}%; ${match.names[1]} ${((1-probability)*100).toFixed(1)}%. No sportsbook prices enter the winner model.`);
  for(const [i,s] of [a,b].entries()){
    if(!s){add(`${match.names[i]} history`,'No matched fighter history.');continue;}
    const rates=core.measured(s,match.date);
    add(`${match.names[i]} recorded performance`,`${s.statBouts} detailed prior bouts; ${s.statsMinutes.toFixed(1)} recorded minutes; detailed stats through ${s.lastStats??'unknown'}, latest result ${s.lastResult??'unknown'}. Significant strikes landed/minute ${rates?.output?.toFixed(2)??'unknown'}, absorbed/minute ${rates?.absorbed?.toFixed(2)??'unknown'}; takedowns per 15 minutes ${rates?.takedowns?.toFixed(2)??'unknown'}. These are observed rates, not the shrunk model inputs.`);
  }
  const selected=[...drivers.filter(d=>d.direction==='supports').slice(0,3),...drivers.filter(d=>d.direction==='opposes').slice(0,3)];
  for(const d of selected)add(`${d.direction==='supports'?'Supports':'Cuts against'} ${match.names[0]}: ${d.label}`,`Neutralizing this fighter-difference feature alone changes the calibrated winner probability by ${(-d.percentagePoints).toFixed(2)} percentage points. Local model sensitivity, not a causal effect; correlated features mean contributions do not sum to the forecast.`);
  const t=model.winner.test;
  add('Model evaluation',`${t.n} later bouts (${t.start} to ${t.end}); accuracy ${(t.accuracy*100).toFixed(1)}%, Brier ${t.brier.toFixed(4)}, log loss ${t.logLoss.toFixed(4)}. Development holdout rerun after removing a retrospective availability feature, not untouched prospective validation. No betting profitability established.`);
  const limitations=['Injuries, weight cuts, camp changes and unreported health are not verified.','Historical height and reach are available-profile measurements, not guaranteed fight-day snapshots.','Feature sensitivities describe associations, not causal effects or independent contributions.','Thin history and stale performance can make estimates unreliable.','Winner, method, round and combined ticket performance are different tasks; no validated joint parlay hit rate or current market edge is supplied.'];
  add('Limits and uncertainty',limitations.join(' '));
  return {probability,reason,sample,drivers:selected,evidence:{sport:'UFC',title:`${match.names[0]} vs ${match.names[1]}`,modelVersion:model.version,asOf:checkedAt,source:`UFCStats historical performance; ESPN completed-bout updates. Snapshot through ${model.performanceCutoff}; weights trained ${model.trainedAt}.`,facts,limitations}};
}
