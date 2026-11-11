import {ufcForwardEvidence} from './forward-evidence';
import 'server-only';
import {supabaseServer} from '../supabase/server';
import {capturedCandidates,type StoredCapture} from '../quant/capture';
import {decimalOdds,priceResearch} from '../quant/math';
import type {AnalysisEvidence} from '../analysis/types';
export function capturedFightEvidence(row:StoredCapture|undefined,eventId:string,fightId:string,now=Date.now()):AnalysisEvidence['facts']{
 const identity=`${eventId}:${fightId}`;
 const candidates=row?capturedCandidates(row,now).filter(c=>c.eventId===identity):[];
 if(!candidates.length)return [{id:'P1',label:'Verified market coverage',value:'No matched bookmaker capture for this bout. No current market edge, line movement or stake recommendation is supported.'}];
 const facts:AnalysisEvidence['facts']=[];
 for(const side of ['0','1']){
  const rows=candidates.filter(c=>c.selection===side&&c.price!==null).sort((a,b)=>(decimalOdds(b.price!)??0)-(decimalOdds(a.price!)??0));const c=rows[0];if(!c)continue;
  const quoteFresh=!!c.quotedAt&&Date.parse(c.quotedAt)<=now+1000&&now-Date.parse(c.quotedAt)<=1200000&&!!c.startsAt&&now<Date.parse(c.startsAt)-120000;
  facts.push({id:`P${facts.length+1}`,label:`Recorded venue price for ${c.participant}`,value:JSON.stringify({book:c.book,american:c.price,quoteTime:c.quotedAt,capturedAt:row!.created_at,captureId:row!.id,frozenModelVersion:c.modelVersion,frozenModelProbability:c.pModel,sameBookNoVig:c.pMarket,priceArithmetic:priceResearch(c.pModel,c.pPush,c.price),status:quoteFresh?'recent recorded quote; availability at the sportsbook not verified':'stale or pregame closed; not a current available price',passReasons:c.passReasons,comparison:'Best recorded decimal price among captured venues for this exact side, not a verified executable best price. Arithmetic uses the probability frozen with this quote, not the newly computed matchup forecast. No line-movement or betting-profitability evidence.'})});
 }
 return facts;
}
export async function ufcMarketEvidence(eventId:string,fightId:string){
 try{const sb=await supabaseServer();const {data,error}=await sb.from('quant_reports').select('id,created_at,report').eq('sport','ufc').eq('kind','capture').order('created_at',{ascending:false}).limit(1);
 if(error)throw Error('Unavailable');
 const latest=await sb.from('quant_reports').select('report').eq('sport','ufc').eq('kind','performance').order('created_at',{ascending:false}).limit(1);
 return [...capturedFightEvidence(data?.[0]as unknown as StoredCapture|undefined,eventId,fightId),ufcForwardEvidence(latest.error?null:(latest.data?.[0]?.report as Record<string,unknown>|undefined)?.ufc_forward,`${eventId}:${fightId}`)];
 }catch{return [{id:'P1',label:'Verified market coverage',value:'The captured market report is unavailable. Do not infer current prices, an edge, or market movement.'}]}
}
