import {publishUfcEvaluation} from '@/lib/publisher/ufc-evaluate';
import {createHash} from 'node:crypto';
import {PUBLISHER_URL,validateRequest} from '@/lib/publisher/odds';
import {getQuantDesk} from '@/lib/quant/data';
import {buildCapture,CROSS_SPORT_KEYS,type CrossSport,type StoredCapture} from '@/lib/quant/capture';
import {collectFinalResults} from '@/lib/quant/settlement';
import {evaluateCrossSport,type FinalResult} from '@/lib/quant/performance';
import {buildNflMarketCapture,NFL_ODDS_MARKETS,NFL_ODDS_SPORT} from '@/lib/nfl/markets';
export const maxDuration=120;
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
   const readAll=async(kind:string)=>{const rows=[];let offset=0;for(let page=0;page<20;page++){const data=await store('reports',{kind,sport:sport.toLowerCase(),offset});rows.push(...data.rows);if(data.next===null)return rows;offset=data.next;}throw Error('Evaluation coverage exceeds bounded reader');};
   const captures=await readAll('capture') as StoredCapture[],settled=await readAll('settlement');
   const results:FinalResult[]=settled.map(r=>r.report),done=new Set(results.map(r=>r.eventId));
   const candidates=captures.flatMap(c=>c.report.estimates).filter(c=>!done.has(c.eventId));
   const newResults=await collectFinalResults(sport,candidates);
   for(const report of newResults)await store('report',{kind:'settlement',sport:sport.toLowerCase(),report});
   const report=evaluateCrossSport(captures,[...results,...newResults]);
   const receipt=await store('report',{kind:'performance',sport:sport.toLowerCase(),report});
   return Response.json({...receipt,coverage:report.coverage},{headers:{'cache-control':'no-store'}});
  }
  const desk=await getQuantDesk(sport,false);
  const report=buildCapture(sport,desk.candidates,body.events,body.receivedAt,body.scheduledFor);
  const published=await store('report',{kind:'capture',sport:sport.toLowerCase(),report});
  return Response.json({...published,offers:report.offers.length,modeled:report.estimates.filter(c=>c.pModel!==null).length,exclusions:report.exclusions,sourceSha256:createHash('sha256').update(JSON.stringify(body.events)).digest('hex')},{headers:{'cache-control':'no-store'}});
 }catch(error){const unauthorized=error instanceof Error&&error.message==='Unauthorized';return Response.json({error:unauthorized?'Unauthorized':'Research capture failed; retained source may be inspected without a new provider request'},{status:unauthorized?401:503});}
}
