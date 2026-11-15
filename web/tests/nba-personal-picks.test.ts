import { describe, expect, it } from 'vitest';
import { nbaAnalysisMatchesSchedule, nbaPersonalQuote } from '@/lib/nbaPersonalPicks';
import type { Slate } from '@/lib/types';

const scheduled = { game_id: '123', start_utc: '2026-11-15T20:00:00Z', home_abbr: 'NY', away_abbr: 'GS' };
const analysis = { ...scheduled, home_abbr: 'NYK', away_abbr: 'GSW' };

describe('NBA schedule/analysis contract identity', () => {
  it('matches supported franchise aliases and equivalent ISO timestamps', () => {
    expect(nbaAnalysisMatchesSchedule(scheduled, analysis)).toBe(true);
    expect(nbaAnalysisMatchesSchedule(scheduled, { ...analysis, start_utc: '2026-11-15T15:00:00-05:00' })).toBe(true);
  });
  it('withholds a recorded model and price when an event is rescheduled', () => {
    expect(nbaAnalysisMatchesSchedule({ ...scheduled, start_utc: '2026-11-15T22:00:00Z' }, analysis)).toBe(false);
    expect(nbaAnalysisMatchesSchedule(scheduled, { ...analysis, start_utc: null })).toBe(false);
    expect(nbaAnalysisMatchesSchedule({ ...scheduled, start_utc: 'bad' }, analysis)).toBe(false);
  });
  it('requires the same game and home/away teams, even if the event ID is unchanged', () => {
    expect(nbaAnalysisMatchesSchedule(scheduled, { ...analysis, game_id: '456' })).toBe(false);
    expect(nbaAnalysisMatchesSchedule(scheduled, { ...analysis, home_abbr: 'GSW', away_abbr: 'NYK' })).toBe(false);
    expect(nbaAnalysisMatchesSchedule(scheduled, { ...analysis, home_abbr: 'BOS' })).toBe(false);
    expect(nbaAnalysisMatchesSchedule(scheduled, { ...analysis, home_abbr: '' })).toBe(false);
    expect(nbaAnalysisMatchesSchedule(scheduled, undefined)).toBe(false);
  });
});

describe('NBA personal moneyline pairing', () => {
  const quote = (book: string, key: string, price: number) => ({ book, book_key: key, price, quoted_at: '2026-11-15T15:59:00Z',
    fetched_at: '2026-11-15T16:00:00Z', estimated_ev: 0, link: null });
  const slate = (): Slate => ({ slate_date: '2026-11-15', run_at: '2026-11-15T16:00:00Z', model_version: 'test', data_through: '2026-11-14',
    n_sims: 1000, min_edge: .02, blend_weights: {}, injury_notes: [], meta: { market_details: {
      '123|moneyline|home|||': { source: 'fixture', p_push: 0, recommendation_eligible: false, uncertainty: 'test', model_sampling_interval: [.4, .6], offers: [quote('DraftKings', 'draftkings', -150)] },
      '123|moneyline|away|||': { source: 'fixture', p_push: 0, recommendation_eligible: false, uncertainty: 'test', model_sampling_interval: [.4, .6], offers: [quote('DraftKings', 'draftkings', 130)] },
    } } });
  it('pairs both sides at one book, not different best-price books', () => {
    const data = slate();
    expect(nbaPersonalQuote(data, '123')).toEqual({ book: 'DraftKings', home: -150, away: 130, quotedAt: '2026-11-15T15:59:00.000Z' });
    data.meta.market_details!['123|moneyline|away|||'].offers = [quote('FanDuel', 'fanduel', 130)];
    expect(nbaPersonalQuote(data, '123')).toBeNull();
  });
  it('does not crash the board when an incomplete market detail has no offers', () => {
    const data = slate();
    delete (data.meta.market_details!['123|moneyline|home|||'] as { offers?: unknown }).offers;
    expect(nbaPersonalQuote(data, '123')).toBeNull();
  });
});
