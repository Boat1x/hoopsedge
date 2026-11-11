import 'server-only';
import {supabaseServer} from '../supabase/server';
import {SUPABASE_URL,SUPABASE_KEY,DEMO} from '../env';
import type {ReviewHistory} from './personal-review';
export async function getReviewHistory():Promise<ReviewHistory>{
 if(DEMO)return {records:[],tickets:[]};
 const sb=await supabaseServer(),{data:{session}}=await sb.auth.getSession();
 if(!session)throw Error('Sign in to see your history.');
 const r=await fetch(`${SUPABASE_URL}/functions/v1/ufc-api/v1/me/review`,{headers:{Authorization:`Bearer ${session.access_token}`,apikey:SUPABASE_KEY},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!r.ok)throw Error('Your full UFC history is temporarily unavailable.');
 const history=await r.json();if(!Array.isArray(history.records)||!Array.isArray(history.tickets))throw Error('Your UFC history could not be read.');
 return history;
}
