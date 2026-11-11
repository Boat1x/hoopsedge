import {createHash} from 'node:crypto';
import {BOOKS} from '@/lib/publisher/odds';
import {publisherStore,budgetState,reserveUfcAttempt,haltProvider} from '@/lib/publisher/store';
import {ufcSamplePlan,UFC_FORWARD_POLICY as policy,UFC_POLICY_HASH} from '@/lib/publisher/ufc-plan';
import {publishUfcEvaluation} from '@/lib/publisher/ufc-evaluate';
import {upcomingUfcSchedule} from '@/lib/ufc/analysis-data';
import {getQuantDesk} from '@/lib/quant/data';
import {buildCapture} from '@/lib/quant/capture';
export const maxDuration=180;
export async function POST(req:Request){
 const token=req.headers.get('x-hoopsedge-token')??'';
 if(token.length<32||token.length>256)return Response.json({error:'Unauthorized'},{status:401});
 const store=publisherStore(token);
 try{
  const health=await store('health'),raw=await req.text();if(raw.length>200)throw Error('Invalid request');
  const body=JSON.parse(raw||'{}');if(!['tick','health','evaluate'].includes(body.action))throw Error('Invalid action');
  if(body.action==='health')return Response.json({ok:true,serverTime:health.server_time,policy,policyHash:UFC_POLICY_HASH});
  if(body.action==='evaluate')return Response.json({evaluation:await publishUfcEvaluation(store)});
  const now=Date.now();let status='outside-policy-window',capture:unknown=null,quotaReceipt:unknown=null;
  let plan:ReturnType<typeof ufcSamplePlan>=null;
  if(now>=Date.parse(policy.activeFrom)&&now<Date.parse(policy.activeUntil)){
   const schedule=await upcomingUfcSchedule(now);
   const saved=await store('read',{path:'budgets/ufc-schedule-v1.json'});
   const prior=saved.data?JSON.parse(Buffer.from(saved.data.content,'base64').toString()):null;
   // The sportsbook may use card time while the official feed uses a bout time.
   // Sample ahead of either trusted start, using previous matched offers only.
   const known=prior&&now-Date.parse(prior.observedAt)<7*86400000?prior.starts.map((startsAt:string)=>({sport:'UFC' as const,startsAt})):[];
   plan=ufcSamplePlan([...schedule,...known],now);status=plan?'already-attempted':'no-upcoming-card';
   if(plan){
    const {state}=await budgetState(store);
    if(state.halted)throw Error('Provider accounting halted');
    if(!state.attempts[plan.key]){
     // Durable registration precedes inputs and the sole paid provider request.
     const registration=await store('report',{kind:'publisher',sport:'ufc',report:{schema:'ufc-policy-registration-v1',policy,policyHash:UFC_POLICY_HASH}});
     const desk=await getQuantDesk('UFC',false);
     if(!desk.candidates.length)throw Error('No supported fight identities');
     const key=process.env.ODDS_API_KEY;if(!key)throw Error('Provider not configured');
     const quotaUrl=new URL('https://api.the-odds-api.com/v4/sports');quotaUrl.searchParams.set('apiKey',key);
     const quota=await fetch(quotaUrl,{cache:'no-store',signal:AbortSignal.timeout(10000)});
     const remaining=Number(quota.headers.get('x-requests-remaining'));
     if(!quota.ok||!quota.headers.has('x-requests-remaining')||!Number.isInteger(remaining)||remaining-1<policy.sampling.quotaReserve)throw Error('Protected quota reserve');
     if(await reserveUfcAttempt(store,plan)){
      const url=new URL('https://api.the-odds-api.com/v4/sports/mma_mixed_martial_arts/odds');
      for(const [k,v]of Object.entries({apiKey:key,markets:'h2h',bookmakers:BOOKS,oddsFormat:'american',dateFormat:'iso'}))url.searchParams.set(k,v);
      let response:Response;
      try{response=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25000)});}
      catch{await haltProvider(store,'UFC provider response missing; inspect reserved attempt before resuming');throw Error('Paid attempt incomplete');}
      if(!response.ok){await haltProvider(store,'UFC provider request refused; inspect provider status before resuming');throw Error('Provider refused');}
      const charged=Number(response.headers.get('x-requests-last')),after=Number(response.headers.get('x-requests-remaining'));
      if(!response.headers.has('x-requests-last')||!response.headers.has('x-requests-remaining')||!Number.isInteger(charged)||charged<0||charged>1||!Number.isInteger(after)||after<policy.sampling.quotaReserve){await haltProvider(store,'UFC quota receipt outside reserved amount');throw Error('Quota receipt invalid');}
      const receivedAt=new Date().toISOString(),source=await response.text();if(source.length>900000)throw Error('Source too large');
      const events=JSON.parse(source),sourceSha256=createHash('sha256').update(source).digest('hex');
      quotaReceipt={charged,remaining:after,receivedAt};
      await store('write',{path:`raw/ufc-forward/${plan.key}.json`,content:Buffer.from(JSON.stringify({source,sourceSha256,quota:quotaReceipt,plan})).toString('base64')});
      const report=buildCapture('UFC',desk.candidates,events,receivedAt,plan.scheduled_for);
      report.forward={version:policy.version,policyHash:UFC_POLICY_HASH,phase:plan.phase,attemptKey:plan.key,policyRegisteredAt:registration.created_at};
      const receipt=await store('report',{kind:'capture',sport:'ufc',report});
      try{await store('write',{path:'budgets/ufc-schedule-v1.json',revision:saved.data?.revision??null,content:Buffer.from(JSON.stringify({observedAt:receivedAt,starts:[...new Set(report.offers.map(o=>new Date(Date.parse(o.cutoffAt)+120000).toISOString()))]})).toString('base64')});}catch(error){if(!(error instanceof Error)||error.message!=='Conflict')throw error;}
      capture={...receipt,offers:report.offers.length,fighters:report.estimates.length,exclusions:report.exclusions};status='captured';
     }
    }
   }
  }
  // Hourly settlement catches finals even when there is no upcoming card. Fresh
  // captures update the dashboard immediately; idle polls do not read history.
  const evaluation=status==='captured'||new Date(now).getUTCMinutes()<5?await publishUfcEvaluation(store):null;
  const report={schema:'ufc-forward-worker-v1',checkedAt:new Date().toISOString(),status,plan,capture,quotaReceipt,policyHash:UFC_POLICY_HASH,activeUntil:policy.activeUntil,evaluation};
  await store('report',{kind:'publisher',sport:'ufc',report});
  return Response.json(report,{headers:{'cache-control':'no-store'}});
 }catch(error){
  const message=error instanceof Error?error.message:'Failed',unauthorized=message==='Unauthorized';
  if(!unauthorized)try{await store('report',{kind:'publisher',sport:'ufc',report:{schema:'ufc-forward-worker-v1',checkedAt:new Date().toISOString(),status:'failed',reason:'Sampler failed closed; inspect worker logs and durable reservations.',policyHash:UFC_POLICY_HASH}})}catch{}
  console.warn('ufc.publisher',{status:'failed',reason:message.replace(/https?:\/\/\S+/g,'[redacted URL]')});
  return Response.json({error:unauthorized?'Unauthorized':'UFC sampler failed closed; paid attempts are never retried automatically'},{status:unauthorized?401:503});
 }
}
