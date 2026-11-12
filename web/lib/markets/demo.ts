import {SPORTS} from './policy';
import type {Snapshot,Sport} from './types';

/** Synthetic fixtures never used outside the existing local-only DEMO gate. */
export function demoSnapshots(now:number):Snapshot[]{
  return (['NBA','NHL','UFC'] as Sport[]).flatMap((sport,index)=>[150,90,30,0].map((seconds,i)=>{
    const at=new Date(now-seconds*1000).toISOString(),names=[['Boston Celtics','New York Knicks'],['New York Rangers','Boston Bruins'],['Alex Example','Jordan Demo']][index];
    return {id:`demo-${sport}-${i}`,sport,receivedAt:at,ufcStarts:sport==='UFC'?{['fixture-UFC']:new Date(now+4*3600_000).toISOString()}:undefined,events:[{id:`fixture-${sport}`,sport_key:SPORTS[sport],home_team:names[0],away_team:names[1],commence_time:new Date(now+4*3600_000).toISOString(),bookmakers:[
      ['draftkings','DraftKings',120,-140],['fanduel','FanDuel',i?100:110,i?-120:-130],['betmgm','BetMGM',i?-105:110,i?-115:-130],
      ['pinnacle','Pinnacle',i?-115:105,i?105:-115],['betonlineag','BetOnline',i?-114:106,i?104:-116],
    ].map(([key,title,home,away])=>({key,title,last_update:at,markets:[{key:'h2h',outcomes:[{name:names[0],price:home},{name:names[1],price:away}]},...(sport==='UFC'?[]:[{key:'totals',outcomes:[{name:'Over',point:sport==='NBA'?221.5:5.5,price:-110},{name:'Under',point:sport==='NBA'?221.5:5.5,price:-110}]}])]}))}]};
  }));
}

export function demoUfcSnapshots(now:number):Snapshot[]{
  return demoSnapshots(now).filter(s=>s.sport==='UFC').map((s,i)=>{
    const at=new Date(now-[600,300,60,0][i]*1000).toISOString();
    const events=s.events as {bookmakers:{key:string;title:string;last_update:string}[]}[];
    for(const event of events)for(const book of event.bookmakers){
      book.last_update=at;
      if(book.key==='pinnacle'){book.key='williamhill_us';book.title='Caesars'}
      if(book.key==='betonlineag'){book.key='fanatics';book.title='Fanatics'}
    }
    return {...s,receivedAt:at};
  });
}
