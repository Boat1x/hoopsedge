import type { Game, InjuryNote } from "./types";

/** "CLE -4" style: the favorite with a negative number. */
export function favoriteLine(g: Pick<Game, "home_abbr" | "away_abbr">, homeSpread: number | null): string {
  if (homeSpread == null || !Number.isFinite(homeSpread)) return "n/a";
  if (homeSpread === 0) return "PK";
  const v = Math.abs(homeSpread);
  const s = Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1);
  return homeSpread < 0 ? `${g.home_abbr} -${s}` : `${g.away_abbr} -${s}`;
}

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
 * Games that haven't tipped. The model only prices games before tip: after it,
 * the book's prices are in-game and the simulation is pregame, so a started
 * game's picks are hidden and its legs can't be priced.
 */
export function openGameIds(games: Pick<Game, "game_id" | "start_utc">[], now = Date.now()): Set<string> {
  return new Set(games.filter((g) => !hasStarted(g, now)).map((g) => g.game_id));
}
