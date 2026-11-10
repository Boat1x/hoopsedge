import type { ResearchResult } from '../assistant/artifacts';
import type { AnalysisEvidence } from './types';
export function nbaEvidence(result: ResearchResult): AnalysisEvidence | null {
  if(!result.artifacts.length)return null;
  const cards=result.artifacts.slice(0,6),first=cards[0],facts:AnalysisEvidence['facts']=[];
  const add=(label:string,value:string)=>facts.push({id:`E${facts.length+1}`,label,value});
  for(const card of cards){
    add(card.title,card.facts.slice(0,10).map(f=>`${f.label}: ${f.value}`).join('; ').slice(0,3000));
    add(`${card.title} provenance`,`Run ${card.modelRun??'unavailable'}; quote snapshot ${card.quoteSnapshot??'unavailable'}; ${card.source}. ${(card.inputVerification??[]).join(' ')} ${card.assumptions.join(' ')}`.slice(0,2500));
  }
  add('Timestamp interpretation','The evidence as-of timestamp is when this analysis was requested, not when the model ran or the record was saved. Use the server-computed input-check timing stated in each provenance record. Present-day expiry does not establish that an input check was expired at the historical model run. Timing alone cannot verify injuries, lineups or source coverage.');
  const limitations=['Probabilities come from saved model simulations, not the language model.','Retrospective research does not establish live profitability or a validated recommendation.','No new injury, lineup, price, or causal explanation may be inferred beyond the evidence.','Correlated legs require same-run joint simulation; marginal probabilities cannot be multiplied to price a same-game ticket.'];
  add('Interpretation limits',limitations.join(' '));
  return {sport:'NBA',title:first.title,asOf:first.calculatedAt,modelVersion:first.modelVersion??'Recorded NBA model',source:'Saved Slide NBA research cards; model run and market snapshot retained per record.',facts,limitations};
}
