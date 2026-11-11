import {decimalOdds} from './math';
import {contractKey,eligibleCapture,type StoredCapture,type CapturedOffer} from './capture';
export interface FinalResult {schema:'slide-final-result-v1';sport:'NHL'|'UFC';eventId:string;startsAt:string;winnerSelection:string;winnerAthleteId?:string;outcome?:'decisive'|'draw'|'no-contest';observedAt:string;sourceUrl:string;sourceSha256:string;sourceEvidence?:unknown}
/** First eligible record per venue contract. Repeated captures cannot select a winner retroactively. */
export function evaluateCrossSport(captures:StoredCapture[],results:FinalResult[]){
 const resultMap=new Map<string,FinalResult[]>();for(const r of results){const key=r.sport+':'+r.eventId;resultMap.set(key,[...(resultMap.get(key)??[]),r]);}
 const first=new Map<string,{row:StoredCapture;offer:CapturedOffer}>(),exclusions:Record<string,number>={};
 const exclude=(r:string)=>{exclusions[r]=(exclusions[r]??0)+1};
 for(const row of [...captures].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at)||a.id.localeCompare(b.id))){
  if(row.report?.schema!=='slide-market-capture-v1')continue;
  for(const offer of row.report.offers){if(!eligibleCapture(row,offer)){exclude('ineligible_at_durable_receipt');continue;}
   const key=contractKey(row,offer);if(first.has(key)){exclude('repeat_same_contract');continue;}first.set(key,{row,offer});}
 }
 const byVersion:Record<string,{n:number;pending:number;probabilities:Record<string,{brier:number;log_loss:number;calibration:unknown[]}>|null;paper_returns:{net_units:number;return_per_unit:number;max_drawdown_units:number}|null;events:number}>={};
 const groups=new Map<string,{p:number;market:number;result:number;profit:number;date:string;event:string}[]>();let pending=0;
 for(const {row,offer}of first.values()){
  const c=row.report.estimates.find(c=>c.id===offer.candidateId)!;
  const version=c.modelVersion;byVersion[version]??={n:0,pending:0,probabilities:null,paper_returns:null,events:0};
  // Conflicting final feeds remain unresolved; no arbitrary winner chosen.
  const finals=(resultMap.get(row.report.sport+':'+c.eventId)??[]).filter(r=>r.sport===row.report.sport&&r.eventId===c.eventId&&r.startsAt===c.startsAt&&Date.parse(r.observedAt)>=Date.parse(c.startsAt!)&&/^[a-f0-9]{64}$/.test(r.sourceSha256));
  const winners=new Set(finals.map(r=>r.winnerSelection));
  if(winners.size!==1){pending++;byVersion[version].pending++;if(winners.size>1)exclude('conflicting_official_result');continue;}
  const winner=[...winners][0];if(!row.report.estimates.some(e=>e.eventId===c.eventId&&e.selection===winner)){pending++;byVersion[version].pending++;continue;}
  const y=Number(c.selection===winner),dec=decimalOdds(offer.price)!;
  const q=1/dec,op=1/decimalOdds(offer.oppositePrice)!;
  const values=groups.get(version)??[];values.push({p:c.pModel!,market:q/(q+op),result:y,profit:y?dec-1:-1,date:c.startsAt!.slice(0,10),event:c.eventId});groups.set(version,values);
 }
 for(const [version,rows]of groups){
  const scores=(key:'p'|'market')=>({brier:rows.reduce((s,r)=>s+(r[key]-r.result)**2,0)/rows.length,log_loss:rows.reduce((s,r)=>{const p=Math.max(1e-8,Math.min(1-1e-8,r[key]));return s-(r.result*Math.log(p)+(1-r.result)*Math.log(1-p));},0)/rows.length,calibration:[]});
  const dates=new Map<string,number>();for(const r of rows)dates.set(r.date,(dates.get(r.date)??0)+r.profit);
  let equity=0,peak=0,dd=0;for(const [,v]of [...dates].sort()){equity+=v;peak=Math.max(peak,equity);dd=Math.max(dd,peak-equity);}
  Object.assign(byVersion[version],{n:rows.length,events:new Set(rows.map(r=>r.event)).size,probabilities:{model:scores('p'),proportional_no_vig:scores('market')},paper_returns:{net_units:equity,return_per_unit:equity/rows.length,max_drawdown_units:dd}});
 }
 const shadowModels:Record<string,unknown>={};
 const shadowVersions=new Set(captures.filter(r=>r.report.sport==='UFC').flatMap(r=>r.report.estimates.map(c=>c.shadowForecast?.modelVersion).filter((v):v is string=>!!v)));
 for(const version of shadowVersions){
  const shadowCaptures=captures.filter(r=>r.report.sport==='UFC').map(row=>{
   const estimates=row.report.estimates.filter(c=>c.shadowForecast?.modelVersion===version).map(c=>({...c,id:c.id+':shadow:'+version,modelVersion:version,pModel:c.shadowForecast!.pModel,shadowForecast:undefined}));
   const ids=new Set(estimates.map(c=>c.id));const offers=row.report.offers.map(o=>({...o,candidateId:o.candidateId+':shadow:'+version})).filter(o=>ids.has(o.candidateId));
   return {...row,report:{...row.report,estimates,offers}};
  });
  const shadow=evaluateCrossSport(shadowCaptures,results);
  shadowModels[version]={coverage:shadow.coverage,by_model_version:shadow.singles_by_model_version,status:'shadow-only; not a promoted strategy',comparison:'First eligible shadow captures may differ from the primary cohort. These are separate diagnostics, not a paired superiority test.'};
 }
 return {shadow_models:shadowModels,schema:'cross-sport-paper-v1',computed_at:new Date().toISOString(),coverage:{snapshot_records:captures.reduce((n,c)=>n+(c.report.offers?.length??0),0),primary_singles:first.size,pending,exclusions},singles_by_model_version:byVersion,validation_status:'unvalidated',limitations:['Correlated venue contracts are not independent games.','Flat-unit diagnostic includes every eligible captured side, not a selected betting strategy.','Draws, no contests, postponed or ambiguous results remain unresolved; no automatic win or loss.','No actual sportsbook fills or validated staking policy.']};
}
