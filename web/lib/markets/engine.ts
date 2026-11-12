import {bookFamily,REFERENCE_BOOKS,SPORTS,WATCH_POLICY as policy} from './policy';
import type {BookOffer,Market,MarketRow,Quote,Snapshot} from './types';

const object=(v:unknown):Record<string,unknown>|null => v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
const stamp=(v:unknown)=>typeof v==='string'?Date.parse(v):NaN;
const normalizedName=(s:string)=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
/** The provider's MMA category includes other promotions; require a unique UFC schedule match. */
export function matchUfcEvents(events:unknown,schedule:{names:string[];startsAt:string}[]):Record<string,string>{
  if(!Array.isArray(events))return {};
  const result:Record<string,string>={};
  for(const v of events){const e=object(v);if(!e||typeof e.id!=='string'||typeof e.home_team!=='string'||typeof e.away_team!=='string')continue;
    const names=[normalizedName(e.home_team),normalizedName(e.away_team)];
    const matches=schedule.filter(s=>s.names.length===2&&new Set(s.names.map(normalizedName)).size===2&&s.names.every(n=>names.includes(normalizedName(n)))&&Math.abs(stamp(s.startsAt)-stamp(e.commence_time))<=6*3600000);
    if(matches.length===1)result[e.id]=matches[0].startsAt;
  }
  return result;
}
const decimal=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)>=100?(v>0?1+v/100:1-100/v):null;
const median=(v:number[])=>{const a=[...v].sort((x,y)=>x-y);return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2:null};
const uniqueFamilies=(quotes:Quote[])=>{
  const families=new Map<string,Quote>();
  for(const q of [...quotes].sort((a,b)=>Number(REFERENCE_BOOKS.has(b.bookKey))-Number(REFERENCE_BOOKS.has(a.bookKey))||a.bookKey.localeCompare(b.bookKey)))if(!families.has(bookFamily(q.bookKey)))families.set(bookFamily(q.bookKey),q);
  return [...families.values()];
};

/** Only exact, paired two-way contracts. No names-only cross-provider joins. */
export function normalizeSnapshot(snapshot:Snapshot):Quote[]{
  const received=stamp(snapshot.receivedAt);
  if(!Number.isFinite(received)||!Array.isArray(snapshot.events)||snapshot.events.length>300)return [];
  const eventCounts=new Map<unknown,number>();
  for(const v of snapshot.events){const id=object(v)?.id;eventCounts.set(id,(eventCounts.get(id)??0)+1)}
  const quotes:Quote[]=[];
  for(const value of snapshot.events){
    const event=object(value);
    if(!event||typeof event.id!=='string'||eventCounts.get(event.id)!==1||event.sport_key!==SPORTS[snapshot.sport]||typeof event.home_team!=='string'||typeof event.away_team!=='string'||event.home_team===event.away_team||!Number.isFinite(stamp(event.commence_time))||!Array.isArray(event.bookmakers))continue;
    if(snapshot.sport==='UFC'&&!Number.isFinite(stamp(snapshot.ufcStarts?.[event.id])))continue;
    const names=[event.home_team,event.away_team],startsAt=new Date(Math.min(stamp(event.commence_time),snapshot.sport==='UFC'?stamp(snapshot.ufcStarts?.[event.id]):Infinity)).toISOString();
    if(received>=stamp(startsAt)-120_000)continue;
    const counts=new Map<unknown,number>();for(const b of event.bookmakers){const key=object(b)?.key;counts.set(key,(counts.get(key)??0)+1)}
    for(const rawBook of event.bookmakers){
      const book=object(rawBook);
      if(!book||typeof book.key!=='string'||typeof book.title!=='string'||counts.get(book.key)!==1||!Array.isArray(book.markets))continue;
      for(const rawMarket of book.markets){
        const market=object(rawMarket);
        if(!market||!['h2h','spreads','totals'].includes(String(market.key))||book.markets.filter(m=>object(m)?.key===market.key).length!==1||!Array.isArray(market.outcomes)||market.outcomes.length!==2)continue;
        const at=stamp(market.last_update??book.last_update),outcomes=market.outcomes.map(object);
        if(!Number.isFinite(at)||at>received+1000||received-at>policy.recordedQuoteMaxAgeMs||outcomes.some(o=>!o||typeof o.name!=='string'||!decimal(o.price)))continue;
        const [a,b]=outcomes as Record<string,unknown>[];
        if(a.name===b.name)continue;
        if(market.key==='totals'){
          if(![a.name,b.name].includes('Over')||![a.name,b.name].includes('Under')||typeof a.point!=='number'||!Number.isFinite(a.point)||a.point!==b.point)continue;
        }else{
          if(!names.includes(a.name as string)||!names.includes(b.name as string))continue;
          if(market.key==='h2h'&&(a.point!=null||b.point!=null))continue;
          if(market.key==='spreads'&&(typeof a.point!=='number'||typeof b.point!=='number'||!Number.isFinite(a.point)||a.point!==-b.point))continue;
        }
        const prices=[decimal(a.price)!,decimal(b.price)!],sum=1/prices[0]+1/prices[1];
        // Extreme/invalid pairs do not establish a useful reference probability.
        if(sum<.9||sum>1.2)continue;
        for(const [index,o] of [a,b].entries()){
          const line=market.key==='h2h'?null:o.point as number;
          quotes.push({contract:JSON.stringify([snapshot.sport,event.id,names,startsAt,market.key,o.name,line]),eventId:event.id,
            event:`${event.away_team} ${snapshot.sport==='UFC'?'vs.':'at'} ${event.home_team}`,sport:snapshot.sport,startsAt,market:market.key as Market,
            selection:o.name as string,line,bookKey:book.key,book:book.title,price:o.price as number,decimal:prices[index],
            probability:(1/prices[index])/sum,quotedAt:new Date(at).toISOString(),observedAt:snapshot.receivedAt,snapshotId:snapshot.id});
        }
      }
    }
  }
  return quotes;
}

/** Latest response is authoritative, including removed books/markets and empty responses. */
export const freshMarketQuote=(q:Quote,now:number)=>stamp(q.quotedAt)<=now+1000&&stamp(q.observedAt)<=now+1000&&now-stamp(q.quotedAt)<=policy.quoteMaxAgeMs&&now-stamp(q.observedAt)<=policy.quoteMaxAgeMs&&now<stamp(q.startsAt)-120_000;
export function marketBoard(snapshots:Snapshot[],now:number,includeRecorded=false):MarketRow[]{
  const valid=snapshots.filter(s=>Number.isFinite(stamp(s.receivedAt))&&stamp(s.receivedAt)<=now+1000).sort((a,b)=>stamp(a.receivedAt)-stamp(b.receivedAt)||a.id.localeCompare(b.id));
  const latest=new Map(valid.map(s=>[s.sport,s]));
  const history=new Map<string,Quote[]>();
  const lineHistory=new Map<string,Quote[]>();
  const lineKey=(q:Quote)=>JSON.stringify([q.sport,q.eventId,q.event,q.startsAt,q.market,q.selection,q.bookKey]);
  for(const snapshot of valid)for(const q of normalizeSnapshot(snapshot)){
    const key=q.contract+'|'+q.bookKey,list=history.get(key)??[],previous=list.at(-1);
    // Regressing source times and conflicting prices at the same source time cannot imply movement.
    if(previous&&stamp(q.quotedAt)<stamp(previous.quotedAt))continue;
    if(previous&&q.quotedAt===previous.quotedAt&&(q.price!==previous.price||q.probability!==previous.probability)){history.set(key,[]);continue;}
    list.push(q);history.set(key,list);
    lineHistory.set(lineKey(q),[...(lineHistory.get(lineKey(q))??[]),q]);
  }
  const groups=new Map<string,Quote[]>();
  for(const snapshot of latest.values()){
    if(!includeRecorded&&now-stamp(snapshot.receivedAt)>policy.quoteMaxAgeMs)continue;
    for(const q of normalizeSnapshot(snapshot)){
      if((!includeRecorded&&now-stamp(q.quotedAt)>policy.quoteMaxAgeMs)||now>=stamp(q.startsAt)-120_000)continue;
      const end=history.get(q.contract+'|'+q.bookKey)?.at(-1);
      if(!end||end.snapshotId!==q.snapshotId)continue;
      groups.set(q.contract,[...(groups.get(q.contract)??[]),q]);
    }
  }
  const rows:MarketRow[]=[];
  for(const [id,quotes] of groups){
    const offers:BookOffer[]=quotes.map(q=>{
      const observations=history.get(q.contract+'|'+q.bookKey)??[q],first=observations[0];
      const fresh=freshMarketQuote(q,now);
      const peers=fresh?uniqueFamilies(quotes.filter(p=>freshMarketQuote(p,now)&&bookFamily(p.bookKey)!==bookFamily(q.bookKey))):[];
      const consensus=peers.length>=3?median(peers.map(p=>p.probability)):null;
      const references=peers.filter(p=>REFERENCE_BOOKS.has(p.bookKey));
      const referenceProbability=references.length>=2&&Math.max(...references.map(p=>p.probability))-Math.min(...references.map(p=>p.probability))<=policy.maxReferenceDisagreement?Math.min(...references.map(p=>p.probability)):null;
      const priorLine=(lineHistory.get(lineKey(q))??[]).filter(p=>stamp(p.observedAt)<stamp(q.observedAt)&&stamp(p.quotedAt)<stamp(q.quotedAt)).at(-1);
      return {...q,fresh,previousLine:priorLine&&priorLine.line!==q.line?priorLine.line:null,firstPrice:first.price,change:observations.length>1?q.probability-first.probability:null,history:observations.map(({price,probability,quotedAt,observedAt,snapshotId})=>({price,probability,quotedAt,observedAt,snapshotId})),
        consensus,edge:consensus===null?null:consensus*q.decimal-1,
        referenceProbability,referenceEdge:referenceProbability===null?null:referenceProbability*q.decimal-1};
    }).sort((a,b)=>Number(b.fresh)-Number(a.fresh)||b.decimal-a.decimal||a.bookKey.localeCompare(b.bookKey));
    const best=offers[0];
    const moves=uniqueFamilies(offers.filter(q=>q.fresh)).flatMap(q=>{
      const h=history.get(q.contract+'|'+q.bookKey)??[];
      // The existing sampler runs every five minutes near a start. Six-hour gaps cannot imply a recent move.
      const base=h.find(p=>stamp(p.observedAt)>=now-policy.movementWindowMs&&stamp(p.observedAt)<=stamp(q.observedAt)-30_000&&stamp(p.quotedAt)<stamp(q.quotedAt));
      if(!base||q.probability-base.probability<policy.minimumMove)return [];
      const changed=h.find(p=>stamp(p.observedAt)>stamp(base.observedAt)&&p.probability-base.probability>=policy.minimumMove);
      return changed?[{q,changed,expires:stamp(base.observedAt)+policy.movementWindowMs}]:[];
    });
    const bestBase=best.history.find(q=>stamp(q.observedAt)>=now-policy.movementWindowMs&&stamp(q.observedAt)<stamp(best.observedAt));
    const referenceMove=moves.some(m=>REFERENCE_BOOKS.has(m.q.bookKey)&&bookFamily(m.q.bookKey)!==bookFamily(best.bookKey)&&stamp(best.quotedAt)>=stamp(m.changed.quotedAt)&&stamp(best.observedAt)>stamp(m.changed.observedAt));
    const lagging=bestBase&&Math.abs(best.probability-bestBase.probability)<.0025&&best.price===bestBase.price;
    const signal=!best.fresh?null:referenceMove&&lagging&&(best.referenceEdge??-1)>=policy.minimumEdge?'Reference move':moves.length>=3?'Broad move':(best.edge??-1)>=policy.minimumEdge?'Price gap':null;
    const signalExpiresAt=signal==='Reference move'||signal==='Broad move'?new Date(Math.min(...moves.map(m=>m.expires))).toISOString():null;
    rows.push({id,sport:best.sport,event:best.event,startsAt:best.startsAt,market:best.market,selection:best.selection,line:best.line,offers,best,movedBooks:moves.length,signal,signalExpiresAt});
  }
  return rows.sort((a,b)=>(b.best.edge??-Infinity)-(a.best.edge??-Infinity)||a.startsAt.localeCompare(b.startsAt)||a.id.localeCompare(b.id));
}

/** Keep history visible after freshness expires, but remove all dependent estimates until recomputed. */
export function ageMarketRow(row:MarketRow,now:number):MarketRow{
  const expired=row.offers.some(o=>o.fresh&&!freshMarketQuote(o,now));
  const offers=row.offers.map(o=>({...o,fresh:freshMarketQuote(o,now),...(expired?{consensus:null,edge:null,referenceProbability:null,referenceEdge:null}:{})})).sort((a,b)=>Number(b.fresh)-Number(a.fresh)||b.decimal-a.decimal||a.bookKey.localeCompare(b.bookKey));
  return {...row,offers,best:offers[0],signal:expired||!offers[0].fresh||(row.signalExpiresAt&&now>=stamp(row.signalExpiresAt))?null:row.signal};
}
