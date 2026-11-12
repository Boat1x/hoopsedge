import {getUfcNewsContext} from '@/lib/ufc/news-context';
import {getViewer} from '@/lib/data';
import {DEMO} from '@/lib/env';
import {readBody,sameOrigin} from '@/lib/assistant/http';
import {analyzeUfcFight} from '@/lib/ufc/analysis-data';
import {explainUfcEvidence} from '@/lib/ufc/explanation';
import {ufcMarketEvidence} from '@/lib/ufc/market-evidence';
import {boundedAnalysis} from '@/lib/analysis/budget';
export const maxDuration=90;
export async function POST(request:Request){
 if(!sameOrigin(request))return Response.json({error:'Open this action from Slide.'},{status:403});
 const viewer=DEMO?{userId:'demo',groups:[{}]}:await getViewer();
 if(!viewer?.groups.length)return Response.json({error:'Sign in and join a group first.'},{status:401});
 let body;
 try{body=await readBody(request,8000)}catch{return Response.json({error:'Invalid or oversized request.'},{status:400})}
 if(typeof body.question!=='string'||!body.question.trim()||body.question.length>2000||![body.eventId,body.fightId].every(id=>typeof id==='string'&&/^\d{1,16}$/.test(id)))return Response.json({error:'Choose a fight and supply a question.'},{status:400});
 try{
  return await boundedAnalysis(viewer.userId,async()=>{
   const forecast=await analyzeUfcFight(body.eventId as string,body.fightId as string,DEMO);
   const market=DEMO?[]:await ufcMarketEvidence(body.eventId as string,body.fightId as string);
   const news=!DEMO&&forecast.match?await getUfcNewsContext(forecast.match.names,forecast.match.date):null;
   const newsFacts=news?.articles.map((a,i)=>({id:`NEWS${i+1}`,label:'Recent public headline · context only',value:`${a.title} · ${a.url} · Published ${a.publishedAt}; observed ${a.observedAt}. Headline context only, not verified injury information or a model probability adjustment.`}))??[];
   forecast.evidence={...forecast.evidence,facts:[...forecast.evidence.facts,...market,...newsFacts]};
   const analysis=await explainUfcEvidence(body.question as string,forecast.evidence,request.signal);
   return Response.json({forecast,analysis},{headers:{'Cache-Control':'private, no-store'}});
  });
 }catch(error){
  const message=error instanceof Error?error.message:'';
  if(message.startsWith('Analysis is busy'))return Response.json({error:message},{status:429});
  return Response.json({error:/^(Select a matchup|Pregame analysis|Fight weight|Fighter history)/.test(message)?message:'Fight evidence is temporarily unavailable. Try again shortly.'},{status:503});
 }
}
