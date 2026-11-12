import 'server-only';
import {supabaseServer} from '../supabase/server';
import {DEMO} from '../env';
import {marketBoard} from './engine';
import {demoUfcSnapshots} from './demo';
import {storedUfcSnapshot} from './stored-capture';
import forwardPolicy from '../ufc/forward-policy.json';
import type {MarketBoard,Snapshot} from './types';

export async function getMarketBoard():Promise<MarketBoard>{
  const now=Date.now(),warnings:string[]=[];
  let snapshots:Snapshot[]=[];
  if(DEMO)snapshots=demoUfcSnapshots(now);
  else{
    const sb=await supabaseServer();
    // Reuse existing paid captures. No provider calls, model runs or storage writes.
    const result=await sb.from('quant_reports').select('id,created_at,report').eq('sport','ufc').eq('kind','capture')
      .gte('created_at',new Date(now-7*86400_000).toISOString()).order('created_at',{ascending:false}).order('id').limit(60);
    if(result.error)warnings.push('UFC price history could not be read. Refresh to reconnect.');
    else snapshots=(result.data??[]).flatMap(row=>{const s=storedUfcSnapshot(row);return s?[s]:[]});
  }
  const latest:MarketBoard['latest']={};
  for(const s of snapshots)if(!latest.UFC||s.receivedAt>latest.UFC)latest.UFC=s.receivedAt;
  const evaluatedAt=Date.now();
  return {asOf:new Date(evaluatedAt).toISOString(),rows:marketBoard(snapshots,evaluatedAt,true),latest,warnings,demo:DEMO,
    collection:{activeUntil:forwardPolicy.activeUntil,baselineHours:forwardPolicy.sampling.baselineHours,
      intervalMinutes:forwardPolicy.sampling.intervalMinutes,nearStartMinutes:forwardPolicy.sampling.nearStartMinutes,dailyCredits:forwardPolicy.sampling.dailyCredits}};
}
