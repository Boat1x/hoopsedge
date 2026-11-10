import { evaluateNhlLine } from './model';
import { predictionInterval } from './scenarios';
import type { NhlGameAnalysis } from './types';
import type { AnalysisEvidence } from '../analysis/types';
import validation from './predictive-validation.json';

export function nhlEvidence(row: NhlGameAnalysis, source: string, playerId?: string, question=''): AnalysisEvidence | null {
  const p=row.projection;if(!p)return null;
  const facts: AnalysisEvidence['facts']=[];
  const add=(label:string,value:string)=>facts.push({id:`E${facts.length+1}`,label,value});
  const names={home:row.game.home.abbrev,away:row.game.away.abbrev};
  add('Forecast',`${names.away} at ${names.home}. Full-game win: ${names.home} ${(p.moneyline.homeWin*100).toFixed(1)}%, ${names.away} ${(p.moneyline.awayWin*100).toFixed(1)}%. Expected final total ${p.expectedTotal.toFixed(2)}. Regulation tie ${(p.regulation.draw*100).toFixed(1)}%. OT/shootout deciding goal included only in final team totals.`);
  for(const side of ['home','away'] as const){const t=p.teamInputs?.[side];if(t)add(`${names[side]} model inputs`,`${t.games} prior games. Shrunk goals scored ${t.goalsFor.toFixed(2)}, conceded ${t.goalsAgainst.toFixed(2)}, shots for ${t.shotsFor.toFixed(2)}, against ${t.shotsAgainst.toFixed(2)}. Each regulation mean averages own scoring and opponent conceding.`)}
  add('Scoring assumptions',`${p.assumptions.teamPriorGames} prior-equivalent games at ${p.assumptions.teamGoalsPrior} goals. Home multiplier ${p.assumptions.homeAdvantage}; no fitted home advantage. Only shrunk goals scored and opponent goals conceded determine regulation scoring and winner probabilities. Shot rates affect skater shot and goalie save projections, not winner probabilities. Tie-break winner uses regulation rate share.`);
  add('Verified matchup interpretation',`${p.moneyline.homeWin>p.moneyline.awayWin?names.home:names.away} has the higher full-game win estimate. Regulation scoring means: ${names.home} ${p.homeExpectedGoals.toFixed(2)}, ${names.away} ${p.awayExpectedGoals.toFixed(2)}. Descriptive shot rates are not inputs to these scoring means. This is a model lean, not evidence of a sportsbook edge.`);
  const player=p.players.find(v=>v.playerId===playerId);
  if(player){
    add(`${player.name} sample`,`${player.sampleGames} prior appearances; mean ice time ${player.expectedToiMinutes.toFixed(1)} minutes. ${player.kind==='goalie'?'Conditional on starting for a full game; starter unconfirmed.':'Conditional on participation; lineup unconfirmed.'}`);
    for(const m of player.markets){const interval=predictionInterval(m.pmf);add(`${player.name} ${m.stat.replaceAll('_',' ')}`,`Expected ${m.mean.toFixed(2)}; central 80% outcome range ${interval[0]}–${interval[1]}. This describes outcome variability, not confidence in the fitted mean.`)}
    const threshold=question.match(/\b(over|under)\s+(\d+(?:\.\d+)?)\b/i),stat=/save/i.test(question)?'saves':/shot/i.test(question)?'shots_on_goal':/assist/i.test(question)?'assists':/point/i.test(question)?'points':/goal/i.test(question)?'goals':null;
    const market=player.markets.find(m=>m.stat===stat);
    if(threshold&&market&&Number(threshold[2])<=100){const line=evaluateNhlLine(market.pmf,Number(threshold[2]),threshold[1].toLowerCase() as 'over'|'under');add(`${player.name} exact line`,`${threshold[1].toLowerCase()} ${threshold[2]} ${stat}: win ${(line.win*100).toFixed(1)}%, push ${(line.push*100).toFixed(1)}%, loss ${(line.loss*100).toFixed(1)}%. No current sportsbook price verified.`)}
  }
  if(validation.modelVersion===p.modelVersion){add('Later-date validation',validation.reports.map(r=>`${r.from} to ${r.through}: ${r.games} games; saves CRPS ${r.players.saves.candidate.crps.toFixed(3)} versus prior ${r.players.saves.baseline.crps.toFixed(3)}; 80% save range observed coverage ${(r.players.saves.candidate.coverage80*100).toFixed(1)}%.`).join(' ')+' Retrospective, not prospective. Ranges overcover their nominal target; profitability unestablished.');}
  const limitations=[...p.limits,...p.warnings];
  add('Missing inputs','No verified injuries, confirmed starters or lineups, special-team roles, rest, travel, or shot-quality xG. Recent appearances do not confirm participation. No current market prices are supplied. Missing context may change an analyst’s interpretation; this version does not automatically adjust its forecast for injuries, lineup news or rest.');
  add('Uncertainty',limitations.join(' ').slice(0,4000));
  return {sport:'NHL',title:`${names.away} at ${names.home}${player?` · ${player.name}`:''}`,modelVersion:p.modelVersion,asOf:p.asOf,source,facts,limitations};
}
