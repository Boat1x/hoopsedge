// A bet leg, in the same shape the pipeline grades (hoopsedge.parlay.legs).

export type Market = "spread" | "moneyline" | "total" | "team_total" | "player";

export interface Leg {
  game_id: string;
  market: Market;
  /** home/away, over/under, home_over/home_under/away_over/away_under */
  selection: string;
  /** handicap for the selected side, the total, or the prop line; null for moneylines */
  line: number | null;
  stat?: string | null;
  athlete_id?: string | null;
  player?: string | null;
  /** book price the user took or entered for this leg (optional) */
  price?: number | null;
  label?: string;
}

export const STATS: { key: string; name: string; short: string }[] = [
  { key: "pts", name: "Points", short: "PTS" },
  { key: "reb", name: "Rebounds", short: "REB" },
  { key: "ast", name: "Assists", short: "AST" },
  { key: "fg3m", name: "Threes", short: "3PM" },
  { key: "pra", name: "Pts+Reb+Ast", short: "PRA" },
  { key: "pr", name: "Pts+Reb", short: "P+R" },
  { key: "pa", name: "Pts+Ast", short: "P+A" },
  { key: "ra", name: "Reb+Ast", short: "R+A" },
  { key: "stl", name: "Steals", short: "STL" },
  { key: "blk", name: "Blocks", short: "BLK" },
  { key: "tov", name: "Turnovers", short: "TOV" },
];

export const statName = (k: string | null | undefined) => STATS.find((s) => s.key === k)?.name ?? k ?? "";
export const statShort = (k: string | null | undefined) => STATS.find((s) => s.key === k)?.short ?? k ?? "";

function signed(x: number): string {
  if (x === 0) return "PK";
  const s = Number.isInteger(x) ? x.toFixed(0) : x.toFixed(1);
  return x > 0 ? `+${s}` : s;
}

export function legLabel(leg: Leg, teams: { home: string; away: string }): string {
  const side = (s: string) => (s.startsWith("home") ? teams.home : teams.away);
  switch (leg.market) {
    case "spread":
      return `${side(leg.selection)} ${signed(leg.line ?? 0)}`;
    case "moneyline":
      return `${side(leg.selection)} to win`;
    case "total":
      return `${leg.selection === "over" ? "Over" : "Under"} ${leg.line}`;
    case "team_total": {
      const [t, ou] = leg.selection.split("_");
      return `${side(t)} ${ou === "over" ? "over" : "under"} ${leg.line}`;
    }
    case "player":
      return `${leg.player ?? "Player"} ${leg.selection === "over" ? "over" : "under"} ${leg.line} ${statName(leg.stat).toLowerCase()}`;
  }
}

/** Two legs that can't both be in one same-game parlay (same market on the same thing). */
export function conflicts(a: Leg, b: Leg): boolean {
  if (a.game_id !== b.game_id || a.market !== b.market) return false;
  if (a.market === "player") return a.athlete_id === b.athlete_id && a.stat === b.stat;
  if (a.market === "team_total") return a.selection.split("_")[0] === b.selection.split("_")[0];
  return true;
}

export function sameLeg(a: Leg, b: Leg): boolean {
  return (
    a.game_id === b.game_id &&
    a.market === b.market &&
    a.selection === b.selection &&
    (a.line ?? null) === (b.line ?? null) &&
    (a.stat ?? null) === (b.stat ?? null) &&
    (a.athlete_id ?? null) === (b.athlete_id ?? null)
  );
}

/** The backtest's learned weight on the model, by market (and by stat for player props). */
export function modelWeight(
  market: Market,
  weights: Record<string, number> | null | undefined,
  stat?: string | null,
): number {
  const byStat = market === "player" && stat ? weights?.[`player_${stat}`] : undefined;
  if (typeof byStat === "number") return byStat;
  const w = weights?.[market];
  return typeof w === "number" ? w : market === "player" ? 0.35 : 0.1;
}
