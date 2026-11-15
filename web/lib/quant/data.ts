import 'server-only';
import {cache} from 'react';
import {getLatestSlate,getGames,getPicks} from '../data';
import {evaluateNhlLine} from '../nhl/model';
import {getNhlSlate} from '../nhl/data';
import {upcomingUfcResearch} from '../ufc/analysis-data';
import {supabaseServer} from '../supabase/server';
import {DEMO} from '../env';
import {freshQuote,marketKey} from '../market';
import {materialVerified} from '../material';
import {powerNoVig} from './math';
import {capturedCandidates,type StoredCapture} from './capture';
import type {Candidate,DeskData,Sport} from './types';
export const getQuantDesk=cache(async(sport:Sport,loadStored=true):Promise<DeskData>=>{
 const asOf=new Date().toISOString(),now=Date.now();let candidates:Candidate[]=[],warnings:string[]=[],publisher=null,performance=null;let capture:StoredCapture|undefined;
 if(!DEMO&&loadStored){const sb=await supabaseServer();const results=await Promise.all(['publisher','performance','capture'].map(kind=>{let query=sb.from('quant_reports').select('id,kind,report,created_at').eq('sport',sport.toLowerCase()).eq('kind',kind);if(kind==='capture')query=query.eq('report->>schema','slide-market-capture-v1');if(kind==='publisher'&&sport==='NBA')query=query.eq('report->>operation','daily-analysis');return query.order('created_at',{ascending:false}).limit(1)}));for(const result of results){for(const row of result.data??[]){if(row.kind==='capture')capture=row as unknown as StoredCapture;if(row.kind==='publisher')publisher=row.report as Record<string,unknown>;if(row.kind==='performance')performance=row.report as Record<string,unknown>;}if(result.error)warnings.push('Publisher or performance reports are temporarily unavailable.');}}
 if(sport==='NBA'){
  const slate=await getLatestSlate();
  if(!slate)warnings.push('No NBA analysis has been published.');
  else{
   const [games,picks]=await Promise.all([getGames(slate.slate_date),getPicks(slate.slate_date)]);
   const gameMap=new Map(games.map(g=>[g.game_id,g]));
   const offers=picks.flatMap(p=>(p.extra?.offers.length?p.extra.offers:[{book:p.book??'',book_key:p.book??'',price:p.price,quoted_at:p.quoted_at??null}]).map(o=>({p,o})));
   const key=(p:typeof picks[number],book:string,selection=p.selection)=>[p.game_id,p.market,p.line??'',p.stat??'',p.athlete_id??'',selection,book].join('|');
   const pairs=new Map(offers.map(({p,o})=>[key(p,o.book_key),o]));
   const opposite:Record<string,string>={over:'under',under:'over',home:'away',away:'home'};
   candidates=offers.map(({p,o})=>{
    const g=gameMap.get(p.game_id),other=pairs.get(key(p,o.book_key,opposite[p.selection]??'__missing__'));
    const paired=other&&o.quoted_at&&other.quoted_at&&Math.abs(Date.parse(o.quoted_at)-Date.parse(other.quoted_at))<=60_000;
    const market=paired?powerNoVig(o.price,other.price):null;
    const reasons=[];
    if(!freshQuote(o.quoted_at,now))reasons.push('Quote is stale or its time is unavailable.');
    if(!g?.start_utc||Date.parse(g.start_utc)-now<=120_000)reasons.push('Pregame pricing is closed or the start time is unknown.');
    if(!materialVerified(slate.meta?.material_by_game?.[p.game_id],now))reasons.push('Current injury and lineup compatibility is unverified.');
    if(market===null)reasons.push('Exact same-book opposite side is unavailable.');
    if(p.estimate_status==='invalidated')reasons.push('The prediction was invalidated by changed inputs.');
    return {id:`nba:${marketKey(p)}:${o.book_key}`,sport,eventId:p.game_id,event:g?`${g.away_abbr} at ${g.home_abbr}`:p.game_id,participant:p.player??p.selection,label:p.label,market:p.market,line:p.line,stat:p.stat,participantId:p.athlete_id??undefined,selection:p.selection,book:o.book||null,price:o.price,quotedAt:o.quoted_at,startsAt:g?.start_utc??null,modelVersion:slate.model_version,predictionId:p.prediction_run_id??slate.run_at,asOf:slate.run_at,pModel:p.p_model,pPush:p.extra?.p_push??0,pMarket:market,samplingInterval:p.extra?.model_sampling_interval??null,passReasons:reasons,source:'Frozen NBA simulation and recorded bookmaker response',modelContext:JSON.stringify({projectedHome:g?.proj_home,projectedAway:g?.proj_away,projectedTotal:g?.proj_total,homeWin:g?.p_home_win,simulations:slate.n_sims,method:'Correlated game simulation with constrained team minutes; this packet does not establish a causal feature contribution for the selected player.'}),pickId:p.id};
   });
   warnings.push(`NBA snapshot: ${slate.slate_date}. Latest publication: ${slate.run_at}.`);
  }
 }else if(sport==='NHL'){
  const slate=await getNhlSlate();warnings.push(...slate.warnings);
  for(const {game,projection,unavailableReason}of slate.games){
   for(const side of ['home','away']as const)candidates.push({id:`nhl:${game.id}:${side}`,sport,eventId:game.id,event:`${game.away.abbrev} at ${game.home.abbrev}`,participant:game[side].name,label:`${game[side].name} moneyline`,market:'moneyline',line:null,selection:side,book:null,price:null,quotedAt:null,startsAt:game.startTimeUTC,modelVersion:slate.modelVersion,predictionId:`${game.id}:${slate.generatedAt}`,asOf:slate.generatedAt,pModel:projection?.moneyline[side==='home'?'homeWin':'awayWin']??null,pPush:0,pMarket:null,samplingInterval:null,passReasons:['No verified sportsbook price is attached.',...(unavailableReason?[unavailableReason]:[])],source:'NHL official completed games; research scoring model',modelContext:JSON.stringify(projection?{homeExpectedRegulationGoals:projection.homeExpectedGoals,awayExpectedRegulationGoals:projection.awayExpectedGoals,regulation:projection.regulation,teamInputs:projection.teamInputs,sample:projection.sample,assumptions:projection.assumptions,limits:projection.limits}:{unavailableReason})});
   if(projection)for(const player of projection.players)for(const market of player.markets){
    const line=Math.floor(market.mean)+.5;
    for(const side of ['over','under']as const){
     const probability=evaluateNhlLine(market.pmf,line,side);
     candidates.push({id:`nhl:${game.id}:${player.playerId}:${market.stat}:${side}:${line}`,sport,eventId:game.id,event:`${game.away.abbrev} at ${game.home.abbrev}`,participant:player.name,label:`${player.name} ${side} ${line} ${market.stat.replaceAll('_',' ')}`,market:market.stat,line,selection:side,book:null,price:null,quotedAt:null,startsAt:game.startTimeUTC,modelVersion:projection.modelVersion,predictionId:`${game.id}:${slate.generatedAt}`,asOf:slate.generatedAt,pModel:probability.win/(1-probability.push),pPush:probability.push,pMarket:null,samplingInterval:null,passReasons:['Illustrative half-unit threshold near the model mean; no sportsbook line or price is claimed.',...(player.conditionalOnStarting?['Goalie forecast is conditional on starting; starter unconfirmed.']:[]),...(player.lowSample?['Sparse player history; estimate relies strongly on the prior.']:[])],modelContext:JSON.stringify({countMean:market.mean,variance:market.pmf.reduce((v,p,i)=>v+p*(i-market.mean)**2,0),expectedIceTime:player.expectedToiMinutes,sampleGames:player.sampleGames,lowSample:player.lowSample,conditionalOnStarting:player.conditionalOnStarting,starterStatus:player.starterStatus,method:'Gamma-Poisson predictive count distribution; recorded ice time and shrunk rates set the mean, fitted dispersion represents residual count variability. Illustrative threshold is not a bookmaker quote.'}),source:`NHL official boxscores; ${player.sampleGames} prior player games; expected ice time ${player.expectedToiMinutes.toFixed(1)} minutes`});
    }
   }
  }
 }else{
  try{for(const fight of await upcomingUfcResearch(DEMO))for(const side of [0,1])candidates.push({id:`ufc:${fight.eventId}:${fight.fightId}:${side}`,sport,eventId:`${fight.eventId}:${fight.fightId}`,event:fight.forecast.evidence.title,participant:fight.names[side],participantId:fight.fighterIds[side],ufcQuality:{minimumPriorBouts:fight.forecast.sample,unusualInputs:fight.forecast.diagnostics?.unusualInputs.length??999},label:`${fight.names[side]} to win`,market:'moneyline',line:null,selection:String(side),book:null,price:null,quotedAt:null,startsAt:fight.date,modelVersion:fight.forecast.evidence.modelVersion,predictionId:`${fight.fightId}:${fight.forecast.evidence.asOf}`,asOf:fight.forecast.evidence.asOf,pModel:fight.forecast.probability===null?null:side===0?fight.forecast.probability:1-fight.forecast.probability,pPush:0,pMarket:null,samplingInterval:null,passReasons:['No verified sportsbook price is attached.',...(fight.forecast.probability===null?[fight.forecast.reason]:[])],modelStability:fight.forecast.diagnostics?.stability?{range:side===0?fight.forecast.diagnostics.stability.range:[1-fight.forecast.diagnostics.stability.range[1],1-fight.forecast.diagnostics.stability.range[0]],meaning:fight.forecast.diagnostics.stability.meaning}:undefined,shadowForecast:fight.forecast.diagnostics?.challenger?{modelVersion:fight.forecast.diagnostics.challenger.version,pModel:side===0?fight.forecast.diagnostics.challenger.probability:1-fight.forecast.diagnostics.challenger.probability}:undefined,modelContext:JSON.stringify({facts:fight.forecast.evidence.facts,limitations:fight.forecast.evidence.limitations}),source:fight.forecast.evidence.source});}catch{warnings.push('Current UFC evidence could not be verified. The UFC board remains available.');}
 }
 if(capture&&sport!=='NBA'){const saved=capturedCandidates(capture,now),represented=new Set(saved.map(c=>c.id.split(':capture:')[0]));candidates=[...saved,...candidates.filter(c=>!represented.has(c.id))];warnings.push(`Bookmaker capture ${capture.created_at}. Unmatched selections remain unpriced.`);}
 candidates=[...new Map(candidates.map(c=>[c.id,c])).values()];
 warnings.push('Research estimates: no sport has established prospective betting profitability.');
 return {sport,asOf,candidates,warnings,publisher,performance,totalCandidates:candidates.length};
});
