import { gameMarketsForEvent, type StoredGameMarketCapture } from './capture';
import type { NhlGame, NhlMoneylineQuote } from '../nhl/types';

/** Board quote display stays usable even when no NHL forecast was published. */
export function nhlIndependentOdds(game: NhlGame, captures: StoredGameMarketCapture[], now = Date.now(), schedule: NhlGame[] = [game]): NhlMoneylineQuote[] {
  const scheduled = ['FUT', 'PRE', 'SCHEDULED'].includes(game.state.toUpperCase());
  return gameMarketsForEvent({ sport: 'NHL', home: game.home.name, away: game.away.name, startsAt: game.startTimeUTC, status: scheduled ? 'scheduled' : 'closed' }, captures, now, schedule.map(peer => ({ sport: 'NHL', home: peer.home.name, away: peer.away.name, startsAt: peer.startTimeUTC, status: peer.state })))
    .filter(offer => offer.market === 'h2h').flatMap(offer => {
      const home = offer.sides.find(side => side.selection === 'home'), away = offer.sides.find(side => side.selection === 'away');
      return home && away ? [{ bookKey: offer.bookKey, book: offer.book, home: home.price, away: away.price,
        quotedAt: offer.quotedAt, capturedAt: offer.capturedAt, cutoffAt: new Date(Math.min(Date.parse(game.startTimeUTC), Date.parse(offer.startsAt)) - 120_000).toISOString() }] : [];
    });
}

/** One exact paired quote per book. Source time, not reload time, determines priority. */
export function mergeNhlRecordedOdds(legacy: NhlMoneylineQuote[], current: NhlMoneylineQuote[]): NhlMoneylineQuote[] {
  const books = new Map<string, NhlMoneylineQuote>();
  const conflicts = new Set<string>();
  for (const quote of [...legacy, ...current]) {
    const previous = books.get(quote.bookKey);
    if (!previous || Date.parse(quote.quotedAt) > Date.parse(previous.quotedAt)) { books.set(quote.bookKey, { ...quote, cutoffAt: previous ? new Date(Math.min(Date.parse(previous.cutoffAt), Date.parse(quote.cutoffAt))).toISOString() : quote.cutoffAt }); conflicts.delete(quote.bookKey); }
    else { books.set(quote.bookKey, { ...previous, cutoffAt: new Date(Math.min(Date.parse(previous.cutoffAt), Date.parse(quote.cutoffAt))).toISOString() }); }
    if (previous && Date.parse(quote.quotedAt) === Date.parse(previous.quotedAt) && (quote.home !== previous.home || quote.away !== previous.away)) conflicts.add(quote.bookKey);
  }
  return [...books.values()].filter(quote => !conflicts.has(quote.bookKey)).sort((a, b) => Date.parse(b.quotedAt) - Date.parse(a.quotedAt) || a.book.localeCompare(b.book));
}
