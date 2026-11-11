/** Scores use independent bout rows. Bootstrap resampling keeps cards together. */
export type ProbabilityRow={p:number;m:number;y:number;card:string};
const loss=(p:number,y:number)=>{p=Math.max(1e-8,Math.min(1-1e-8,p));return -y*Math.log(p)-(1-y)*Math.log(1-p);};
export function probabilityScores(rows:ProbabilityRow[],key:'p'|'m'){
 const calibration=Array.from({length:10},(_,i)=>{
  const bin=rows.filter(r=>Math.min(9,Math.floor(r[key]*10))===i),n=bin.length;
  if(!n)return {from:i/10,to:(i+1)/10,n,predicted:null,observed:null,observedWilson95:null};
  const observed=bin.reduce((s,r)=>s+r.y,0)/n,predicted=bin.reduce((s,r)=>s+r[key],0)/n,z=1.95996398454,den=1+z*z/n;
  const center=(observed+z*z/(2*n))/den,half=z*Math.sqrt(observed*(1-observed)/n+z*z/(4*n*n))/den;
  return {from:i/10,to:(i+1)/10,n,predicted,observed,observedWilson95:[Math.max(0,center-half),Math.min(1,center+half)]};
 });
 return {n:rows.length,brier:rows.reduce((s,r)=>s+(r[key]-r.y)**2,0)/rows.length,logLoss:rows.reduce((s,r)=>s+loss(r[key],r.y),0)/rows.length,calibration};
}
export function pairedCardComparison(rows:ProbabilityRow[]){
 const cards=[...new Set(rows.map(r=>r.card))].sort(),groups=cards.map(card=>rows.filter(r=>r.card===card).map(r=>loss(r.p,r.y)-loss(r.m,r.y)));
 const delta=rows.length?rows.reduce((s,r)=>s+loss(r.p,r.y)-loss(r.m,r.y),0)/rows.length:null;
 if(cards.length<10||rows.length<30)return {status:'insufficient-cards',bouts:rows.length,cards:cards.length,logLossDelta:delta,cardBootstrap95:null};
 let seed=314159265;const random=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
 const draws=Array.from({length:2000},()=>{let sum=0,n=0;for(let i=0;i<cards.length;i++){const group=groups[Math.floor(random()*groups.length)];sum+=group.reduce((a,b)=>a+b,0);n+=group.length;}return sum/n;}).sort((a,b)=>a-b);
 return {status:'descriptive-card-bootstrap',bouts:rows.length,cards:cards.length,logLossDelta:delta,cardBootstrap95:[draws[49],draws[1949]]};
}
