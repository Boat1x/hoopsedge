import {boundedAnalysis} from '@/lib/analysis/budget';
import {getUfcNewsContext} from '@/lib/ufc/news-context';
import {getViewer} from '@/lib/data';
import {DEMO} from '@/lib/env';
import {readBody,sameOrigin} from '@/lib/assistant/http';
import {analyzeUfcFight} from '@/lib/ufc/analysis-data';
import {getQuantDesk} from '@/lib/quant/data';
import {getReviewHistory} from '@/lib/ufc/review-history';
import {personalReview} from '@/lib/ufc/personal-review';
import {reviewSelection,type BlindPick} from '@/lib/ufc/pick-review';
export const maxDuration=90;
export async function GET(){
 const headers={'Cache-Control':'private, no-store'};
 const viewer=DEMO?{userId:'demo',groups:[{}]}:await getViewer();if(!viewer?.groups.length)return Response.json({error:'Sign in and join a group to see your history.'},{status:401,headers});
 try{return Response.json({history:personalReview(await getReviewHistory())},{headers})}catch{return Response.json({error:'Your full UFC history is temporarily unavailable.'},{status:503,headers})}
}
export async function POST(request:Request){
 const headers={'Cache-Control':'private, no-store'};
 if(!sameOrigin(request))return Response.json({error:'Open this review from Slide.'},{status:403,headers});
 const viewer=DEMO?{userId:'demo',groups:[{}]}:await getViewer();if(!viewer?.groups.length)return Response.json({error:'Sign in and join a group to review your picks.'},{status:401,headers});
 let body;try{body=await readBody(request,12000)}catch{return Response.json({error:'Invalid or oversized picks.'},{status:400,headers})}
 const validId=(x:unknown)=>typeof x==='string'&&/^\d{1,16}$/.test(x);
 const picks=body.picks as BlindPick[];
 if(!validId(body.eventId)||!Array.isArray(picks)||picks.length<1||picks.length>16||new Set(picks.map(p=>p?.fightId)).size!==picks.length||picks.some(p=>!p||![p.fightId,p.athleteId,p.opponentId].every(validId)||p.athleteId===p.opponentId||![null,'KO / TKO','Submission','Decision'].includes(p.method)||![null,1,2,3,4,5].includes(p.round)||(p.round&&(!p.method||p.method==='Decision'))))return Response.json({error:'Make valid picks on the card first.'},{status:400,headers});
 try{return await boundedAnalysis(viewer.userId,async()=>{
 // The user sends selections only. Model probabilities, prices and personal history are resolved on the server.
 const [history,desk]=await Promise.allSettled([getReviewHistory(),getQuantDesk('UFC')]);
 const results:({fightId:string;error:string}|(ReturnType<typeof reviewSelection>&{news?:Awaited<ReturnType<typeof getUfcNewsContext>>}))[]=[];
 for(let i=0;i<picks.length;i+=3){await Promise.all(picks.slice(i,i+3).map(async pick=>{try{
  const forecast=await analyzeUfcFight(body.eventId as string,pick.fightId,DEMO);
  if(pick.round&&pick.round>forecast.match.rounds)throw Error('This round is outside the fight format.');
  const offers=desk.status==='fulfilled'?desk.value.candidates.filter(c=>c.eventId===`${body.eventId}:${pick.fightId}`):[];
  const news=DEMO?undefined:await getUfcNewsContext(forecast.match.names,forecast.match.date);
  results.push({...reviewSelection(pick,forecast,offers,Date.now()),news});
 }catch{results.push({fightId:pick.fightId,error:'This matchup cannot be reviewed with verified current evidence. Its forecast is withheld.'})}}))}
 return Response.json({picks:results.sort((a,b)=>picks.findIndex(p=>p.fightId===a.fightId)-picks.findIndex(p=>p.fightId===b.fightId)),history:history.status==='fulfilled'?personalReview(history.value):null,historyError:history.status==='rejected'?'Your full saved history is temporarily unavailable. No personal patterns were inferred.':null,asOf:new Date().toISOString()}, {headers});
 })}catch{return Response.json({error:'The review is busy. Please try again shortly.'},{status:429,headers})}
}
