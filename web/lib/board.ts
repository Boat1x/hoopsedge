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
 * Games that can still be priced: a known tip time still ahead. The model only
 * prices games before tip (after it the book's prices are in-game and the
 * simulation is pregame), and a game with no tip time is never priced either,
 * the same rule as the pipeline and the slip.
 */
export function isPriceable(g: Pick<Game, "start_utc">, now = Date.now()): boolean {
  return !!g.start_utc && new Date(g.start_utc).getTime() > now;
}

export function openGameIds(games: Pick<Game, "game_id" | "start_utc">[], now = Date.now()): Set<string> {
  return new Set(games.filter((g) => isPriceable(g, now)).map((g) => g.game_id));
}
