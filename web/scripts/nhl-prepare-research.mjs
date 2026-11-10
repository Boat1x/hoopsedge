// Reconstruct pregame features with the production code, then attach outcomes.
// The archived target boxscore never enters history or the candidate roster.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {compileNhl} from './nhl-runtime.mjs';
const load=await compileNhl(['lib/nhl/replay.ts']);
const {replayInputs}=load('replay'),{buildNhlProjection}=load('model');
const output=[],sources=[];
for(const season of ['20252026','20262027']){
 const bytes=gunzipSync(await readFile(`../docs/evidence/nhl-${season}-inputs.json.gz`));
 const sha=createHash('sha256').update(bytes).digest('hex');
 const receipt=JSON.parse(await readFile(`../docs/evidence/nhl-${season}-report.json`));
 if(sha!==receipt.normalizedInputsSha256)throw Error('Archive hash mismatch');
 sources.push({season,sha256:sha});
 const {rows}=JSON.parse(bytes);rows.sort((a,b)=>a.game.startTimeUTC.localeCompare(b.game.startTimeUTC)||a.game.id.localeCompare(b.game.id));
 const prior=[];
 for(const target of rows){
  const input=replayInputs(target.game,prior);
  if(input.homeGames<3||input.awayGames<3){prior.push(target.history);continue}
  const p=buildNhlProjection({game:target.game,history:input.history,roster:input.roster,asOf:new Date(Date.parse(target.game.startTimeUTC)-7200000).toISOString(),options:{maxTeamGames:8,maxPlayerGames:8}});
  const outcomes=[...target.history.skaters.filter(s=>s.toiMinutes>0&&s.goals<=s.shots).map(s=>({...s,kind:'skater',shots_on_goal:s.shots,points:s.goals+s.assists})),...target.history.goalies.filter(g=>g.starter).map(g=>({...g,kind:'goalie'}))];
  const players=p.players.flatMap(player=>{const observed=outcomes.find(o=>o.playerId===player.playerId&&o.teamId===player.teamId&&o.kind===player.kind);return observed?player.markets.map(m=>({id:player.playerId,home:player.teamId===target.game.home.id,stat:m.stat,mean:m.mean,actual:observed[m.stat],n:player.sampleGames})):[]});
  output.push({id:target.game.id,season,date:target.game.gameDate,inputs:p.teamInputs,
   homeReg:target.history.homeRegulationGoals,awayReg:target.history.awayRegulationGoals,homeFinal:target.homeFinal,awayFinal:target.awayFinal,
   baseline:{homeMean:p.homeExpectedGoals,awayMean:p.awayExpectedGoals,homeWin:p.moneyline.homeWin,totalMean:p.expectedTotal},players});
  prior.push(target.history);
 }
}
await mkdir('../data/processed',{recursive:true});
await writeFile('../data/processed/nhl-research-rows.json',JSON.stringify({sources,rows:output}));
console.log(JSON.stringify({games:output.length,sources,playerMarkets:output.reduce((n,r)=>n+r.players.length,0)}));
