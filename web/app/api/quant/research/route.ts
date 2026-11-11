import {ufcForwardEvidence} from '@/lib/ufc/forward-evidence';
import {getViewer} from '@/lib/data';
import {DEMO} from '@/lib/env';
import {sameOrigin,readBody} from '@/lib/assistant/http';
import {getQuantDesk} from '@/lib/quant/data';
import {researchTools,type ResearchRequest} from '@/lib/quant/research';
import {explainEvidence} from '@/lib/analysis/grounded';
import {explainUfcEvidence} from '@/lib/ufc/explanation';
import {boundedAnalysis} from '@/lib/analysis/budget';
export const maxDuration=90;
export async function POST(req:Request){
 if(!sameOrigin(req))return Response.json({error:'Open research from Slide.'},{status:403});
 const viewer=DEMO?{userId:'demo',groups:[{}]}:await getViewer();if(!viewer?.groups.length)return Response.json({error:'Sign in and join a group.'},{status:401});
 try{
  const body=await readBody(req,12000);
  if(!['NBA','NHL','UFC'].includes(String(body.sport))||typeof body.question!=='string'||!body.question.trim()||body.question.length>2000||typeof body.candidateId!=='string'||!Array.isArray(body.positions)||body.positions.some(p=>!p||typeof p!=='object'||typeof p.id!=='string'))return Response.json({error:'Choose a selection and enter a question.'},{status:400});
  return await boundedAnalysis(viewer.userId,async()=>{
   const sports=new Set<'NBA'|'NHL'|'UFC'>([body.sport as 'NBA'|'NHL'|'UFC']);
   for(const position of body.positions as {id:string}[]){const sport=position.id.split(':')[0].toUpperCase();if(!['NBA','NHL','UFC'].includes(sport))throw Error('Portfolio selection is unavailable.');sports.add(sport as 'NBA'|'NHL'|'UFC');}
   const desks=await Promise.all([...sports].map(sport=>getQuantDesk(sport)));
   const result=researchTools(desks.flatMap(d=>d.candidates),body as unknown as ResearchRequest);
   if(body.sport==='UFC')result.evidence.facts.push(ufcForwardEvidence(desks.find(d=>d.sport==='UFC')?.performance?.ufc_forward,result.selected.eventId));
   const analysis=await (body.sport==='UFC'?explainUfcEvidence:explainEvidence)(body.question as string,result.evidence,req.signal);
   return Response.json({...result,analysis},{headers:{'cache-control':'private, no-store'}});
  });
 }catch(error){return Response.json({error:error instanceof Error&&/^(Selection|Invalid scenario|Portfolio|Analysis is busy)/.test(error.message)?error.message:'Research is temporarily unavailable.'},{status:503});}
}
