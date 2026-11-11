import { createFighterInference } from './inference.generated';
import type { AnalysisEvidence } from '../analysis/types';
import {ufcDiagnostics,type UfcDiagnostics} from './diagnostics';
import {commonOutcomes} from './outcomes';
import evaluation from './artifacts/evaluation.json';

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
export interface FighterForecast {probability:number|null;reason:string;sample:number;drivers:FighterDriver[];diagnostics:UfcDiagnostics|null;evidence:AnalysisEvidence}
export function forecastFight(model:FighterModel,match:FighterMatch,checkedAt:string):FighterForecast {
  const core=createFighterInference(model),a=model.performance[core.key(match.names[0])],b=model.performance[core.key(match.names[1])];
  const facts:AnalysisEvidence['facts']=[],add=(label:string,value:string)=>facts.push({id:`E${facts.length+1}`,label,value});
  const day=match.date.slice(0,10),sample=Math.min(a?.statBouts??0,b?.statBouts??0);
  let reason='ready',probability:number|null=null,diagnostics:UfcDiagnostics|null=null,outcomes:ReturnType<typeof commonOutcomes>=null;const drivers:FighterDriver[]=[];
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
      diagnostics=ufcDiagnostics(model,match,x,[a,b]);
      outcomes=commonOutcomes(model,x,probability!,match.rounds);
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
  for(const d of selected)add(`${d.direction==='supports'?'Supports':'Cuts against'} ${match.names[0]}: ${d.label}`,`The observed fighter difference ${d.direction==='supports'?'supports':'opposes'} ${match.names[0]} relative to a zero difference. Neutralizing this feature alone ${d.direction==='supports'?'lowers':'raises'} ${match.names[0]}'s calibrated winner probability by ${Math.abs(d.percentagePoints).toFixed(2)} percentage points and ${d.direction==='supports'?'raises':'lowers'} ${match.names[1]}'s probability. Neutralization removes this feature's recorded support or opposition; it is not the effect of the observed feature. Local model sensitivity, not a causal effect; correlated features mean contributions do not sum to the forecast.`);
  const t=model.winner.test;
  add('Model evaluation',`${t.n} later bouts (${t.start} to ${t.end}); accuracy ${(t.accuracy*100).toFixed(1)}%, Brier ${t.brier.toFixed(4)}, log loss ${t.logLoss.toFixed(4)}. Development holdout rerun after removing a retrospective availability feature, not untouched prospective validation. No betting profitability established.`);
  if(diagnostics){
    const d=diagnostics,s=d.stability;
    add('Parameter stability, not calibrated outcome confidence',s?`Central 80% fit-stability range for ${match.names[0]}: ${(s.range[0]*100).toFixed(1)}%–${(s.range[1]*100).toFixed(1)}% across ${s.replicates} event-date bootstrap fits and calibrations. ${probability!>=s.range[0]&&probability!<=s.range[1]?'The range contains the active point estimate; it is not wholly above or below it.':probability!<s.range[0]?'The entire range lies above the active point estimate.':'The entire range lies below the active point estimate.'} ${s.meaning}`:'Diagnostic artifact does not match the active parameters; no stability range is available.');
    add('Input support and missing measurements',d.history.map(h=>`${h.name}: ${h.bouts} detailed bouts; ${h.daysSinceResult??'unknown'} days since latest result; missing measurements: ${h.missingMeasurements.join(', ')||'none'}.`).join(' ')+` ${d.unusualInputs.length} inputs outside the central 99% training reference: ${d.unusualInputs.slice(0,8).map(r=>`${r.label} ${r.value.toFixed(3)} (reference ${r.reference.map(v=>v.toFixed(3)).join(' to ')})`).join('; ')||'none'}. Elapsed days alone do not establish stale history. The latest recorded result has matching detailed statistics; missing recent statistics would withhold this forecast. Input-range flags are support warnings, not calibrated error estimates or automatic probability adjustments. Missing measurements use model defaults.`);
    if(d.challenger)add('Unpromoted shadow challenger',`${d.challenger.version}: ${match.names[0]} ${(d.challenger.probability*100).toFixed(1)}%. Recency-weighted challenger is for comparison only; it does not replace the active forecast or establish a market edge.`);
    add('Rebuilt chronological model comparison',`${d.evaluation.bouts} eligible bouts through ${d.evaluation.sourceEnd}. Recency challenger minus annual uniform baseline log loss ${d.evaluation.logLossDelta.toFixed(5)}, event-date bootstrap 95% interval [${d.evaluation.dateBlock95.map(x=>x.toFixed(5)).join(', ')}]. ${d.evaluation.decision}. Reused development history, not independent prospective validation; historical bookmaker odds are unavailable.`);
  }
  if(outcomes){
    add('Experimental common-outcome forecasts',outcomes.joint.map((rows,i)=>`${match.names[i]} wins by ${rows.map(r=>`${r.method} ${(r.probability*100).toFixed(1)}%`).join(', ')}.`).join(' ')+` Joint winner/method is conditional on KO/TKO, submission or decision. DQ/no-contest and venue settlement are outside this model. Separate duration model: ${outcomes.duration?.map(r=>`over ${r.line} rounds ${(r.over*100).toFixed(1)}%`).join('; ')??'withheld because probability consistency check failed'}. Duration is not derived from method probabilities. No executable prop price or validated joint parlay probability.`);
    const audit=evaluation.frozenHeadAudit;
    add('Method, round and duration development audit',`${audit.winnerMethod.n} common decisive outcomes: joint winner/method log loss ${audit.winnerMethod.logLoss.toFixed(4)}; joint winner/method/finishing-round log loss ${audit.winnerMethodRoundJoint.logLoss.toFixed(4)}, including terminal decisions. ${audit.winnerMethod.excludedOtherMethods} other methods excluded. Separate duration model: ${audit.duration.bouts} bouts, ${audit.duration.linePredictions} line predictions, bout-weighted Brier ${audit.duration.boutWeightedBrier.toFixed(4)} and log loss ${audit.duration.boutWeightedLogLoss.toFixed(4)}. ${audit.duration.nonmonotoneBouts} contradictory duration curves in the evaluated sample. These are reused development diagnostics, conditional on supported outcomes; no bookmaker settlement or prospective betting return is validated.`);
  }
  const limitations=['Injuries, weight cuts, camp changes and unreported health are not verified.','Historical height and reach are available-profile measurements, not guaranteed fight-day snapshots.','Feature sensitivities describe associations, not causal effects or independent contributions.','Thin history and missing measurements can make estimates unreliable. Elapsed time since a fight does not by itself establish stale performance.','Winner, method, round and combined ticket performance are different tasks; no validated joint parlay hit rate or current market edge is supplied.'];
  add('Limits and uncertainty',limitations.join(' '));
  return {probability,reason,sample,drivers:selected,diagnostics,evidence:{sport:'UFC',title:`${match.names[0]} vs ${match.names[1]}`,modelVersion:model.version,asOf:checkedAt,source:`UFCStats historical performance; ESPN completed-bout updates. Snapshot through ${model.performanceCutoff}; weights trained ${model.trainedAt}.`,facts,limitations}};
}
