import {currentOffer,selectionOffers} from '../quant/offer-ranking';
import {decimalOdds} from '../quant/math';
import type {Candidate} from '../quant/types';
import type {performanceQuality} from './performance-quality';
export interface BlindPick {fightId:string;athleteId:string;opponentId:string;method:string|null;round:number|null;lock:boolean}
export function reviewSelection(pick:BlindPick,forecast:{probability:number|null;sample:number;reason:string;fighterIds:string[];match:{names:[string,string]};quality:ReturnType<typeof performanceQuality>[]},offers:Candidate[],now:number){
 const side=forecast.fighterIds.indexOf(pick.athleteId);
 if(side<0||forecast.fighterIds[1-side]!==pick.opponentId)throw Error('The fighter matchup changed. Reload the card.');
 const probability=forecast.probability==null?null:side===0?forecast.probability:1-forecast.probability;
 const priced=selectionOffers(offers.filter(c=>c.participantId===pick.athleteId&&c.market==='moneyline'),now)[0]?.offers.find(c=>currentOffer(c,now));
 const market=priced?.pMarket??null,decimal=priced?.price==null?null:decimalOdds(priced.price),ev=probability==null||decimal==null?null:probability*decimal-1;
 const risk=probability==null?'Not enough evidence':probability>=.65?'Lower modeled risk':probability>=.5?'Moderate modeled risk':'Higher modeled risk';
 const props=!!pick.method||!!pick.round;
 return {fightId:pick.fightId,athleteId:pick.athleteId,fighter:forecast.match.names[side],opponent:forecast.match.names[1-side],probability,risk,finishRequirement:props?'Your finish or round call adds conditions. The risk label above is for the winner only.':null,market,edge:probability==null||market==null?null:probability-market,underdogValue:market!=null&&market<.5&&probability!=null&&probability-market>=.03&&ev!=null&&ev>0,price:priced?.price??null,book:priced?.book??null,quality:forecast.quality[side],opponentQuality:forecast.quality[1-side],historyBouts:forecast.sample,reason:forecast.reason};
}
