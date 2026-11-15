import type { ScheduledGame } from '../schedule';
import type { PersonalPickGame } from '../personalPicks';
import { gameMarketsForEvent, type RecordedGameMarket, type StoredGameMarketCapture } from './capture';

export function nbaIndependentMarkets(game: ScheduledGame, captures: StoredGameMarketCapture[], now = Date.now(), schedule: ScheduledGame[] = [game]): RecordedGameMarket[] {
  return gameMarketsForEvent({ sport: 'NBA', home: game.home_name || game.home_abbr, away: game.away_name || game.away_abbr,
    startsAt: game.start_utc, status: ['scheduled', 'pre'].includes(game.status.toLowerCase()) ? 'scheduled' : 'closed' }, captures, now, schedule.map(peer => ({ sport: 'NBA', home: peer.home_name || peer.home_abbr, away: peer.away_name || peer.away_abbr, startsAt: peer.start_utc, status: peer.status })));
}

/** Personal winner arithmetic needs a paired price, never a probability or EV. */
export function nbaIndependentWinnerQuote(markets: RecordedGameMarket[], fallback: PersonalPickGame['quote'] = null): PersonalPickGame['quote'] {
  const quotes: Array<NonNullable<PersonalPickGame['quote']>> = markets.filter(market => market.market === 'h2h').flatMap(market => {
    const home = market.sides.find(side => side.selection === 'home'), away = market.sides.find(side => side.selection === 'away');
    return home && away ? [{ book: market.book, home: home.price, away: away.price, quotedAt: market.quotedAt, cutoffAt: new Date(Date.parse(market.startsAt) - 120_000).toISOString() }] : [];
  });
  if (fallback) quotes.push(fallback);
  const selected = quotes.sort((a, b) => Date.parse(b.quotedAt) - Date.parse(a.quotedAt) || Number(b.book === 'DraftKings') - Number(a.book === 'DraftKings') || a.book.localeCompare(b.book))[0];
  if (!selected) return null;
  const cutoff = Math.min(selected.cutoffAt ? Date.parse(selected.cutoffAt) : Infinity, ...markets.map(market => Date.parse(market.startsAt) - 120_000));
  return Number.isFinite(cutoff) ? { ...selected, cutoffAt: new Date(cutoff).toISOString() } : selected;
}
