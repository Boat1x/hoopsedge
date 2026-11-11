import {priceResearch,portfolioRisk} from './math';
import type {Candidate} from './types';
import type {AnalysisEvidence,EvidenceFact} from '../analysis/types';
export interface ResearchRequest {candidateId:string;shift:number;bankroll:number;positions:{id:string;stake:number}[]}
function modelEvidence(context:string|undefined):EvidenceFact[]{
 if(!context)return [{id:'Q6',label:'Recorded model inputs and assumptions',value:'Detailed inputs unavailable in this packet; do not infer model drivers.'}];
 // UFC already supplies individually supported facts. Lift them into the actual
 // citation namespace rather than embedding unusable IDs inside a JSON string.
 try{
  const parsed=JSON.parse(context);
  if(Array.isArray(parsed.facts)&&parsed.facts.length>0&&parsed.facts.length<=20&&parsed.facts.every((f:EvidenceFact)=>f&&typeof f.label==='string'&&typeof f.value==='string')){
   const facts=parsed.facts.map((f:EvidenceFact,i:number)=>({id:`M${i+1}`,label:f.label,value:f.value}));
   if(Array.isArray(parsed.limitations)&&parsed.limitations.every((s:unknown)=>typeof s==='string'))facts.push({id:'Q6',label:'Recorded model limitations',value:parsed.limitations.join(' ')});
   return facts;
  }
 }catch{/* Non-JSON context remains a single explicitly citable fact. */}
 return [{id:'Q6',label:'Recorded model inputs and assumptions',value:context}];
}
export function researchTools(candidates:Candidate[],request:ResearchRequest){
 const selected=candidates.find(c=>c.id===request.candidateId);if(!selected)throw Error('Selection is unavailable in the current snapshot.');
 if(!Number.isFinite(request.shift)||Math.abs(request.shift)>.15||!Number.isFinite(request.bankroll)||request.bankroll<=0||request.bankroll>1e9||request.positions.length>40)throw Error('Invalid scenario limits.');
 const positions=request.positions.map(row=>{const c=candidates.find(c=>c.id===row.id);if(!c||!Number.isFinite(row.stake)||row.stake<0||row.stake>1e7)throw Error('Portfolio selection is unavailable.');return {...c,stake:row.stake,probability:c.pModel,push:c.pPush};});
 const baseline=priceResearch(selected.pModel,selected.pPush,selected.price),scenario=priceResearch(selected.pModel,selected.pPush,selected.price,request.shift),risk=portfolioRisk(positions,request.bankroll);
 const tools=[{name:'price_selection',input:{candidateId:selected.id,predictionId:selected.predictionId},output:{baseline,sameBookNoVig:selected.pMarket,quoteTime:selected.quotedAt,passReasons:selected.passReasons}},
  {name:'probability_stress',input:{shiftPercentagePoints:request.shift*100},output:{scenario,assumption:'User-imposed probability shift, not a model refit or causal injury/minutes adjustment.'}},
  {name:'portfolio_exposure',input:{bankroll:request.bankroll,positions:request.positions},output:risk}];
 const evidence:AnalysisEvidence={sport:selected.sport,title:selected.label,modelVersion:selected.modelVersion,asOf:selected.asOf,source:selected.source,
 facts:[{id:'Q1',label:'Frozen selection',value:JSON.stringify({event:selected.event,selection:selected.label,book:selected.book,line:selected.line,predictionId:selected.predictionId,asOf:selected.asOf})},
 {id:'Q2',label:'Price tool',value:JSON.stringify(tools[0].output)},
 {id:'Q3',label:'Scenario tool',value:JSON.stringify({input:tools[1].input,output:tools[1].output})},
 {id:'Q4',label:'Portfolio tool',value:JSON.stringify(risk)},
 ...modelEvidence(selected.modelContext),
 {id:'Q5',label:'Validation and uncertainty',value:'Research only; prospective profitability is unestablished. Monte Carlo sampling intervals do not measure model error. No real orders or sportsbook fills. Missing prices and uncertainty estimates remain unavailable.'}],
 limitations:['Probability stress is a hypothetical assumption, not causal prediction.','No validated stake recommendation.','Portfolio stress applies no independence or diversification credit.']};
 return {selected,tools,evidence};
}
