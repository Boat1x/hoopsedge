import artifacts from './artifacts/diagnostics.json';
import evaluation from './artifacts/evaluation.json';
import {createFighterInference} from './inference.generated';
import type {FighterModel,FighterMatch,FighterState} from './model';
export interface UfcDiagnostics {
 status:'available'|'artifact-mismatch';
 stability:{range:[number,number];replicates:number;meaning:string}|null;
 unusualInputs:{label:string;value:number;reference:[number,number]}[];
 history:{name:string;bouts:number;minutes:number;daysSinceResult:number|null;missingMeasurements:string[]}[];
 challenger:{version:string;probability:number;role:'shadow-only'}|null;
 evaluation:{sourceEnd:string;bouts:number;logLossDelta:number;dateBlock95:number[];decision:string};
}
// JSON bundlers may round numeric literals by a final ULP. Compare structure and
// numerical values, not serialization/key order; material parameter drift fails.
function sameParameters(a:unknown,b:unknown):boolean{
 if(typeof a==='number'&&typeof b==='number')return Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-12*Math.max(1,Math.abs(a),Math.abs(b));
 if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((v,i)=>sameParameters(v,b[i]));
 return a===b;
}
const quantile=(values:number[],q:number)=>{const sorted=[...values].sort((a,b)=>a-b),at=(sorted.length-1)*q,lo=Math.floor(at);return sorted[lo]+(sorted[Math.ceil(at)]-sorted[lo])*(at-lo)};
export function ufcDiagnostics(model:FighterModel,match:FighterMatch,x:number[],states:FighterState[]):UfcDiagnostics{
 const keys=['kind','coefficients','intercepts','mean','scale','slope']as const;
 const compatible=model.version===artifacts.baseModelVersion&&keys.every(k=>sameParameters((model.winner as Record<string,unknown>)[k],artifacts.baseParameters[k]));
 const history=states.map((s,i)=>{const p=(s.physical??{})as Record<string,unknown>;return {name:match.names[i],bouts:s.statBouts,minutes:s.statsMinutes,daysSinceResult:s.lastResult?Math.floor((Date.parse(match.date)-Date.parse(s.lastResult+'T00:00:00Z'))/86400000):null,missingMeasurements:['dob','reach','height'].filter(k=>p[k]==null)};});
 const [lower,upper]=artifacts.featureReference.bounds;
 const labels=[...model.features.map(f=>`${f.label} · fighter difference`),...model.features.map(f=>`${f.label} · matchup average`),'Scheduled rounds','Weight class','Women’s division'];
 const unusualInputs=compatible?x.flatMap((v,i)=>v<lower[i]||v>upper[i]?[{label:labels[i],value:v,reference:[lower[i],upper[i]]as[number,number]}]:[]):[];
 const samples=compatible?artifacts.bootstrap.models.map(winner=>createFighterInference({...model,winner}).winner(x) as number).filter(Number.isFinite):[];
 const challenger=compatible?{version:artifacts.challenger.version,probability:createFighterInference({...model,winner:artifacts.challenger.winner}).winner(x)as number,role:'shadow-only' as const}:null;
 return {status:compatible?'available':'artifact-mismatch',history,unusualInputs,challenger,
  stability:samples.length===artifacts.bootstrap.models.length&&samples.length>=20?{range:[quantile(samples,.1),quantile(samples,.9)],replicates:samples.length,meaning:artifacts.bootstrap.meaning}:null,
  evaluation:{sourceEnd:evaluation.sourceEnd,bouts:evaluation.pooled.production.n,logLossDelta:evaluation.pooled.paired.difference,dateBlock95:evaluation.pooled.paired.dateBlock95,decision:evaluation.decision}};
}
