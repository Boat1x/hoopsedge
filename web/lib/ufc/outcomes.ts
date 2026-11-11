import {createFighterInference} from './inference.generated';
import type {FighterModel} from './model';

/** Experimental joint common-method probabilities. Rare outcomes/venue rules
 * remain outside this model, so these are not executable prop-market prices. */
export function commonOutcomes(model:FighterModel,x:number[],pWin:number,rounds:3|5){
 const core=createFighterInference(model),head=model.method as {classes:number[]};
 const reverse=x.map((v,i)=>i<model.ownFeatureCount?-v:v);
 const methods=['KO/TKO','Submission','Decision'];
 const joint=[x,reverse].map((features,side)=>{
  const p=core.distribution(model.method,features)as number[];
  return methods.map((method,i)=>({method,probability:(side?1-pWin:pWin)*p[head.classes.indexOf(i)]}));
 });
 const mass=joint.flat().reduce((sum,r)=>sum+r.probability,0);
 if(joint.flat().some(r=>!Number.isFinite(r.probability)||r.probability<0)||Math.abs(mass-1)>1e-9)return null;
 return {joint,duration:core.duration(x,rounds)as {line:number;over:number}[]|null};
}
