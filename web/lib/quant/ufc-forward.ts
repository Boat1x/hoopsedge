import {probabilityScores,pairedCardComparison} from './forward-metrics';
import {createHash} from 'node:crypto';
import policy from '../ufc/forward-policy.json';
import {decimalOdds,powerNoVig} from './math';
import type {StoredCapture,CapturedOffer} from './capture';
import type {Candidate} from './types';
import type {FinalResult} from './performance';
export const POLICY_HASH=createHash('sha256').update(JSON.stringify(policy)).digest('hex');
const norm=(s:string)=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const time=(s:string|null|undefined)=>Date.parse(s??'');
const finiteProbability=(p:unknown):p is number=>typeof p==='number'&&Number.isFinite(p)&&p>0&&p<1;
const priority=['fanduel','draftkings','betmgm','williamhill_us','betrivers','fanatics'];
function timely(row:StoredCapture,o:CapturedOffer){
 const at=time(row.created_at),computed=time(row.report.computedAt),received=time(row.report.receivedAt),quoted=time(o.quotedAt);
 return [at,computed,received,quoted,time(o.cutoffAt)].every(Number.isFinite)&&computed<=at+1000&&at-computed<=120000&&received<=computed+1000&&computed-received<=120000&&quoted<=received+1000&&at-quoted<=1200000&&at<time(o.cutoffAt)&&quoted<time(o.cutoffAt)&&received<time(o.cutoffAt)&&computed<time(o.cutoffAt);
}
function offered(row:StoredCapture,c:Candidate){return row.report.offers.filter(o=>o.candidateId===c.id&&timely(row,o));}
function sameFighter(a:Candidate,b:Candidate){return !!a.participantId&&a.participantId===b.participantId&&norm(a.participant)===norm(b.participant);}
type Entry={row:StoredCapture;a:Candidate;b:Candidate;reference:CapturedOffer;pick:{candidate:Candidate;offer:CapturedOffer;netEV:number;lowerEV:number}|null;reasons:string[]};
export function observedClose(entry:Entry,offer:CapturedOffer,candidate:Candidate,captures:StoredCapture[],now:number){
 const cutoff=time(offer.cutoffAt);const matches:{row:StoredCapture;offer:CapturedOffer}[]=[];let changed=false;
 for(const row of captures){
  if(time(row.created_at)<time(entry.row.created_at)||time(row.created_at)>now)continue;
  const pair=row.report.estimates.filter(c=>c.eventId===candidate.eventId);
  if(pair.length!==2||![entry.a,entry.b].every(original=>pair.some(c=>sameFighter(c,original))))continue;
  const c=pair.find(c=>sameFighter(c,candidate));if(!c)continue;
  for(const next of offered(row,c))if(next.bookKey===offer.bookKey&&next.eventId===offer.eventId){
   if(time(next.cutoffAt)!==cutoff||time(c.startsAt)!==time(candidate.startsAt)){changed=true;continue;}
   if(time(next.quotedAt)>=time(offer.quotedAt))matches.push({row,offer:next});
  }
 }
 const latest=matches.sort((a,b)=>time(b.offer.quotedAt)-time(a.offer.quotedAt)||time(b.row.created_at)-time(a.row.created_at)||b.row.id.localeCompare(a.row.id))[0];
 if(changed)return {status:'schedule_changed',priceRatio:null,noVigChange:null};
 if(now<cutoff)return {status:'pending',priceRatio:null,noVigChange:null,latestPrice:latest?.offer.price??null};
 if(!latest||time(latest.offer.quotedAt)<cutoff-policy.closing.windowMinutes*60000)return {status:'missed_window',priceRatio:null,noVigChange:null};
 const p=powerNoVig(latest.offer.price,latest.offer.oppositePrice),before=powerNoVig(offer.price,offer.oppositePrice);
 return {status:'observed_proxy',entryPrice:offer.price,closingPrice:latest.offer.price,quoteTime:latest.offer.quotedAt,captureId:latest.row.id,minutesBeforeGuard:(cutoff-time(latest.offer.quotedAt))/60000,priceRatio:decimalOdds(offer.price)!/decimalOdds(latest.offer.price)!-1,noVigChange:p===null||before===null?null:p-before};
}
export function evaluateUfcForward(captures:StoredCapture[],results:FinalResult[],now=Date.now()){
 const rows=captures.filter(r=>r.report?.sport==='UFC'&&time(r.created_at)<=now).sort((a,b)=>time(a.created_at)-time(b.created_at)||a.id.localeCompare(b.id));
 const entries=new Map<string,Entry>();const excluded:Record<string,number>={};const exclude=(key:string)=>excluded[key]=(excluded[key]??0)+1;
 for(const row of rows){
  const registration=row.report.forward;
  if(!registration||registration.version!==policy.version||registration.policyHash!==POLICY_HASH||!Number.isFinite(time(registration.policyRegisteredAt))||time(row.created_at)>=time(policy.activeUntil)||time(registration.policyRegisteredAt)>time(row.report.receivedAt)||time(registration.policyRegisteredAt)<time(policy.activeFrom)){exclude('outside_registered_policy');continue;}
  const ids=[...new Set(row.report.estimates.map(c=>c.eventId))].sort();
  for(const id of ids){
   if(entries.has(id))continue;
   const pair=row.report.estimates.filter(c=>c.eventId===id).sort((a,b)=>(a.participantId??'').localeCompare(b.participantId??''));
   if(pair.length!==2||pair.some(c=>!c.participantId||!Number.isFinite(time(c.asOf))||time(c.asOf)>time(row.report.computedAt)+1000)||pair[0].participantId===pair[1].participantId||time(pair[0].startsAt)!==time(pair[1].startsAt)||pair.some(c=>c.pPush!==0)){exclude('missing_stable_fighter_identity');continue;}
   const [a,b]=pair,books=offered(row,a).filter(o=>offered(row,b).some(other=>other.bookKey===o.bookKey&&other.eventId===o.eventId&&other.price===o.oppositePrice&&other.oppositePrice===o.price));
   if(!books.length){exclude('no_timely_paired_book');continue;}
   const rank=(key:string)=>priority.includes(key)?priority.indexOf(key):99;
   const reference=[...books].sort((a,b)=>rank(a.bookKey)-rank(b.bookKey)||a.bookKey.localeCompare(b.bookKey))[0];
   const reasons:string[]=[];let pick:Entry['pick']=null;
   if(!finiteProbability(a.pModel)||!finiteProbability(b.pModel)||Math.abs(a.pModel+b.pModel-1)>1e-8)reasons.push('Supported complementary winner forecasts unavailable.');
   else if(pair.some(c=>c.passReasons.some(r=>r!=='No verified sportsbook price is attached.')))reasons.push('Model input checks require a pass.');
   else if(pair.some(c=>(c.ufcQuality?.minimumPriorBouts??0)<policy.paper.minimumPriorBouts))reasons.push('Fewer than five detailed prior bouts on the thinner side.');
   else if(pair.some(c=>(c.ufcQuality?.unusualInputs??1)>0))reasons.push('Inputs fall outside the historical reference range.');
   else{
    for(const c of pair)for(const o of offered(row,c)){
     const d=decimalOdds(o.price),market=powerNoVig(o.price,o.oppositePrice),lower=c.modelStability?.range[0];
     if(!d||market===null||!finiteProbability(lower)||!finiteProbability(c.pModel))continue;
     const netEV=c.pModel*d-1-policy.paper.frictionPerUnit,lowerEV=lower*d-1-policy.paper.frictionPerUnit;
     if(c.pModel-market>=policy.paper.minimumEdge&&netEV>=policy.paper.minimumNetEV&&lowerEV>0&&(!pick||netEV>pick.netEV||netEV===pick.netEV&&o.bookKey<pick.offer.bookKey))pick={candidate:c,offer:o,netEV,lowerEV};
    }
    if(!pick)reasons.push('No price clears the fixed edge, friction and fit-stability stress rules.');
   }
   entries.set(id,{row,a,b,reference,pick,reasons});
  }
 }
 // First durable cohort only. Within a simultaneous batch, higher recorded EV
 // gets the card's limited paper slots; neither results nor closing prices enter.
 const ordered=[...entries.values()].sort((a,b)=>time(a.row.created_at)-time(b.row.created_at)||a.row.id.localeCompare(b.row.id)||(b.pick?.netEV??-Infinity)-(a.pick?.netEV??-Infinity)||a.a.eventId.localeCompare(b.a.eventId));
 const cards=new Map<string,number>();const decisions=[];const scored:{p:number;m:number;y:number;card:string;version:string;shadow?:number;shadowVersion?:string}[]=[];
 let pending=0,voids=0,netUnits=0,settledStakes=0,placed=0;const equityByDate=new Map<string,number>();
 for(const entry of ordered){
  const {row,a,b,reference,reasons}=entry;let {pick}=entry;const card=a.eventId.split(':')[0];
  if(pick&&(cards.get(card)??0)>=policy.paper.maxPicksPerCard){pick=null;reasons.push('Fixed three-pick card exposure cap reached.');}
  if(pick){cards.set(card,(cards.get(card)??0)+1);placed++;}
  const finals=results.filter(r=>r.sport==='UFC'&&r.eventId===a.eventId&&time(r.startsAt)===time(a.startsAt)&&time(r.observedAt)>=time(a.startsAt)&&time(r.observedAt)<=now&&r.sourceUrl.startsWith('https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?')&&/^[a-f0-9]{64}$/.test(r.sourceSha256));
  const signatures=new Set(finals.map(r=>`${r.outcome??'decisive'}:${r.winnerAthleteId??r.winnerSelection}`));
  const final=signatures.size===1?finals[0]:undefined;let status='pending',y:number|null=null,profit:number|null=null;let scoredAdded=false;
  if(final&&['draw','no-contest'].includes(final.outcome??'')){status='void';voids++;if(pick){profit=0;settledStakes++;}}
  else if(final&&(final.outcome??'decisive')==='decisive'){
   const winner=final.winnerAthleteId?[a,b].find(c=>c.participantId===final.winnerAthleteId):undefined;
   if(winner){status='decisive';y=Number(sameFighter(a,winner));if(pick){profit=sameFighter(pick.candidate,winner)?decimalOdds(pick.offer.price)!-1-policy.paper.frictionPerUnit:-1-policy.paper.frictionPerUnit;settledStakes++;}
    const market=powerNoVig(reference.price,reference.oppositePrice);if(finiteProbability(a.pModel)&&finiteProbability(b.pModel)&&Math.abs(a.pModel+b.pModel-1)<1e-8&&market!==null&&[a,b].every(c=>c.passReasons.every(r=>r==='No verified sportsbook price is attached.'))){scored.push({p:a.pModel,m:market,y,card,version:a.modelVersion,shadow:a.shadowForecast?.pModel,shadowVersion:a.shadowForecast?.modelVersion});scoredAdded=true;}
   }
  }
  if(status==='pending'){pending++;if(signatures.size>1)exclude('conflicting_result');}
  const close=observedClose(entry,reference,a,rows,now),paperClose=pick?observedClose(entry,pick.offer,pick.candidate,rows,now):null;
  if(close.status==='schedule_changed'){
   // A changed schedule invalidates the entry's settlement contract too.
   if(profit!==null)settledStakes--;if(status==='void')voids--;if(scoredAdded)scored.pop();
   if(status!=='pending')pending++;status='schedule_changed';profit=null;
  }
  if(profit!==null){netUnits+=profit;const date=a.startsAt!.slice(0,10);equityByDate.set(date,(equityByDate.get(date)??0)+profit);}
  decisions.push({id:createHash('sha256').update(JSON.stringify([POLICY_HASH,row.id,a.eventId])).digest('hex'),eventId:a.eventId,event:a.event,entryCaptureId:row.id,entryAt:row.created_at,startsAt:a.startsAt,modelVersion:a.modelVersion,benchmarkFighter:a.participant,benchmarkBook:reference.book,probability:a.pModel,marketProbability:powerNoVig(reference.price,reference.oppositePrice),action:pick?'paper':'pass',selection:pick?.candidate.participant??null,book:pick?.offer.book??null,price:pick?.offer.price??null,netModelEV:pick?.netEV??null,stabilityStressEV:pick?.lowerEV??null,units:pick?1:0,reasons,status,netUnits:profit,close,paperClose});
 }
 const versions=Object.fromEntries([...new Set(scored.map(r=>r.version))].map(v=>{const list=scored.filter(r=>r.version===v);return [v,{model:probabilityScores(list,'p'),market:probabilityScores(list,'m'),pairedMarket:pairedCardComparison(list)}]}));
 const pairedShadow=Object.fromEntries([...new Set(scored.filter(r=>finiteProbability(r.shadow)).map(r=>r.shadowVersion).filter((v):v is string=>!!v))].map(v=>{const list=scored.filter(r=>r.shadowVersion===v&&finiteProbability(r.shadow));return [v,{primary:probabilityScores(list,'p'),shadow:probabilityScores(list.map(r=>({...r,p:r.shadow!})),'p'),paired:pairedCardComparison(list.map(r=>({...r,m:r.shadow!}))),scope:'Same frozen bouts and outcomes; one observation per bout.'}]}));
 const observed=decisions.filter(d=>d.close.status==='observed_proxy'),paperObserved=decisions.filter(d=>d.paperClose?.status==='observed_proxy');
 let equity=0,peak=0,drawdown=0;for(const [,units]of [...equityByDate].sort()){equity+=units;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,peak-equity);}
 const mean=(xs:(number|null|undefined)[])=>{const values=xs.filter((v):v is number=>typeof v==='number'&&Number.isFinite(v));return values.length?values.reduce((a,b)=>a+b,0)/values.length:null;};
 return {schema:'ufc-forward-paper-v1',computedAt:new Date(now).toISOString(),policy,policyHash:POLICY_HASH,coverage:{captures:rows.length,bouts:entries.size,cards:new Set(decisions.map(d=>d.eventId.split(':')[0])).size,scored:scored.length,pending,voids,passes:entries.size-placed,paperSelections:placed,excluded},byModel:versions,pairedShadow,closing:{observed:observed.length,missed:decisions.filter(d=>d.close.status==='missed_window').length,pending:decisions.filter(d=>d.close.status==='pending').length,scheduleChanged:decisions.filter(d=>d.close.status==='schedule_changed').length,meanPriceRatio:mean(observed.map(d=>d.close.priceRatio)),paperMatched:paperObserved.length,paperMeanPriceRatio:mean(paperObserved.map(d=>d.paperClose?.priceRatio)),meaning:policy.closing.meaning},paper:{netUnits,settledStakes,returnPerUnit:settledStakes?netUnits/settledStakes:null,maxDrawdownUnits:drawdown,frictionPerUnit:policy.paper.frictionPerUnit},decisions,limitations:['Paper selections only; no wagers or actual fills.','Thresholds and friction are predeclared assumptions, not validated optimal settings.','Fit stability is not calibrated outcome confidence.','Calibration Wilson intervals describe binomial sampling only; repeated fighters may be dependent. Paired log-loss intervals resample cards and are withheld below ten cards and thirty bouts; they do not establish future profitability.','Closing coverage depends on the laptop being awake and the provider returning fresh exact-book quotes.',policy.settlement]};
}
