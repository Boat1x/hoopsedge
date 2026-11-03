import type { Database } from "./database.types";
import type { Leg } from "./legs";
import type { MarketDetail } from "./market";

type Row<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"];

export type Game = Row<"games">;
export type Pick = Row<"picks"> & { extra?: MarketDetail; book_key?: string | null; quoted_at?: string | null; source_run?: string | null;
  prediction_run_id?: string | null; quote_snapshot_id?: string | null; estimate_status?: string };
export type Bet = Row<"bets">;

export interface InjuryNote {
  game_id: string;
  team_id?: string;
  athlete_id: string;
  name: string;
  status: string;
  comment?: string;
  action: string;
}

export interface Slate {
  slate_date: string;
  run_at: string;
  model_version: string;
  data_through: string | null;
  n_sims: number;
  min_edge: number;
  blend_weights: Record<string, number>;
  injury_notes: InjuryNote[];
  meta: {
    market_details?: Record<string, MarketDetail>;
    market_details_gzip?: string;
    recommendation_status?: string;
    prediction_run_id?: string;
    quote_snapshot_id?: string;
    quote_fetched_at?: string;
    estimates_invalidated?: Record<string, string>;
    material_by_game?: Record<string, import("./material").MaterialCheck>;
    books?: string[];
    n_priced_legs?: number;
    n_picks?: number;
    odds_sources?: string[];
    data_stale_days?: number;
    book_links?: Record<string, BookLinks>;
    /** when the book prices were captured (ISO) */
    prices_at?: string;
    n_games_priced?: number;
    /** games already underway at pricing time, left off the slate */
    n_games_started?: number;
  };
}

/** A book's bet-slip links for one game: the event page, and one link per leg ('spread:home:-4.5'). */
export interface BookLinks {
  book: string;
  event: string | null;
  legs: Record<string, string>;
}

/** [mean, fair line, P(over fair line)] */
export type StatLine = [number, number, number];

export interface Projection {
  game_id: string;
  athlete_id: string;
  player: string;
  team: string;
  minutes: number | null;
  status_note: string | null;
  proj: Record<string, StatLine>;
}

export interface ParlayLeg extends Leg {
  book?: string | null;
  p_fair?: number | null;
}

export interface Parlay {
  id: number;
  same_game: boolean;
  game_id: string | null;
  legs: ParlayLeg[];
  p_hit: number;
  correlation_lift: number;
  fair_american: number;
  offered_american: number | null;
  ev: number | null;
  stake_frac: number;
}

export interface Profile {
  user_id: string;
  display_name: string;
  bankroll: number;
  kelly_mult: number;
}

export interface Group {
  id: string;
  name: string;
  invite_code: string;
  owner_id: string;
  role: string;
  members: number;
}

export interface Viewer {
  userId: string;
  email: string | null;
  profile: Profile;
  groups: Group[];
}

export interface LeaderRow {
  user_id: string;
  display_name: string;
  bets: number;
  settled: number;
  staked: number;
  profit: number;
  roi: number | null;
  avg_clv: number | null;
}

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };
