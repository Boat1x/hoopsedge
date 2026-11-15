import {createHash} from 'node:crypto';
import {BOOKS} from '@/lib/publisher/odds';
import {publisherStore,budgetState,reserveUfcAttempt,haltProvider} from '@/lib/publisher/store';
import {MARKET_POLICY,MARKET_SPORTS,marketRefreshPlan,scheduledMarketStarts,type MarketSport} from '@/lib/publisher/market-plan';
import {buildGameMarketCapture} from '@/lib/markets/capture';
import {buildNflMarketCapture} from '@/lib/nfl/markets';
export const maxDuration=180;

/** Authenticated worker only. Browsing and ticket construction never spend credits. */
export async function POST(req:Request){
 const token=req.headers.get('x-hoopsedge-token')??'';
 if(token.length<32||token.length>256)return Response.json({error:'Unauthorized'},{status:401});
 const store=publisherStore(token);
 try{
  const health=await store('health'),raw=await req.text();if(raw.length>200)throw Error('Invalid request');
  const body=JSON.parse(raw||'{}');if(!['tick','health'].includes(body.action))throw Error('Invalid action');
  if(body.action==='health')return Response.json({ok:true,serverTime:health.server_time,policy:MARKET_POLICY});
  const now=Date.now(),results:Array<Record<string,unknown>>=[];
  if(now<Date.parse(MARKET_POLICY.activeFrom)||now>=Date.parse(MARKET_POLICY.activeUntil))return Response.json({status:'outside-policy-window',results});
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now).replaceAll('-','');
  // Independent free schedules: one unavailable league must not suppress the others.
  const schedules=await Promise.allSettled((Object.keys(MARKET_SPORTS) as MarketSport[]).map(async sport=>{
   const r=await fetch(`https://site.api.espn.com/apis/site/v2/sports/${MARKET_SPORTS[sport].schedule}/scoreboard?dates=${date}&limit=100`,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10_000)});
   if(!r.ok)throw Error('Schedule unavailable');
   return {sport,plan:marketRefreshPlan(sport,scheduledMarketStarts(await r.json()),now)};
  }));
  const plans=schedules.flatMap((r,i)=>{if(r.status==='fulfilled'){if(r.value.plan)return [r.value.plan];results.push({sport:r.value.sport,status:'no-upcoming-games'});}else results.push({sport:Object.keys(MARKET_SPORTS)[i],status:'schedule-unavailable'});return [];}).sort((a,b)=>a.nextStart.localeCompare(b.nextStart)||a.sport.localeCompare(b.sport));
  for(const plan of plans){
   try{
    const current=()=>{const fresh=marketRefreshPlan(plan.sport,[plan.nextStart],Date.now());if(!fresh||fresh.key!==plan.key||fresh.day!==plan.day)throw Error('Collection window advanced; wait for the next heartbeat');};
    current();
    const {state}=await budgetState(store);
    if(state.halted){results.push({sport:plan.sport,status:'accounting-halted'});continue;}
    if(state.attempts[plan.key]){results.push({sport:plan.sport,status:'already-attempted'});continue;}
    const key=process.env.ODDS_API_KEY;if(!key)throw Error('Provider not configured');
    const quotaUrl=new URL('https://api.the-odds-api.com/v4/sports');quotaUrl.searchParams.set('apiKey',key);
    const quota=await fetch(quotaUrl,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10_000)});
    const remaining=Number(quota.headers.get('x-requests-remaining'));
    if(quota.headers.has('x-requests-last')&&Number(quota.headers.get('x-requests-last'))>0){await haltProvider(store,'Unexpected charge on free game-market quota endpoint');throw Error('Free quota endpoint charged');}
    if(!quota.ok||quota.headers.get('x-requests-last')!=='0'||!quota.headers.has('x-requests-remaining')||!Number.isInteger(remaining)||remaining-plan.cost<MARKET_POLICY.quotaReserve)throw Error('Protected quota reserve');
    current();
    if(!await reserveUfcAttempt(store,plan)){results.push({sport:plan.sport,status:'already-attempted'});continue;}
    const spec=MARKET_SPORTS[plan.sport],url=new URL(`https://api.the-odds-api.com/v4/sports/${spec.key}/odds`);
    for(const [k,v]of Object.entries({apiKey:key,markets:spec.markets,bookmakers:BOOKS,oddsFormat:'american',dateFormat:'iso'}))url.searchParams.set(k,v);
    let response:Response;
    current(); // A slow CAS must not dispatch after expiry, midnight, cutoff or a bucket change.
    try{response=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25_000)});}
    catch{await haltProvider(store,'Game market provider response missing; reserved attempt requires reconciliation');throw Error('Paid attempt incomplete');}
    const charged=Number(response.headers.get('x-requests-last')),after=Number(response.headers.get('x-requests-remaining'));
    if(!response.ok||!response.headers.has('x-requests-last')||!response.headers.has('x-requests-remaining')||!Number.isInteger(charged)||charged<0||charged>plan.cost||!Number.isInteger(after)||after<MARKET_POLICY.quotaReserve){await haltProvider(store,'Game market provider receipt outside reserved amount');throw Error('Quota receipt invalid');}
    const receivedAt=new Date().toISOString(),source=await response.text();
    if(source.length>900_000)throw Error('Source too large; reservation retained');
    const quotaReceipt={charged,remaining:after,receivedAt};
    await store('write',{path:`raw/game-markets/${plan.key}.json`,content:Buffer.from(JSON.stringify({source,sourceSha256:createHash('sha256').update(source).digest('hex'),quota:quotaReceipt,plan})).toString('base64')});
    const events=JSON.parse(source);
    const report=plan.sport==='NFL'?buildNflMarketCapture(events,receivedAt,plan.scheduled_for):buildGameMarketCapture(plan.sport,events,receivedAt,plan.scheduled_for);
    const receipt=await store('report',{kind:'capture',sport:plan.sport.toLowerCase(),report});
    results.push({sport:plan.sport,status:'captured',plan,receipt,offers:report.offers.length,exclusions:report.exclusions,quota:quotaReceipt});
   }catch(error){
    const message=error instanceof Error?error.message:'Failed';
    results.push({sport:plan.sport,status:/credit cap/i.test(message)?'daily-cap-reached':'failed',reason:message.replace(/https?:\/\/\S+/g,'[redacted URL]')});
   }
  }
  const report={schema:'game-market-worker-v1',checkedAt:new Date().toISOString(),status:results.some(r=>['failed','accounting-halted','daily-cap-reached','schedule-unavailable'].includes(String(r.status)))?'degraded':'ok',results,activeUntil:MARKET_POLICY.activeUntil};
  await store('report',{kind:'publisher',sport:'nba',report});
  return Response.json(report,{headers:{'cache-control':'no-store'}});
 }catch(error){
  const unauthorized=error instanceof Error&&error.message==='Unauthorized';
  return Response.json({error:unauthorized?'Unauthorized':'Market worker unavailable; reserved requests are never automatically retried'},{status:unauthorized?401:503});
 }
}
