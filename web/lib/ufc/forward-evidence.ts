import type {EvidenceFact} from '../analysis/types';
import type {evaluateUfcForward} from '../quant/ufc-forward';
export function ufcForwardEvidence(report:unknown,eventId:string):EvidenceFact{
 const r=report as ReturnType<typeof evaluateUfcForward>|null;
 if(!r||r.schema!=='ufc-forward-paper-v1')return {id:'F1',label:'Registered forward test',value:'No registered forward report is available. Do not infer a paper selection, closing-line value or demonstrated profitability.'};
 const d=r.decisions.find(d=>d.eventId===eventId);
 return {id:'F1',label:'Registered forward test',value:JSON.stringify({checkedAt:r.computedAt,policy:r.policy.version,uniqueBouts:r.coverage.bouts,scoredBouts:r.coverage.scored,decision:d?{entryAt:d.entryAt,action:d.action,selection:d.selection,book:d.book,price:d.price,reasons:d.reasons,status:d.status,netUnits:d.netUnits,close:d.close,paperClose:d.paperClose}:null,closingMeaning:r.closing.meaning,limitations:['One frozen decision per bout; results cannot choose entries.','Paper prices are recorded observations, not executable offers or fills.','No prospective profitability has been established.']})};
}
