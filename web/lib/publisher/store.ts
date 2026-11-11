import 'server-only';
import {PUBLISHER_URL,reserveProxy,type ProxyState} from './odds';
export type Store=ReturnType<typeof publisherStore>;
export function publisherStore(token:string){
 return async(action:string,fields:Record<string,unknown>={})=>{
  const response=await fetch(PUBLISHER_URL,{method:'POST',headers:{'content-type':'application/json','x-hoopsedge-token':token},body:JSON.stringify({action,...fields}),cache:'no-store',signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error(response.status===401?'Unauthorized':response.status===409?'Conflict':'Store unavailable');
  return response.json();
 };
}
export async function readReports(store:Store,kind:string,sport='ufc'){
 const rows=[];let offset=0;
 for(let page=0;page<40;page++){const data=await store('reports',{kind,sport,offset});rows.push(...data.rows);if(data.next===null)return rows;offset=data.next;}
 throw Error('Evaluation coverage exceeds bounded reader');
}
const path='budgets/mac-proxy-v1.json';
export async function budgetState(store:Store){const {data}=await store('read',{path});return {row:data,state:(data?JSON.parse(Buffer.from(data.content,'base64').toString()):{attempts:{}}) as ProxyState};}
export async function reserveUfcAttempt(store:Store,request:Parameters<typeof reserveProxy>[1]){
 for(let i=0;i<6;i++){
  const {row,state}=await budgetState(store);if(state.attempts[request.key])return false;
  const reserved=reserveProxy(state,request);
  try{await store('write',{path,revision:row?.revision??null,content:Buffer.from(JSON.stringify(reserved)).toString('base64')});return true;}
  catch(error){if(!(error instanceof Error)||error.message!=='Conflict')throw error;}
 }
 throw Error('Accounting contention');
}
export async function haltProvider(store:Store,reason:string){
 for(let i=0;i<6;i++){
  const {row,state}=await budgetState(store);state.halted=reason;
  try{await store('write',{path,revision:row?.revision??null,content:Buffer.from(JSON.stringify(state)).toString('base64')});return;}
  catch(error){if(!(error instanceof Error)||error.message!=='Conflict')throw error;}
 }
 throw Error('Accounting halt could not be persisted');
}
