import 'server-only';
import {createHash} from 'node:crypto';
import type {Candidate} from './types';
import type {CrossSport} from './capture';
import type {FinalResult} from './performance';
export async function collectFinalResults(sport:CrossSport,candidates:Candidate[]):Promise<FinalResult[]>{
 const groups=new Map<string,Candidate[]>();for(const c of candidates){if(!c.startsAt||Date.parse(c.startsAt)>Date.now())continue;groups.set(c.eventId,[...(groups.get(c.eventId)??[]),c]);}
 const requests=new Map<string,[string,Candidate[]][]>();
 for(const [eventId,rows]of groups){
  if(sport==='NHL'?!/^\d{10}$/.test(eventId):!/^\d+:\d+$/.test(eventId))continue;
  const url=sport==='NHL'?`https://api-web.nhle.com/v1/gamecenter/${eventId}/boxscore`:`https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates=${rows[0].startsAt!.slice(0,10).replaceAll('-','')}&limit=1000`;
  requests.set(url,[...(requests.get(url)??[]),[eventId,rows]]);
 }
 const output:FinalResult[]=[];
 let requested=false;
 for(const [url,events]of [...requests].slice(0,12)){
  if(requested)await new Promise(resolve=>setTimeout(resolve,600));
  requested=true;
  try{
   const response=await fetch(url,{cache:'no-store',headers:{accept:'application/json','user-agent':'Mozilla/5.0 Slide model research'},redirect:'error',signal:AbortSignal.timeout(6000)});
   if(response.status===403||response.status===429)break;if(!response.ok)continue;
   const raw=await response.text();if(raw.length>1000000)continue;const data=JSON.parse(raw),sha=createHash('sha256').update(raw).digest('hex'),observedAt=new Date().toISOString();
   for(const [eventId,rows]of events){let selection:string|undefined;
    if(sport==='NHL'){
     if(String(data.id)!==eventId||!['FINAL','OFF'].includes(data.gameState)||Date.parse(data.startTimeUTC)!==Date.parse(rows[0].startsAt!)||!Number.isInteger(data.homeTeam?.score)||!Number.isInteger(data.awayTeam?.score)||data.homeTeam.score===data.awayTeam.score)continue;
     selection=data.homeTeam.score>data.awayTeam.score?'home':'away';
    }else{
     const [card,fight]=eventId.split(':');const event=data.events?.find((e:{id:string})=>String(e.id)===card),competition=event?.competitions?.find((c:{id:string})=>String(c.id)===fight);
     if(!competition?.status?.type?.completed||!Array.isArray(competition.competitors)||competition.competitors.length!==2||Date.parse(competition.startDate||competition.date||event.date)!==Date.parse(rows[0].startsAt!))continue;
     const ordered=[...competition.competitors].sort((a,b)=>(a.order??0)-(b.order??0));
     if(ordered.filter(c=>c.winner===true).length!==1)continue;
     const normalize=(s:string)=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
     if(ordered.some((c,i)=>!rows.some(r=>r.selection===String(i)&&normalize(r.participant)===normalize(c.athlete?.fullName??''))))continue;
     selection=String(ordered.findIndex(c=>c.winner===true));
    }
    output.push({schema:'slide-final-result-v1',sport,eventId,startsAt:rows[0].startsAt!,winnerSelection:selection,observedAt,sourceUrl:url,sourceSha256:sha,sourceEvidence:data});
   }
  }catch{/* Missing official evidence remains pending. */}
 }
 return output;
}
