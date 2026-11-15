import type { Game, Slate } from './types';
import type { PersonalPickGame } from './personalPicks';
import { predictionRun, quoteSnapshot } from './analysis';
import type { ScheduledGame } from './schedule';
import { sameTeam } from './teams';

type NbaAnalysisIdentity = Pick<Game, 'game_id' | 'start_utc' | 'home_abbr' | 'away_abbr'>;

/** A game ID can survive a reschedule. Current cards must also match the
 * recorded home/away identities and exact tip before borrowing model/odds. */
export function nbaAnalysisMatchesSchedule(scheduled: Pick<ScheduledGame, 'game_id' | 'start_utc' | 'home_abbr' | 'away_abbr'>,
  analysis: NbaAnalysisIdentity | null | undefined): boolean {
  if (!analysis || !scheduled.game_id || scheduled.game_id !== analysis.game_id
    || !scheduled.home_abbr?.trim() || !scheduled.away_abbr?.trim() || !analysis.home_abbr?.trim() || !analysis.away_abbr?.trim()
    || sameTeam(scheduled.home_abbr, scheduled.away_abbr)) return false;
  const scheduledStart = Date.parse(scheduled.start_utc), recordedStart = Date.parse(analysis.start_utc ?? '');
  return Number.isFinite(scheduledStart) && Number.isFinite(recordedStart) && scheduledStart === recordedStart
    && sameTeam(scheduled.home_abbr, analysis.home_abbr) && sameTeam(scheduled.away_abbr, analysis.away_abbr);
}

/** Pair recorded sides at one book; never splice two best-price books together. */
export function nbaPersonalQuote(slate: Slate | null, gameId: string): PersonalPickGame['quote'] {
  if (!slate) return null;
  const home = slate.meta?.market_details?.[`${gameId}|moneyline|home|||`];
  const away = slate.meta?.market_details?.[`${gameId}|moneyline|away|||`];
  const run = predictionRun(slate), snapshot = quoteSnapshot(slate);
  if (!home || !away || !Array.isArray(home.offers) || !Array.isArray(away.offers) || [home, away].some(detail => detail.prediction_run_id && detail.prediction_run_id !== run
    || detail.analysis_snapshot_id && detail.analysis_snapshot_id !== snapshot)) return null;
  for (const h of [...home.offers].sort((a,b) => Number(b.book_key === 'draftkings') - Number(a.book_key === 'draftkings'))) {
    const a = away.offers.find(offer => offer.book_key === h.book_key);
    if (!a || !h.book || !h.quoted_at || !a.quoted_at || !Number.isFinite(Date.parse(h.quoted_at)) || !Number.isFinite(Date.parse(a.quoted_at))
      || Math.abs(Date.parse(h.quoted_at) - Date.parse(a.quoted_at)) > 60_000 || !Number.isFinite(h.price) || !Number.isFinite(a.price)
      || Math.abs(h.price) < 100 || Math.abs(a.price) < 100 || [a,h].some(o => o.prediction_run_id && o.prediction_run_id !== run)) continue;
    return { book: h.book, home: h.price, away: a.price, quotedAt: new Date(Math.min(Date.parse(h.quoted_at),Date.parse(a.quoted_at))).toISOString() };
  }
  return null;
}
