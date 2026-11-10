// Supabase injects these secrets; no database password or service key enters the web app.
import postgres from 'npm:postgres@3.4.7';
import {createDatabase} from './database.js';
import {createUfcHandler} from './handler.js';
import {createEventService} from './core/events.js';
import {withEventHistory} from './core/event-history.js';
import {createOddsService} from './core/odds-api.js';

const sql=postgres(Deno.env.get('SUPABASE_DB_URL')!,{prepare:false,max:2,idle_timeout:20,connect_timeout:10});
const database=createDatabase(async (fn: (run: (query:string,args:unknown[])=>Promise<unknown>)=>Promise<unknown>)=>sql.begin(async tx=>{
  await tx`SET LOCAL ROLE slide_ufc_runtime`;
  await tx`SET LOCAL search_path = ufc, pg_catalog`;
  return fn(async (query,args)=>{
    const rows=await tx.unsafe(query,args as never[]);
    return {rows:[...rows],count:rows.count};
  });
}));
const base=Deno.env.get('SUPABASE_URL')!;
const key=Deno.env.get('SUPABASE_ANON_KEY')!;
const service=createEventService({odds:createOddsService({getKey:()=>Deno.env.get('THE_ODDS_API_KEY'),database:()=>database})});
const eventService=withEventHistory({database:()=>database,service});
const handler=createUfcHandler({database,eventService,authenticate:async (request:Request)=>{
  const authorization=request.headers.get('authorization');
  if(!authorization?.startsWith('Bearer '))return null;
  const headers={apikey:key,Authorization:authorization};
  const res=await fetch(base+'/auth/v1/user',{headers,signal:AbortSignal.timeout(8000)});
  if(res.status===401||res.status===403)return null;
  if(!res.ok)throw Error('Auth unavailable');
  const user=await res.json();
  if(!/^[a-f0-9-]{36}$/i.test(user.id)||user.aud!=='authenticated')return null;
  const membership=await fetch(base+'/rest/v1/group_members?select=group_id&user_id=eq.'+user.id+'&limit=1',{headers,signal:AbortSignal.timeout(8000)});
  if(!membership.ok)throw Error('Membership unavailable');
  return {id:user.id,member:(await membership.json()).length>0};
},getBettingKey:()=>Deno.env.get('SHARPSPORTS_PRIVATE_KEY')||'',bettingEnabled:()=>Deno.env.get('BETPLACE_LIVE_ENABLED')==='true'});
Deno.serve(handler);
