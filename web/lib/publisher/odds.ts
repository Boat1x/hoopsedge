import { createHash } from 'node:crypto';
export const PUBLISHER_URL='https://lzjcijgbukodogmlszrc.supabase.co/functions/v1/publisher';
export const BOOKS='draftkings,fanduel,betmgm,williamhill_us,betrivers,fanatics,hardrockbet,ballybet,betparx,bovada';
const MARKETS=new Set(['h2h','spreads','totals','player_points','player_rebounds','player_assists','player_steals','player_turnovers']);
export function validateRequest(body: unknown, now=Date.now()) {
 if(!body||typeof body!=='object')throw Error('Invalid request');
 const {path,params,scheduled_for}=body as {path:string;params:Record<string,string>;scheduled_for:string};
 if(typeof path!=='string'||!/^\/sports(?:\/basketball_nba\/(?:events(?:\/[a-zA-Z0-9]+\/odds)?|odds)|\/(?:icehockey_nhl|mma_mixed_martial_arts|americanfootball_nfl)\/odds)?$/.test(path))throw Error('Endpoint not allowed');
 if(!params||Object.values(params).some(v=>typeof v!=='string')||Object.keys(params).some(k=>!['markets','bookmakers','regions','oddsFormat','dateFormat','includeLinks','includeSids','includeBetLimits'].includes(k)))throw Error('Parameters not allowed');
 if(params.bookmakers&&params.bookmakers!==BOOKS)throw Error('Books not allowed');
 if(params.regions&&params.regions!=='us')throw Error('Region not allowed');
 if(params.oddsFormat&&params.oddsFormat!=='american')throw Error('Format not allowed');
 if(params.dateFormat&&params.dateFormat!=='iso')throw Error('Format not allowed');
 for(const k of ['includeLinks','includeSids','includeBetLimits'])if(params[k]&&params[k]!=='true')throw Error('Invalid inclusion flag');
 const markets=params.markets?.split(',')??[];
 if(markets.some(m=>!MARKETS.has(m))||new Set(markets).size!==markets.length||markets.length>5)throw Error('Markets not allowed');
 if(path.endsWith('/odds')&&!markets.length)throw Error('Markets required');
 if(!path.endsWith('/odds')&&markets.length)throw Error('Unexpected markets');
 if(/icehockey_nhl|mma_mixed_martial_arts/.test(path)&&params.markets!=='h2h')throw Error('Cross-sport moneylines only');
 if(path.includes('americanfootball_nfl')&&params.markets!=='h2h,spreads,totals')throw Error('NFL game markets only');
 const at=Date.parse(scheduled_for);
 if(!Number.isFinite(at)||at>now||now-at>4*3600_000||at%60_000)throw Error('Slot outside start window');
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(at);
 const part=(k:string)=>parts.find(p=>p.type===k)?.value;
 const slot=`${part('hour')}:${part('minute')}`, day=`${part('year')}-${part('month')}-${part('day')}`;
 if((!['10:41','17:17','18:41'].includes(slot)&&at!==Date.parse('2026-11-15T20:00:00Z'))||at<Date.parse('2026-11-07T05:00:00Z')||now>=Date.parse('2026-12-07T05:00:00Z'))throw Error('Unapproved slot');
 const canonical=JSON.stringify([new Date(at).toISOString(),path,/icehockey_nhl|mma_mixed_martial_arts/.test(path)?'h2h':path.includes('americanfootball_nfl')?'h2h,spreads,totals':Object.fromEntries(Object.entries(params).sort())]);
 return {path,params,scheduled_for:new Date(at).toISOString(),day,cost:markets.length,key:createHash('sha256').update(canonical).digest('hex'),headroom:slot==='10:41'?200:slot==='15:00'?200:slot==='17:17'?100:0};
}
export type ProxyState={attempts:Record<string,{day:string;slot:string;cost:number;purpose?:string}>;halted?:string};
export function reserveProxy(state:ProxyState, request:{key:string;day:string;scheduled_for:string;cost:number;purpose?:string}) {
 if(state.halted)throw Error('Provider accounting halted');
 if(state.attempts[request.key])throw Error('Paid attempt already recorded');
 const attempts=Object.values(state.attempts);
 if(request.purpose==='game-markets-v1'&&attempts.filter(a=>a.day===request.day&&a.purpose===request.purpose).reduce((s,a)=>s+a.cost,0)+request.cost>96)throw Error('Market refresh daily credit cap reached');
 if(request.purpose==='ufc-forward-v1'&&attempts.filter(a=>a.day===request.day&&a.purpose===request.purpose).reduce((s,a)=>s+a.cost,0)+request.cost>48)throw Error('UFC daily credit cap reached');
 if(attempts.filter(a=>a.day===request.day).reduce((s,a)=>s+a.cost,0)+request.cost>300||attempts.filter(a=>a.slot===request.scheduled_for).reduce((s,a)=>s+a.cost,0)+request.cost>100)throw Error('Credit cap reached');
 state.attempts[request.key]={day:request.day,slot:request.scheduled_for,cost:request.cost,...(request.purpose?{purpose:request.purpose}:{})};
 return state;
}
