import 'server-only';
import {readReports,type Store} from './store';
import type {StoredCapture} from '../quant/capture';
import {collectFinalResults} from '../quant/settlement';
import {evaluateCrossSport,type FinalResult} from '../quant/performance';
import {evaluateUfcForward} from '../quant/ufc-forward';
export async function publishUfcEvaluation(store:Store){
 const [captures,settled]=await Promise.all([readReports(store,'capture') as Promise<StoredCapture[]>,readReports(store,'settlement')]);
 const results:FinalResult[]=settled.map(r=>r.report);
 // Recheck the last seven days for corrections. Older unresolved bouts stay in
 // the queue; source/date request limits are explicit in collectFinalResults.
 const done=new Set(results.filter(r=>Date.now()-Date.parse(r.startsAt)>7*86400000).map(r=>r.eventId));
 const unique=new Map(captures.flatMap(r=>r.report.estimates).filter(c=>!done.has(c.eventId)).map(c=>[c.id,c]));
 const next=await collectFinalResults('UFC',[...unique.values()]);
 const signature=(r:FinalResult)=>JSON.stringify([r.eventId,r.startsAt,r.outcome,r.winnerAthleteId,r.winnerSelection]);
 const prior=new Set(results.map(signature));
 for(const report of next)if(!prior.has(signature(report)))await store('report',{kind:'settlement',sport:'ufc',report});
 const all=[...results,...next],forward=evaluateUfcForward(captures,all);
 const report={...evaluateCrossSport(captures,all),ufc_forward:forward};
 await store('report',{kind:'performance',sport:'ufc',report});
 return {coverage:forward.coverage,closing:forward.closing,paper:forward.paper};
}
