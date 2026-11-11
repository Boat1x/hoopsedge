import type {AnalysisEvidence,GroundedAnalysis,ExplainedClaim} from '../analysis/types';
/** Pure rendering of server-authored tool facts. Never accepts generated prose. */
export function computedUfcSummary(evidence:AnalysisEvidence,reason:GroundedAnalysis['status'],question=''):GroundedAnalysis{
 const summary:ExplainedClaim[]=[],counterpoints:ExplainedClaim[]=[];
 const add=(id:string,text:string,target=summary)=>target.push({text,evidenceIds:[id]});
 const percent=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)?`${(x*100).toFixed(1)}%`:'unavailable';
 const price=evidence.facts.find(f=>f.id==='Q2'&&f.label==='Price tool');
 if(price)try{
  const p=JSON.parse(price.value);
  add(price.id,`Recorded model probability: ${percent(p.baseline?.decisive)}. Break-even probability at the recorded quote: ${percent(p.baseline?.breakEven)}. Model EV before costs: ${percent(p.baseline?.ev)} per unit. Same-book power no-vig probability: ${percent(p.sameBookNoVig)}.`);
  if(Array.isArray(p.passReasons)&&p.passReasons.length)add(price.id,`Price/input checks: ${p.passReasons.join(' ')}`,counterpoints);
 }catch{}
 const scenario=evidence.facts.find(f=>f.id==='Q3'&&f.label==='Scenario tool');
 if(scenario)try{const p=JSON.parse(scenario.value);if(typeof p.input?.shiftPercentagePoints==='number')add(scenario.id,`Under the hypothetical ${p.input.shiftPercentagePoints.toFixed(1)} percentage-point shift, probability is ${percent(p.output?.scenario?.decisive)} and model EV before costs is ${percent(p.output?.scenario?.ev)} per unit. This is a user assumption, not a refit or causal adjustment.`);}catch{}
 const portfolio=evidence.facts.find(f=>f.id==='Q4'&&f.label==='Portfolio tool');
 if(portfolio)try{const p=JSON.parse(portfolio.value);if(typeof p.bankrollShare==='number')add(portfolio.id,`Worksheet exposure: ${percent(p.bankrollShare)} of the research bankroll. The all-loss stress assumes the full paper stake is lost; no diversification credit is used.`);}catch{}
 const forward=evidence.facts.find(f=>f.id==='F1'&&f.label==='Registered forward test');
 if(forward)try{const p=JSON.parse(forward.value);add(forward.id,`Registered forward record: ${p.uniqueBouts} unique bouts, ${p.scoredBouts} scored. This bout's frozen action: ${p.decision?.action??'not yet captured'}. Closing status: ${p.decision?.close?.status??'unavailable'}. These are paper observations; profitability is unestablished.`);}catch{add(forward.id,forward.value,counterpoints);}
 const labels=['Winner forecast','Parameter stability, not calibrated outcome confidence'];
 if(/method|round|finish|duration|total/i.test(question))labels.push('Experimental common-outcome forecasts');
 else if(/challenger|recency|shadow|comparison/i.test(question))labels.push('Unpromoted shadow challenger','Rebuilt chronological model comparison');
 else labels.push('Input support and missing measurements');
 for(const label of labels){const f=evidence.facts.find(f=>f.label===label);if(f)add(f.id,`${f.label}: ${f.value}`);}
 for(const label of ['Validation and uncertainty','Limits and uncertainty','Recorded model limitations']){const f=evidence.facts.find(f=>f.label===label);if(f)add(f.id,f.value,counterpoints);}
 return {status:'computed',summary,counterpoints,evidence,fallbackReason:reason==='computed'?'unavailable':reason,review:{status:'unavailable',omitted:0}};
}
