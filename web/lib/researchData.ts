import 'server-only';
import { getAdvisorData } from './advisor/data';
import { advisorDate, nflAdvisorEvents, nhlAdvisorEvents, attachNhlGameMarkets } from './advisor/adapters';
import type { AdvisorData, AdvisorSport } from './advisor/types';
import { getNflSlate } from './nfl/data';
import { getUfcResearchCard } from './ufc/card-data';
import { DEMO } from './env';
import { getNhlSchedule, getNhlSlateForDate } from './nhl/data';
import { getGameMarketCaptures } from './markets/game-data';

export interface ResearchData extends AdvisorData { analysisPending?: boolean }

/** Research keeps schedules usable independently of forecasts or quote availability. */
export async function getResearchData(sport: AdvisorSport, date: string, full = false): Promise<ResearchData> {
  const now = Date.now();
  if (DEMO || sport === 'NBA') return getAdvisorData({ sports: [sport], date });
  if (sport === 'NHL') {
    const current = date === advisorDate(now);
    const [slate, markets] = await Promise.all([current && !full ? getNhlSchedule() : getNhlSlateForDate(date, 45_000), getGameMarketCaptures('NHL', now)]);
    return { asOf: slate.generatedAt, events: attachNhlGameMarkets(nhlAdvisorEvents(slate, now), slate, markets.captures, now),
      warnings: [...slate.warnings, ...markets.warnings], analysisPending: current && !full && 'analysisPending' in slate && !!slate.analysisPending, demo: false };
  }
  if (sport === 'NFL') {
    const slate = await getNflSlate(date);
    const dates = [...new Set(slate.games.map(({ game }) => advisorDate(game.startsAt)))];
    return { asOf: slate.generatedAt, events: dates.flatMap(day => nflAdvisorEvents(slate, day, now)), warnings: slate.warnings, demo: false };
  }
  const [card, analysis] = await Promise.allSettled([getUfcResearchCard(date, now), getAdvisorData({ sports: ['UFC'], date })]);
  const data = analysis.status === 'fulfilled' ? analysis.value : { asOf: new Date(now).toISOString(), events: [], warnings: ['UFC model research is temporarily unavailable.'], demo: false };
  if (card.status === 'rejected') return { ...data, warnings: [...data.warnings, 'The current UFC schedule could not be verified. Any retained research is labeled separately.'] };
  const models = new Map(data.events.map(event => [event.id, event]));
  // The current card owns event identity/status. Old captured fights never fill an empty card.
  return { ...data, events: card.value.map(event => {
    const candidate = models.get(event.id);
    const model = candidate?.startsAt && event.startsAt && Date.parse(candidate.startsAt) === Date.parse(event.startsAt) ? candidate : undefined;
    return model ? { ...event, facts: [...event.facts, ...model.facts], selections: model.selections, lean: model.lean,
      evidenceAt: model.evidenceAt, warnings: [...event.warnings, ...model.warnings] } : event;
  }) };
}
