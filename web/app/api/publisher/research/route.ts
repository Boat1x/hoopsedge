import {publishUfcEvaluation} from '@/lib/publisher/ufc-evaluate';
import {createHash} from 'node:crypto';
import {PUBLISHER_URL,validateRequest} from '@/lib/publisher/odds';
import {getQuantDesk} from '@/lib/quant/data';
import {buildCapture,CROSS_SPORT_KEYS,type CrossSport,type StoredCapture} from '@/lib/quant/capture';
import {collectFinalResults} from '@/lib/quant/settlement';
import {evaluateCrossSport,type FinalResult} from '@/lib/quant/performance';
import {decimalOdds} from '@/lib/quant/math';
import {buildNflMarketCapture,NFL_ODDS_MARKETS,NFL_ODDS_SPORT} from '@/lib/nfl/markets';
export const maxDuration=120;
class EvaluationInputError extends Error {}
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const text=(value:unknown):value is string=>typeof value==='string'&&value.length>0;
const timestamp=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value));
function evaluationCaptures(rows:unknown[],sport:CrossSport){
 const captures:StoredCapture[]=[];let quoteOnly=0;
 for(const row of rows){
  if(!record(row)||!record(row.report)||row.report.sport!==sport)throw new EvaluationInputError('Stored capture identity is invalid; evaluation was not published.');
  const r=row.report;
  // Quote-only refreshes deliberately have no frozen model estimates. They
  // must not enter either the settlement queue or the historical model cohort.
  if(r.schema==='slide-game-market-capture-v1'){quoteOnly++;continue;}
  if(r.schema!=='slide-market-capture-v1')throw new EvaluationInputError('Stored capture schema is unsupported; evaluation was not published.');
  const invalid=()=>{throw new EvaluationInputError('Stored model capture is malformed; evaluation was not published.');};
  if(!text(row.id)||!timestamp(row.created_at)||!timestamp(r.computedAt)||!timestamp(r.receivedAt)||!Array.isArray(r.estimates)||!Array.isArray(r.offers))invalid();
  const estimates=r.estimates as unknown[],offers=r.offers as unknown[];
  const ids=new Set<string>();
  for(const candidate of estimates){
   if(!record(candidate)||!text(candidate.id)||ids.has(candidate.id)||candidate.sport!==sport||!text(candidate.eventId)||!text(candidate.participant)||!text(candidate.selection)||!text(candidate.modelVersion)
    ||candidate.market!=='moneyline'||candidate.line!==null||!timestamp(candidate.asOf)||(candidate.startsAt!==null&&!timestamp(candidate.startsAt))
    ||(candidate.pModel!==null&&(typeof candidate.pModel!=='number'||!Number.isFinite(candidate.pModel)||candidate.pModel<0||candidate.pModel>1))
    ||typeof candidate.pPush!=='number'||!Number.isFinite(candidate.pPush)||candidate.pPush<0||candidate.pPush>1||!Array.isArray(candidate.passReasons)||candidate.passReasons.some(reason=>typeof reason!=='string'))invalid();
   ids.add((candidate as Record<string,unknown>).id as string);
  }
  for(const offer of offers){
   if(!record(offer)||!text(offer.candidateId)||!ids.has(offer.candidateId)||!text(offer.eventId)||!text(offer.bookKey)||!text(offer.book)
    ||typeof offer.price!=='number'||!decimalOdds(offer.price)||typeof offer.oppositePrice!=='number'||!decimalOdds(offer.oppositePrice)
    ||!timestamp(offer.quotedAt)||!timestamp(offer.providerStartsAt)||!timestamp(offer.cutoffAt))invalid();
  }
  // The reports transport omits sourceEvents/modelContext to bound payloads;
  // validation concerns the frozen fields actually consumed by evaluation.
  captures.push(row as unknown as StoredCapture);
 }
 return {captures,quoteOnly};
}
export async function POST(req:Request){
 const token=req.headers.get('x-hoopsedge-token')??'';
 if(token.length<32||token.length>256)return Response.json({error:'Unauthorized'},{status:401});
 const store=async(action:string,fields:Record<string,unknown>={})=>{
  const r=await fetch(PUBLISHER_URL,{method:'POST',headers:{'content-type':'application/json','x-hoopsedge-token':token},body:JSON.stringify({action,...fields}),cache:'no-store',signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error(r.status===401?'Unauthorized':'Store unavailable');return r.json();
 };
 try{
  await store('health');
  const text=await req.text();if(text.length>900000)throw Error('Oversized capture');
  const body=JSON.parse(text);if(!['NHL','UFC','NFL'].includes(body.sport))throw Error('Unsupported sport');
  if(body.sport==='NFL'){
   validateRequest({path:`/sports/${NFL_ODDS_SPORT}/odds`,params:{markets:NFL_ODDS_MARKETS},scheduled_for:body.scheduledFor});
   // NFL captures publish prices only. Its descriptive scoring baseline has no
   // calibrated win probabilities or historical forecast cohort to evaluate.
   if(body.action==='evaluate')return Response.json({status:'not-commissioned',reason:'NFL model evaluation is not commissioned.'},{headers:{'cache-control':'no-store'}});
   if(body.action!==undefined&&body.action!=='capture')throw Error('Unsupported NFL action');
   const report=buildNflMarketCapture(body.events,body.receivedAt,body.scheduledFor);
   const published=await store('report',{kind:'capture',sport:'nfl',report});
   return Response.json({...published,offers:report.offers.length,modeled:0,exclusions:report.exclusions,sourceSha256:report.sourceSha256},{headers:{'cache-control':'no-store'}});
  }
  const sport=body.sport as CrossSport;
  validateRequest({path:`/sports/${CROSS_SPORT_KEYS[sport]}/odds`,params:{markets:'h2h'},scheduled_for:body.scheduledFor});
  if(body.action==='evaluate'){
   if(sport==='UFC')return Response.json(await publishUfcEvaluation(store),{headers:{'cache-control':'no-store'}});
   const readAll=async(kind:string)=>{const rows=[];let offset=0;for(let page=0;page<20;page++){const data=await store('reports',{kind,sport:sport.toLowerCase(),offset});if(!Array.isArray(data.rows)||(data.next!==null&&(!Number.isInteger(data.next)||data.next!==offset+data.rows.length||data.rows.length===0)))throw new EvaluationInputError('Stored report pagination is invalid; evaluation was not published.');rows.push(...data.rows);if(data.next===null)return rows;offset=data.next;}throw new EvaluationInputError('Evaluation coverage exceeds bounded reader; evaluation was not published.');};
   const allCaptures=await readAll('capture'),{captures,quoteOnly}=evaluationCaptures(allCaptures,sport),settled=await readAll('settlement');
   const results:FinalResult[]=settled.map(r=>r.report),done=new Set(results.map(r=>r.eventId));
   const candidates=captures.flatMap(c=>c.report.estimates).filter(c=>!done.has(c.eventId));
   const newResults=await collectFinalResults(sport,candidates);
   for(const report of newResults)await store('report',{kind:'settlement',sport:sport.toLowerCase(),report});
   const evaluation=evaluateCrossSport(captures,[...results,...newResults]);
   const report={...evaluation,coverage:{...evaluation.coverage,capture_reports_read:allCaptures.length,model_capture_reports:captures.length,quote_only_capture_reports:quoteOnly,settlement_reports_read:settled.length}};
   const receipt=await store('report',{kind:'performance',sport:sport.toLowerCase(),report});
   return Response.json({...receipt,coverage:report.coverage},{headers:{'cache-control':'no-store'}});
  }
  const desk=await getQuantDesk(sport,false);
  const report=buildCapture(sport,desk.candidates,body.events,body.receivedAt,body.scheduledFor);
  const published=await store('report',{kind:'capture',sport:sport.toLowerCase(),report});
  return Response.json({...published,offers:report.offers.length,modeled:report.estimates.filter(c=>c.pModel!==null).length,exclusions:report.exclusions,sourceSha256:createHash('sha256').update(JSON.stringify(body.events)).digest('hex')},{headers:{'cache-control':'no-store'}});
 }catch(error){const unauthorized=error instanceof Error&&error.message==='Unauthorized';return Response.json({error:unauthorized?'Unauthorized':error instanceof EvaluationInputError?error.message:'Research capture failed; retained source may be inspected without a new provider request'},{status:unauthorized?401:503,headers:{'cache-control':'no-store'}});}
}
