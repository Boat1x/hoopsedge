import 'server-only';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {performanceQuality} from './performance-quality';
import {createFighterInference} from './inference.generated';
import {forecastFight,type FighterModel,type FighterMatch} from './model';
import demoEvent from '../../fixtures/ufc-event.json';
// Identifiers and event formats come from this allowlisted feed, never client probabilities.
const SCORE='https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard';
const CORE='https://sports.core.api.espn.com/v2/sports/mma/leagues/ufc/events/';
type Competitor={id:string;order?:number;winner?:boolean;athlete:{fullName:string}};
type Competition={id:string;startDate?:string;date?:string;status?:{type?:{completed?:boolean};period?:number;clock?:number};competitors:Competitor[];type?:{abbreviation?:string};format?:{regulation?:{periods?:number}}};
type Event={id:string;name:string;date:string;competitions:Competition[]};
async function read(url:string, budget?:AbortSignal){
 const response=await fetch(url,{cache:'no-store',headers:{accept:'application/json','user-agent':'Mozilla/5.0 Slide model research'},redirect:'error',signal:budget?AbortSignal.any([budget,AbortSignal.timeout(8000)]):AbortSignal.timeout(8000)});
 if(!response.ok)throw Error('Fight source unavailable.');
 const reader=response.body?.getReader();if(!reader)throw Error('Empty fight source.');
 const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>12_000_000)throw Error('Fight source too large.');chunks.push(value)}}finally{await reader.cancel();reader.releaseLock()}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
let cached:{expires:number;model:FighterModel;events:Event[];checkedAt:string}|undefined;
let pending:Promise<NonNullable<typeof cached>>|undefined;
async function liveSnapshot(){
 if(cached&&cached.expires>Date.now())return cached;
 if(pending)return pending;
 pending=(async()=>{
  const budget=AbortSignal.timeout(25_000);
  const model=JSON.parse(await readFile(join(process.cwd(),'public/ufc-assets/fighter-model.json'),'utf8')) as FighterModel;
  const start=new Date(model.training.cutoff+'T12:00:00Z');start.setUTCDate(start.getUTCDate()+1);
  const end=new Date();end.setUTCDate(end.getUTCDate()+300);
  const key=(d:Date)=>d.toISOString().slice(0,10).replaceAll('-','');
  const data=await read(`${SCORE}?dates=${key(start)}-${key(end)}&limit=1000`,budget);
  if(!Array.isArray(data.events))throw Error('Fight schedule unavailable.');
  const events=(data.events as Event[]).filter(e=>!/(Contender|Road to)/i.test(e.name));
  const bouts=events.flatMap(e=>(e.competitions??[]).filter(c=>c.status?.type?.completed&&c.competitors?.length===2).map(c=>({e,c}))).sort((a,b)=>a.e.date.localeCompare(b.e.date));
  // Bound work; a badly stale artifact must be rebuilt instead of triggering an unbounded request fan-out.
  if(bouts.length>80)throw Error('Fighter history needs a refreshed model artifact.');
  const core=createFighterInference(model);
  // Batches of three bouts; state is applied in chronological order after reads.
  for(let i=0;i<bouts.length;i+=3){
   budget.throwIfAborted();
   const updated=await Promise.all(bouts.slice(i,i+3).map(async({e,c})=>{
    const fs=[...c.competitors].sort((a,b)=>(a.order??0)-(b.order??0));
    const stats=await Promise.all(fs.map(async f=>{try{return core.boutStats(await read(`${CORE}${e.id}/competitions/${c.id}/competitors/${f.id}/statistics?lang=en&region=us`,budget))}catch{return null}}));
    return {e,c,stats};
   }));
   for(const {e,c,stats} of updated)core.applyBout(e,c,stats);
  }
  return cached={expires:Date.now()+180_000,checkedAt:new Date().toISOString(),model,events};
 })();
 try{return await pending}finally{pending=undefined}
}
export async function analyzeUfcFight(eventId:string,fightId:string,demo=false){
 const snapshot=demo?{model:JSON.parse(await readFile(join(process.cwd(),'public/ufc-assets/fighter-model.json'),'utf8')) as FighterModel,events:[demoEvent as unknown as Event],checkedAt:demoEvent.date}:await liveSnapshot();
 const event=snapshot.events.find(e=>String(e.id)===eventId),fight=event?.competitions.find(c=>String(c.id)===fightId);
 if(!event||!fight||fight.competitors?.length!==2)throw Error('Select a matchup on the current UFC card.');
 const date=fight.startDate||fight.date||event.date;
 if(!demo&&(fight.status?.type?.completed||!Number.isFinite(Date.parse(date))||Date.now()>=Date.parse(date)-120_000))throw Error('Pregame analysis is closed for this fight.');
 const weightName=(fight.type?.abbreviation??'').toLowerCase();
 const weight=([['light heavyweight',205],['strawweight',115],['bantamweight',135],['featherweight',145],['welterweight',170],['middleweight',185],['lightweight',155],['flyweight',125],['heavyweight',265]] as const).find(([label])=>weightName.includes(label))?.[1];
 if(!weight||![3,5].includes(fight.format?.regulation?.periods??0))throw Error('Fight weight class or round format is unavailable.');
 const names=[...fight.competitors].sort((a,b)=>(a.order??0)-(b.order??0)).map(f=>f.athlete.fullName) as [string,string];
 const match:FighterMatch={eventId,fightId,date,names,rounds:fight.format!.regulation!.periods as 3|5,weight,women:weightName.startsWith('w ')||weightName.includes('women')};
 const forecast=forecastFight(snapshot.model,match,snapshot.checkedAt);
 if(demo)forecast.evidence.source='Saved demo card; not a current offer. '+forecast.evidence.source;
 return {...forecast,match,fighterIds:[...fight.competitors].sort((a,b)=>(a.order??0)-(b.order??0)).map(f=>String(f.id)),quality:match.names.map(name=>performanceQuality(snapshot.model.performance[createFighterInference(snapshot.model).key(name)]))};
}

/** Bounded upcoming card discovery uses the same trusted snapshot as the fight analyst. */
export async function upcomingUfcResearch(demo=false,date?:string){
 const snapshot=demo?{events:[demoEvent as unknown as Event]}:await liveSnapshot();
 const eastern=(at:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));
 const events=snapshot.events.filter(e=>(demo||Date.parse(e.date)>Date.now())&&(!date||eastern(e.date)===date)).sort((a,b)=>a.date.localeCompare(b.date));
 const event=events[0];if(!event)return [];
 return Promise.all(event.competitions.filter(c=>c.competitors?.length===2&&!c.status?.type?.completed).slice(0,16).map(async c=>{
  try{return {eventId:event.id,fightId:c.id,date:c.startDate||c.date||event.date,names:[...c.competitors].sort((a,b)=>(a.order??0)-(b.order??0)).map(f=>f.athlete.fullName),fighterIds:[...c.competitors].sort((a,b)=>(a.order??0)-(b.order??0)).map(f=>String(f.id)),forecast:await analyzeUfcFight(event.id,c.id,demo)}}catch{return null}
 })).then(rows=>rows.filter(x=>x!==null));
}

/** Cheap schedule-only poll; never fetch fighter histories merely to check cadence. */
export async function upcomingUfcSchedule(now=Date.now()){
 const key=(at:number)=>new Date(at).toISOString().slice(0,10).replaceAll('-','');
 const data=await read(`${SCORE}?dates=${key(now-86400000)}-${key(now+7*86400000)}&limit=1000`);
 if(!Array.isArray(data.events))throw Error('Fight schedule unavailable.');
 return (data.events as Event[]).filter(e=>!/(Contender|Road to)/i.test(e.name)).flatMap(e=>(e.competitions??[]).filter(c=>!c.status?.type?.completed&&c.competitors?.length===2).map(c=>({sport:'UFC' as const,startsAt:c.startDate||c.date||e.date})));
}
