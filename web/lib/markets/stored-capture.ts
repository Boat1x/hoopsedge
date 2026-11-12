import type {Snapshot} from './types';
const object=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
export function storedUfcSnapshot(value:unknown):Snapshot|null{
  const row=object(value),r=object(row?.report);
  if(!row||!r||typeof row.id!=='string'||typeof row.created_at!=='string'||r.schema!=='slide-market-capture-v1'||r.sport!=='UFC'||typeof r.receivedAt!=='string'||!Array.isArray(r.offers)||!Array.isArray(r.sourceEvents))return null;
  const received=Date.parse(r.receivedAt),created=Date.parse(row.created_at);
  if(!Number.isFinite(received)||!Number.isFinite(created)||received>created+1000||created-received>120000)return null;
  // Raw MMA responses can include other promotions. Only already-matched UFC bouts qualify.
  const ufcStarts:Record<string,string>={};
  for(const raw of r.offers){
    const offer=object(raw);if(!offer||typeof offer.eventId!=='string'||typeof offer.cutoffAt!=='string')continue;
    const start=Date.parse(offer.cutoffAt)+120000;if(!Number.isFinite(start))continue;
    ufcStarts[offer.eventId]=new Date(Math.min(start,ufcStarts[offer.eventId]?Date.parse(ufcStarts[offer.eventId]):Infinity)).toISOString();
  }
  return {id:row.id,sport:'UFC',receivedAt:r.receivedAt,events:r.sourceEvents,ufcStarts};
}
