import {currentOffer,selectionOffers} from '../quant/offer-ranking';
import {decimalOdds} from '../quant/math';
import type {Candidate} from '../quant/types';
import type {performanceQuality} from './performance-quality';
export interface BlindPick {fightId:string;athleteId:string;opponentId:string;method:string|null;round:number|null;lock:boolean}
export function reviewSelection(pick:BlindPick,forecast:{probability:number|null;sample:number;reason:string;fighterIds:string[];match:{eventId:string;fightId:string;names:[string,string]};quality:ReturnType<typeof performanceQuality>[]},offers:Candidate[],now:number){
 const side=forecast.fighterIds.indexOf(pick.athleteId);
 if(side<0||forecast.fighterIds[1-side]!==pick.opponentId||forecast.match.fightId!==pick.fightId)throw Error('The fighter matchup changed. Reload the card.');
 const probability=forecast.probability==null?null:side===0?forecast.probability:1-forecast.probability;
 const validProbability=(p:number|null|undefined):p is number=>typeof p==='number'&&Number.isFinite(p)&&p>0&&p<1;
 const matched=offers.filter(c=>c.sport==='UFC'&&c.eventId===`${forecast.match.eventId}:${pick.fightId}`
  &&c.participantId===pick.athleteId&&c.selection===String(side)&&c.market==='moneyline'&&c.line===null);
 const priced=selectionOffers(matched,now)[0]?.offers.find(c=>currentOffer(c,now)&&c.passReasons.length===0
  &&c.pPush===0&&validProbability(c.pModel)&&!!c.predictionId?.trim()&&!!c.modelVersion?.trim()
  &&Number.isFinite(Date.parse(c.asOf))&&Date.parse(c.asOf)<=now+1000);
 const market=validProbability(priced?.pMarket)?priced.pMarket:null,decimal=priced?.price==null?null:decimalOdds(priced.price);
 // A newer forecast is useful context, but it cannot replace the probability
 // frozen with a recorded quote. A now-unsupported matchup also blocks value.
 const comparison=priced&&market!==null&&decimal!==null&&validProbability(probability)&&forecast.reason==='ready'
  ?{probability:priced.pModel!,edge:priced.pModel!-market,ev:priced.pModel!*decimal-1,
    modelVersion:priced.modelVersion,predictionId:priced.predictionId,asOf:priced.asOf,quotedAt:priced.quotedAt,
    basis:'Probability frozen with this recorded quote; current matchup forecast is separate.'}:null;
 const risk=probability==null?'Not enough evidence':probability>=.65?'Lower modeled risk':probability>=.5?'Moderate modeled risk':'Higher modeled risk';
 const props=!!pick.method||!!pick.round;
 return {fightId:pick.fightId,athleteId:pick.athleteId,fighter:forecast.match.names[side],opponent:forecast.match.names[1-side],probability,risk,finishRequirement:props?'Your finish or round call adds conditions. The risk label above is for the winner only.':null,market,edge:comparison?.edge??null,marketComparison:comparison,underdogValue:market!==null&&market<.5&&comparison!==null&&comparison.edge>=.03&&comparison.ev>0,price:priced?.price??null,book:priced?.book??null,quality:forecast.quality[side],opponentQuality:forecast.quality[1-side],historyBouts:forecast.sample,reason:forecast.reason};
}
