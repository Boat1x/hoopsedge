import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {compileNhl} from './nhl-runtime.mjs';
const load=await compileNhl(['lib/nhl/scenarios.ts']);
const {predictiveCountPmf,poissonPmf}=load('model'),{countCrps}=load('evaluation'),{predictionInterval}=load('scenarios');
const bytes=await readFile('../data/processed/nhl-research-rows.json'),{rows}=JSON.parse(bytes);
const report=JSON.parse(await readFile('../docs/evidence/nhl-predictive-v2-evaluation.json'));
assert.equal(createHash('sha256').update(bytes).digest('hex'),report.preparedDataSha256);
let checked=0;
for(const [name,period] of Object.entries(report.evaluations)){
 const subset=rows.filter(r=>r.date>=period.from&&r.date<=period.through);
 assert.equal(subset.length,period.games);
 for(const [stat,expected] of Object.entries(period.players)){
  const players=subset.flatMap(r=>r.players.filter(p=>p.stat===stat));assert.equal(players.length,expected.n);
  for(const variant of ['baseline','candidate']){
   let crps=0,loss=0,coverage=0,width=0;
   for(const p of players){const pmf=variant==='baseline'?poissonPmf(p.mean):predictiveCountPmf(p.mean,report.parameters.countDispersion[stat]),[lo,hi]=predictionInterval(pmf);
    crps+=countCrps(pmf,p.actual);loss-=Math.log(Math.max(1e-15,pmf[p.actual]??0));coverage+=Number(p.actual>=lo&&p.actual<=hi);width+=hi-lo;checked++;
   }
   for(const [key,total] of Object.entries({crps,countLogLoss:loss,coverage80:coverage,width80:width}))assert.ok(Math.abs(total/players.length-expected[variant][key])<1e-8,`${name}/${stat}/${variant}/${key}`);
  }
 }
}
console.log(JSON.stringify({status:'passed',distributionsScored:checked,periods:Object.keys(report.evaluations),tolerance:1e-8}));
