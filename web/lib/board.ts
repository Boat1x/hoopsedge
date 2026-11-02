import type { Game, InjuryNote } from "./types";

export function favoriteWin(g: Pick<Game, "home_abbr" | "away_abbr" | "p_home_win">): { team: string; p: number } | null {
  if (g.p_home_win == null) return null;
  return g.p_home_win >= 0.5 ? { team: g.home_abbr, p: g.p_home_win } : { team: g.away_abbr, p: 1 - g.p_home_win };
}

export function outsByGame(notes: InjuryNote[] | null | undefined): Map<string, InjuryNote[]> {
  const m = new Map<string, InjuryNote[]>();
  for (const n of notes ?? []) {
    if (n.action !== "excluded") continue;
    const arr = m.get(String(n.game_id)) ?? [];
    arr.push(n);
    m.set(String(n.game_id), arr);
  }
  return m;
}

export function flaggedByGame(notes: InjuryNote[] | null | undefined): Map<string, InjuryNote[]> {
  const m = new Map<string, InjuryNote[]>();
  for (const n of notes ?? []) {
    if (n.action === "excluded") continue;
    const arr = m.get(String(n.game_id)) ?? [];
    arr.push(n);
    m.set(String(n.game_id), arr);
  }
  return m;
}

export function hasStarted(g: Pick<Game, "start_utc">, now = Date.now()): boolean {
  return !!g.start_utc && new Date(g.start_utc).getTime() <= now;
}

/**
 * Pricing closes this long before tip, as in the pipeline (`still_open`): it
 * covers a device clock a little off, a page that took a while to load and the
 * slip's clock ticking every few seconds, so nothing is priced at or after tip.
 */
export const CLOSE_BEFORE_TIP_MS = 2 * 60_000;

/** Pricing for a game with this tip time (ISO) has closed: within two minutes of tip, after it, or no tip time. */
export function pricingClosed(startUtc: string | null | undefined, now = Date.now()): boolean {
  if (!startUtc) return true;
  const t = new Date(startUtc).getTime();
  return !Number.isFinite(t) || t - CLOSE_BEFORE_TIP_MS <= now;
}

/**
 * Games that can still be priced: a known tip time more than two minutes away.
 * The model only prices games before tip (after it the book's prices are
 * in-game and the simulation is pregame), and a game with no tip time is never
 * priced either, the same rule as the pipeline and the slip.
 */
export function isPriceable(g: Pick<Game, "start_utc">, now = Date.now()): boolean {
  return !pricingClosed(g.start_utc, now);
}

/** Whole seconds until pricing closes for the first of these games to close; 0 if any already has. */
export function secondsUntilClose(starts: (string | null | undefined)[], now = Date.now()): number {
  let first = Infinity;
  for (const s of starts) {
    if (pricingClosed(s, now)) return 0;
    first = Math.min(first, (new Date(s!).getTime() - CLOSE_BEFORE_TIP_MS - now) / 1000);
  }
  return Number.isFinite(first) ? Math.max(0, Math.floor(first)) : 0;
}

export function openGameIds(games: Pick<Game, "game_id" | "start_utc">[], now = Date.now()): Set<string> {
  return new Set(games.filter((g) => isPriceable(g, now)).map((g) => g.game_id));
}
