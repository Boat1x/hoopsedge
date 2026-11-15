/** Personal selections are independent of model recommendations and sportsbook execution. */
export type PickSport = 'NBA' | 'NHL' | 'NFL';
export type PickSide = 'home' | 'away';
export interface PersonalPickGame {
  id: string;
  startTime: string | null;
  status: 'scheduled' | 'live' | 'final' | 'postponed' | 'cancelled' | 'unknown';
  home: { id: string; name: string; abbr: string };
  away: { id: string; name: string; abbr: string };
  homeScore?: number | null;
  awayScore?: number | null;
  homeProbability?: number | null;
  summary?: string;
  detailHref?: string;
  quote?: { book: string; home: number; away: number; quotedAt: string; cutoffAt?: string } | null;
}
export interface PersonalSelection { gameId: string; side: PickSide }
export interface PersonalTicket {
  id: string; createdAt: string; sport: PickSport;
  legs: Array<PersonalSelection & { label: string; matchup: string; startTime: string }>;
}

export function canSelectGame(game: PersonalPickGame, now: number): boolean {
  return game.status === 'scheduled' && Number.isFinite(Date.parse(game.startTime ?? ''))
    && Date.parse(game.startTime!) > now + 120_000;
}

export function validSelections(value: unknown): PersonalSelection[] {
  if (!Array.isArray(value)) return [];
  const unique = new Map<string, PersonalSelection>();
  for (const row of value.slice(0, 100)) {
    if (row && typeof row.gameId === 'string' && row.gameId.length < 100 && (row.side === 'home' || row.side === 'away')) {
      unique.set(row.gameId, { gameId: row.gameId, side: row.side });
    }
  }
  return [...unique.values()];
}

export function activeSelections(selections: PersonalSelection[], games: PersonalPickGame[], now: number) {
  const byId = new Map(games.map(game => [game.id, game]));
  return validSelections(selections).filter(pick => {
    const game = byId.get(pick.gameId);
    return game && canSelectGame(game, now);
  });
}

/** Bounded, deterministic, one selection per game. No same-game independence assumption. */
export function buildPersonalParlays(selections: PersonalSelection[], size: number, limit = 60): PersonalSelection[][] {
  const picks = validSelections(selections);
  if (!Number.isInteger(size) || size < 2 || size > 8 || size > picks.length) return [];
  const result: PersonalSelection[][] = [];
  const cap = Math.max(0, Math.min(60, Math.floor(limit)));
  function visit(offset: number, legs: PersonalSelection[]) {
    if (result.length >= cap) return;
    if (legs.length === size) { result.push([...legs]); return; }
    for (let i = offset; i <= picks.length - (size - legs.length) && result.length < cap; i++) visit(i + 1, [...legs, picks[i]]);
  }
  visit(0, []);
  return result;
}

export function readPersonalTickets(value: unknown, sport: PickSport): PersonalTicket[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).filter((ticket): ticket is PersonalTicket => ticket && typeof ticket.id === 'string'
    && ticket.sport === sport && Number.isFinite(Date.parse(ticket.createdAt)) && Array.isArray(ticket.legs)
    && ticket.legs.length >= 2 && ticket.legs.length <= 8 && ticket.legs.every((leg: PersonalTicket['legs'][number]) => leg
      && typeof leg.gameId === 'string' && (leg.side === 'home' || leg.side === 'away')
      && typeof leg.label === 'string' && leg.label.length <= 200 && typeof leg.matchup === 'string'
      && leg.matchup.length <= 300 && Number.isFinite(Date.parse(leg.startTime))));
}

export function ticketText(ticket: PersonalTicket): string {
  return `Slide · ${ticket.sport} · ${ticket.legs.length}-leg personal parlay\n${ticket.legs.map(leg => `${leg.label} to win (${leg.matchup})`).join('\n')}\nPersonal picks. Confirm availability and the full ticket price at your sportsbook. No bet has been placed.`;
}

export function personalParlayPrice(picks: PersonalSelection[], games: PersonalPickGame[], now: number): { book: string; decimal: number; american: number } | null {
  if (picks.length < 2 || validSelections(picks).length !== picks.length || activeSelections(picks, games, now).length !== picks.length) return null;
  let book: string | undefined, decimal = 1;
  for (const pick of picks) {
    const quote = games.find(game => game.id === pick.gameId)?.quote;
    if (!quote || !quote.book || (book && quote.book !== book)
      || quote.cutoffAt != null && (!Number.isFinite(Date.parse(quote.cutoffAt)) || now >= Date.parse(quote.cutoffAt))) return null;
    const at = Date.parse(quote.quotedAt), price = quote[pick.side];
    if (!Number.isFinite(at) || at > now || now - at > 20 * 60_000 || !Number.isFinite(price) || Math.abs(price) < 100) return null;
    book = quote.book;
    decimal *= price > 0 ? 1 + price / 100 : 1 + 100 / -price;
  }
  if (!book || !Number.isFinite(decimal)) return null;
  return { book, decimal, american: Math.round(decimal >= 2 ? (decimal - 1) * 100 : -100 / (decimal - 1)) };
}
