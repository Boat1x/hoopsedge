import {freshQuote} from '../market';
import {decimalOdds} from './math';
import type {Candidate} from './types';

const decimal=(c:Candidate)=>c.price===null?null:decimalOdds(c.price);
export const selectionLabel=(c:Candidate)=>c.label.replace(/\s*\([+-]\d+\)$/, '');
export type SelectionOffers={key:string;offers:Candidate[];current:boolean};
// Stat, threshold and side are part of the contract. Different bets must never be treated as substitute prices.
export const selectionKey=(c:Candidate)=>JSON.stringify([c.sport,c.eventId,c.participantId||c.participant,c.market,c.stat??null,c.line,c.selection]);
export function currentOffer(c:Candidate,now:number){
 return !!c.book&&decimal(c)!==null&&freshQuote(c.quotedAt,now)&&!!c.startsAt&&Date.parse(c.startsAt)>now+120000;
}
export function selectionOffers(candidates:Candidate[],now:number):SelectionOffers[]{
 const groups=new Map<string,Candidate[]>();
 for(const c of candidates){const key=selectionKey(c);groups.set(key,[...(groups.get(key)??[]),c]);}
 return [...groups].map(([key,rows])=>{
  // One latest observation per book, even when multiple captures reach the desk.
  const books=new Map<string,Candidate>();
  for(const c of rows){const book=c.book??'unpriced',old=books.get(book);if(!old||Date.parse(c.quotedAt??c.asOf)>Date.parse(old.quotedAt??old.asOf))books.set(book,c);}
  const offers=[...books.values()].sort((a,b)=>Number(currentOffer(b,now))-Number(currentOffer(a,now))||(decimal(b)??0)-(decimal(a)??0)||(a.book??'').localeCompare(b.book??''));
  return {key,offers,current:offers.some(c=>currentOffer(c,now))};
 });
}
