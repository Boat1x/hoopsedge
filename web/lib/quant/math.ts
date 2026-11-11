/** Decisive probabilities condition on neither push nor void. */
export function decimalOdds(american:number){return Number.isFinite(american)&&Math.abs(american)>=100?american>0?1+american/100:1+100/-american:null;}
export function americanOdds(decimal:number){if(!Number.isFinite(decimal)||decimal<=1)return null;return decimal>=2?(decimal-1)*100:-100/(decimal-1);}
export function powerNoVig(a:number,b:number):number|null{
 const da=decimalOdds(a),db=decimalOdds(b);if(!da||!db)return null;
 const q=1/da,r=1/db;let lo=.0001,hi=32;
 if(q**hi+r**hi>1)return null;
 for(let i=0;i<80;i++){const k=(lo+hi)/2;if(q**k+r**k>1)lo=k;else hi=k;}
 return q**((lo+hi)/2);
}
export function priceResearch(p:number|null,push:number,price:number|null,shift=0){
 if(p===null||!Number.isFinite(p)||p<0||p>1||!Number.isFinite(push)||push<0||push>=1||!Number.isFinite(shift))return null;
 const decisive=Math.max(0,Math.min(1,p+shift)),win=decisive*(1-push),loss=(1-decisive)*(1-push);
 const decimal=price===null?null:decimalOdds(price);
 return {decisive,win,push,loss,fairDecimal:decisive>0?1/decisive:null,fairAmerican:decisive>0?americanOdds(1/decisive):null,
  ev:decimal===null?null:win*(decimal-1)-loss,breakEven:decimal===null?null:1/decimal,
  quarterKelly:decimal===null?0:Math.max(0,(decisive*decimal-1)/(decimal-1))*.25};
}
export interface Exposure {id:string;sport:string;event:string;participant:string;stake:number;price:number|null;probability:number|null;push:number}
export function portfolioRisk(rows:Exposure[],bankroll:number){
 if(!Number.isFinite(bankroll)||bankroll<=0||rows.some(r=>!Number.isFinite(r.stake)||r.stake<0))throw Error('Valid bankroll and nonnegative stakes required');
 const unique=new Set(rows.map(r=>r.id));if(unique.size!==rows.length)throw Error('Duplicate paper exposure');
 const group=(key:(r:Exposure)=>string)=>Object.entries(rows.reduce<Record<string,number>>((out,r)=>{const k=key(r);out[k]=(out[k]??0)+r.stake;return out;},{})).map(([name,stake])=>({name,stake,bankrollShare:stake/bankroll})).sort((a,b)=>b.stake-a.stake);
 const total=rows.reduce((sum,r)=>sum+r.stake,0), events=group(r=>`${r.sport} · ${r.event}`);
 const priced=rows.map(r=>({r,p:priceResearch(r.probability,r.push,r.price)}));
 return {stake:total,bankrollShare:total/bankroll,worstCaseLoss:total,eventStressLoss:events[0]?.stake??0,events,participants:group(r=>`${r.sport} · ${r.participant}`),sports:group(r=>r.sport),
  estimatedProfit:priced.every(x=>x.p?.ev!=null)?priced.reduce((sum,x)=>sum+x.r.stake*x.p!.ev!,0):null,
  warnings:[...(total>bankroll?['Paper stakes exceed the bankroll.']:[]),...(events.some(e=>e.bankrollShare>.05)?['An event exceeds the illustrative five-percent exposure limit.']:[]),...(rows.length>1?['Event stress assumes every selection in the event loses together; no independence or diversification credit is applied.']:[])]};
}
