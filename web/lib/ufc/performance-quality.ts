import type {FighterState} from './model';

type Bout=[number,number[],number[]];
const clamp=(n:number)=>Math.max(0,Math.min(100,n));
/** A transparent descriptive index. It deliberately never reads wins, losses, ratings or the winner model. */
export function performanceQuality(state:FighterState|undefined){
 if(state?.statsGap||state?.lastStats&&state.lastResult&&state.lastStats<state.lastResult)return {score:null,bouts:0,components:[],meaning:'Recent detailed statistics are incomplete. Performance score withheld.'};
 const rows=(state?.recentStats as Bout[]|undefined)?.filter(r=>Array.isArray(r)&&r[0]>0&&Array.isArray(r[1])&&Array.isArray(r[2])&&[0,1,2,3,5].every(i=>Number.isFinite(r[1][i])&&Number.isFinite(r[2][i])))??[];
 if(rows.length<2)return {score:null,bouts:rows.length,components:[],meaning:'At least two bouts with detailed performance statistics are needed.'};
 const bouts=rows.slice(-5),minutes=bouts.reduce((s,r)=>s+r[0],0),sum=(side:1|2,i:number)=>bouts.reduce((s,r)=>s+r[side][i],0);
 const output=sum(1,0)/minutes,absorbed=sum(2,0)/minutes;
 const strike=clamp(50+10*(output-absorbed));
 // Ratios are shrunk toward neutral so one attempt cannot become a perfect score.
 const accuracy=(sum(1,0)+10)/(sum(1,1)+20),oppAccuracy=(sum(2,0)+10)/(sum(2,1)+20);
 const efficiency=clamp(50+100*(accuracy-oppAccuracy));
 const grappling=clamp(50+8*((sum(1,2)-sum(2,2))/minutes*15));
 const impact=clamp(50+15*((sum(1,5)-sum(2,5))/minutes*15));
 const components=[{label:'Striking balance',score:strike,detail:`${output.toFixed(1)} significant strikes landed/min vs ${absorbed.toFixed(1)} absorbed/min`,weight:.45},{label:'Striking efficiency',score:efficiency,detail:'Smoothed striking accuracy compared with those opponents',weight:.2},{label:'Takedown balance',score:grappling,detail:'Takedowns landed minus conceded, per 15 minutes',weight:.2},{label:'Knockdown balance',score:impact,detail:'Knockdowns scored minus conceded, per 15 minutes',weight:.15}];
 return {score:Math.round(components.reduce((s,c)=>s+c.score*c.weight,0)),bouts:bouts.length,components:components.map(c=>({...c,score:Math.round(c.score)})),meaning:'Recent performance index, 0–100; 50 means balanced recorded exchanges. Uses the last five available detailed bouts, without wins/losses. Descriptive and unvalidated; no opponent-strength adjustment, judging score or win probability is claimed.'};
}
