import {createHash} from 'node:crypto';

export const MARKET_POLICY={version:'game-markets-v1',activeFrom:'2026-11-15T19:45:00Z',activeUntil:'2026-12-07T05:00:00Z',
 reference:'Ryan, 2026-11-15: fix missing NBA forecasts and stale odds; models and parlay builder with real current data.',
 intervalMinutes:15,baselineMinutes:60,nearStartMinutes:90,horizonHours:12,dailyCap:96,sharedDailyCap:300,quotaReserve:4000};
export const MARKET_SPORTS={NBA:{key:'basketball_nba',schedule:'basketball/nba',markets:'h2h,totals'},NHL:{key:'icehockey_nhl',schedule:'hockey/nhl',markets:'h2h'},NFL:{key:'americanfootball_nfl',schedule:'football/nfl',markets:'h2h,spreads,totals'}} as const;
export type MarketSport=keyof typeof MARKET_SPORTS;
export function marketRefreshPlan(sport:MarketSport,starts:string[],now=Date.now()){
 if(!Number.isFinite(now)||now<Date.parse(MARKET_POLICY.activeFrom)||now>=Date.parse(MARKET_POLICY.activeUntil))return null;
 const next=Math.min(...starts.map(Date.parse).filter(at=>Number.isFinite(at)&&at>now+120_000));
 if(!Number.isFinite(next)||next-now>MARKET_POLICY.horizonHours*3600_000)return null;
 const phase=next-now<=MARKET_POLICY.nearStartMinutes*60_000?'near-start':'baseline';
 const width=(phase==='near-start'?MARKET_POLICY.intervalMinutes:MARKET_POLICY.baselineMinutes)*60_000;
 const scheduled_for=new Date(Math.floor(now/width)*width).toISOString();
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 return {purpose:MARKET_POLICY.version,key:createHash('sha256').update(JSON.stringify([MARKET_POLICY.version,sport,scheduled_for])).digest('hex'),
  sport,scheduled_for,day,cost:MARKET_SPORTS[sport].markets.split(',').length,phase,nextStart:new Date(next).toISOString()};
}
/** Schedule data only selects capture cadence; it is never used as odds. */
export function scheduledMarketStarts(value:unknown):string[]{
 if(!value||typeof value!=='object'||!Array.isArray((value as {events?:unknown}).events))throw Error('Schedule unavailable');
 return ((value as {events:unknown[]}).events).flatMap(event=>{
  if(!event||typeof event!=='object')return [];
  const e=event as {date?:string;status?:{type?:{state?:string;name?:string;completed?:boolean}}};
  return typeof e.date==='string'&&Number.isFinite(Date.parse(e.date))&&e.status?.type?.state==='pre'
   &&e.status.type.name==='STATUS_SCHEDULED'&&!e.status.type.completed?[e.date]:[];
 });
}
