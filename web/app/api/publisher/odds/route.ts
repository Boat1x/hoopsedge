import { NextResponse } from 'next/server';
import { PUBLISHER_URL, validateRequest, reserveProxy } from '@/lib/publisher/odds';
export const maxDuration=60;
export async function POST(req:Request){
 const token=req.headers.get('x-hoopsedge-token')??'';
 if(token.length<32||token.length>256)return NextResponse.json({error:'Unauthorized'},{status:401});
 const store=async(action:string,payload:Record<string,unknown>={})=>{
  const response=await fetch(PUBLISHER_URL,{method:'POST',headers:{'content-type':'application/json','x-hoopsedge-token':token},body:JSON.stringify({action,...payload}),signal:AbortSignal.timeout(15_000),cache:'no-store'});
  if(response.status===401)throw Error('Unauthorized');
  return {response,body:await response.json()};
 };
 try{
  const raw=await req.text();if(raw.length>3000)throw Error('Request too large');
  const request=validateRequest(JSON.parse(raw));
  const auth=await store('health');if(!auth.response.ok)throw Error('Unauthorized');
  const apiKey=process.env.ODDS_API_KEY;if(!apiKey)return NextResponse.json({error:'Provider not configured'},{status:503});
  if(request.cost){
   // Fresh free quota read, then durable worst-case reservation before the sole paid attempt.
   const quotaUrl=new URL('https://api.the-odds-api.com/v4/sports');quotaUrl.searchParams.set('apiKey',apiKey);
   const quota=await fetch(quotaUrl,{cache:'no-store',signal:AbortSignal.timeout(10_000)});
   const remaining=Number(quota.headers.get('x-requests-remaining'));
   if(!quota.ok||!quota.headers.has('x-requests-remaining')||!Number.isInteger(remaining)||remaining-request.cost<4000+request.headroom)throw Error('Protected quota reserve');
   let reserved=false;
   for(let attempt=0;attempt<6;attempt++){
    const before=await store('read',{path:'budgets/mac-proxy-v1.json'});if(!before.response.ok)throw Error('Accounting unavailable');
    const row=before.body.data;
    const state=reserveProxy(row?JSON.parse(Buffer.from(row.content,'base64').toString()):{attempts:{}},request);
    const write=await store('write',{path:'budgets/mac-proxy-v1.json',revision:row?.revision??null,content:Buffer.from(JSON.stringify(state)).toString('base64')});
    if(write.response.ok){reserved=true;break;}if(write.response.status!==409)throw Error('Accounting unavailable');
   }
   if(!reserved)throw Error('Accounting contention');
  }
  const url=new URL(`https://api.the-odds-api.com/v4${request.path}`);
  url.searchParams.set('apiKey',apiKey);for(const [k,v]of Object.entries(request.params))url.searchParams.set(k,v);
  const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(25_000)});
  const headers=new Headers({'content-type':'application/json','cache-control':'no-store'});
  for(const name of ['x-requests-remaining','x-requests-used','x-requests-last']){const value=response.headers.get(name);if(value)headers.set(name,value);}
  // Never return provider error bodies, which can reflect request credentials.
  return new Response(response.ok?await response.text():JSON.stringify({error:'Provider request failed; reservation retained'}),{status:response.status,headers});
 }catch(error){const message=error instanceof Error?error.message:'';return NextResponse.json({error:message==='Unauthorized'?'Unauthorized':'Publisher request refused; no automatic retry'},{status:message==='Unauthorized'?401:409});}
}
