import {createHash} from 'node:crypto';
import {decimalOdds,powerNoVig} from './math';
import type {Candidate,Sport} from './types';
export const CROSS_SPORT_KEYS={NHL:'icehockey_nhl',UFC:'mma_mixed_martial_arts'} as const;
export type CrossSport=keyof typeof CROSS_SPORT_KEYS;
export interface QuoteEvent {id:string;sport_key:string;commence_time:string;home_team:string;away_team:string;bookmakers:{key:string;title:string;last_update?:string;markets:{key:string;last_update?:string;outcomes:{name:string;price:number;point?:number}[]}[]}[]}
export interface CapturedOffer {candidateId:string;eventId:string;bookKey:string;book:string;price:number;oppositePrice:number;quotedAt:string;providerStartsAt:string;cutoffAt:string}
export interface MarketCapture {schema:'slide-market-capture-v1';sport:CrossSport;scheduledFor:string;computedAt:string;receivedAt:string;source:'the-odds-api';sourceSha256:string;sourceEvents:QuoteEvent[];estimates:Candidate[];offers:CapturedOffer[];exclusions:Record<string,number>;forward?:{version:string;policyHash:string;phase:string;attemptKey:string;policyRegisteredAt:string}}
export interface StoredCapture {id:string;created_at:string;report:MarketCapture}
const norm=(name:string)=>name.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function buildCapture(sport:CrossSport,estimates:Candidate[],events:unknown,receivedAt:string,scheduledFor:string,now=Date.now()):MarketCapture{
 if(!Array.isArray(events)||events.length>300||!Number.isFinite(Date.parse(receivedAt))||Date.parse(receivedAt)>now+1000||now-Date.parse(receivedAt)>120000)throw Error('Source receipt is missing or too old');
 const candidates=estimates.filter(c=>c.sport===sport&&c.market==='moneyline'&&c.line===null);
 const groups=new Map<string,Candidate[]>();for(const c of candidates)groups.set(c.eventId,[...(groups.get(c.eventId)??[]),c]);
 const exclusions:Record<string,number>={},offers:CapturedOffer[]=[];const reject=(reason:string)=>{exclusions[reason]=(exclusions[reason]??0)+1};
 const matched=new Set<string>();
 for(const event of events as QuoteEvent[]){
  if(!event||event.sport_key!==CROSS_SPORT_KEYS[sport]||typeof event.id!=='string'||typeof event.home_team!=='string'||typeof event.away_team!=='string'||!Array.isArray(event.bookmakers)||!Number.isFinite(Date.parse(event.commence_time))){reject('invalid_provider_event');continue;}
  const names=[norm(event.home_team),norm(event.away_team)];
  const matching=[...groups.values()].filter(g=>g.length===2&&new Set(g.map(c=>norm(c.participant))).size===2&&g.every(c=>names.includes(norm(c.participant))&&c.startsAt&&Math.abs(Date.parse(c.startsAt)-Date.parse(event.commence_time))<=(sport==='NHL'?15*60_000:6*3600_000)));
  if(matching.length!==1){reject('event_identity_unmatched_or_ambiguous');continue;}
  const pair=matching[0],cutoff=Math.min(Date.parse(event.commence_time),...pair.map(c=>Date.parse(c.startsAt!)))-120000;
  if(cutoff<=now){reject('pregame_closed');continue;}
  if(matched.has(pair[0].eventId)){for(let i=offers.length-1;i>=0;i--)if(pair.some(c=>c.id===offers[i].candidateId))offers.splice(i,1);reject('duplicate_provider_event');continue;}matched.add(pair[0].eventId);
  for(const book of event.bookmakers){
   if(!book||typeof book.key!=='string'||typeof book.title!=='string'||!Array.isArray(book.markets)){reject('invalid_book');continue;}
   const markets=book.markets.filter(m=>m.key==='h2h');if(markets.length!==1){reject('missing_or_duplicate_moneyline');continue;}
   const market=markets[0],quoted=market.last_update??book.last_update,at=Date.parse(quoted??'');
   if(!Number.isFinite(at)||at>Date.parse(receivedAt)+1000||now-at>1200_000){reject('stale_or_invalid_quote_time');continue;}
   if(!Array.isArray(market.outcomes)||market.outcomes.length!==2||new Set(market.outcomes.map(o=>typeof o.name==='string'?norm(o.name):'')).size!==2||market.outcomes.some(o=>typeof o.name!=='string'||!names.includes(norm(o.name))||!decimalOdds(o.price)||o.point!=null)){reject('not_exact_two_way_moneyline');continue;}
   for(const c of pair){const side=market.outcomes.find(o=>norm(o.name)===norm(c.participant))!,opposite=market.outcomes.find(o=>o!==side)!;
    offers.push({candidateId:c.id,eventId:event.id,bookKey:book.key,book:book.title,price:side.price,oppositePrice:opposite.price,quotedAt:new Date(at).toISOString(),providerStartsAt:event.commence_time,cutoffAt:new Date(cutoff).toISOString()});}
  }
 }
 const unique=new Set<string>();for(const o of offers){const key=o.candidateId+':'+o.bookKey;if(unique.has(key))throw Error('Duplicate bookmaker contract');unique.add(key);}
 return {schema:'slide-market-capture-v1',sport,scheduledFor,computedAt:new Date(now).toISOString(),receivedAt,source:'the-odds-api',sourceSha256:hash(events),sourceEvents:events,estimates:candidates,offers,exclusions};
}
export function capturedCandidates(row:StoredCapture,now=Date.now()):Candidate[]{
 const r=row.report;if(r?.schema!=='slide-market-capture-v1'||!Array.isArray(r.estimates)||!Array.isArray(r.offers))return [];
 return r.offers.flatMap(o=>{const c=r.estimates.find(c=>c.id===o.candidateId);if(!c)return [];
  const reasons=c.passReasons.filter(x=>x!=='No verified sportsbook price is attached.');
  if(now-Date.parse(o.quotedAt)>1200_000)reasons.push('Captured quote is stale; refresh is scheduled, not automatic on page load.');
  if(now>=Date.parse(o.cutoffAt))reasons.push('Pregame pricing is closed for this captured contract.');
  if(c.pModel===null)reasons.push('A supported model probability is unavailable.');
  return [{...c,id:`${c.id}:capture:${row.id}:book:${o.bookKey}`,book:o.book,price:o.price,quotedAt:o.quotedAt,asOf:r.computedAt,predictionId:row.id,pMarket:powerNoVig(o.price,o.oppositePrice),passReasons:reasons,source:`${c.source}; exact two-way moneyline from The Odds API / ${o.book}; captured ${row.created_at}`,label:`${c.participant} to win`,startsAt:new Date(Date.parse(o.cutoffAt)+120000).toISOString()}];
 });
}
export function eligibleCapture(row:StoredCapture,offer:CapturedOffer){
 const c=row.report.estimates.find(c=>c.id===offer.candidateId),at=Date.parse(row.created_at),computed=Date.parse(row.report.computedAt),received=Date.parse(row.report.receivedAt),quoted=Date.parse(offer.quotedAt);
 return !!c&&c.pModel!==null&&Number.isFinite(c.pModel)&&c.pModel>0&&c.pModel<1&&c.pPush===0&&c.passReasons.every(x=>x==='No verified sportsbook price is attached.')&&Number.isFinite(at)&&computed<=at+1000&&at-computed<=120000&&received<=computed+1000&&quoted<=received+1000&&at-quoted<=1200000&&at<Date.parse(offer.cutoffAt);
}
export function contractKey(row:StoredCapture,o:CapturedOffer){return [row.report.sport,o.candidateId,o.bookKey,o.cutoffAt].join('|');}
