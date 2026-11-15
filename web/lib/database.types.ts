// Generated from the Supabase project (lzjcijgbukodogmlszrc) with
// generate_typescript_types, trimmed to the Database type the app uses.
// Regenerate after schema changes: `supabase gen types typescript --project-id lzjcijgbukodogmlszrc`.

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Rel = { foreignKeyName: string; columns: string[]; isOneToOne: boolean; referencedRelation: string; referencedColumns: string[] };

export type Database = {
  __InternalSupabase: { PostgrestVersion: "14.18" };
  public: {
    Tables: {
      advisor_tickets: {
        Row: { user_id: string; id: string; ticket_key: string; snapshot: Json; created_at: string };
        Insert: { user_id: string; id: string; ticket_key: string; snapshot: Json; created_at?: string };
        Update: never;
        Relationships: Rel[];
      };
      // Pending local migration 20261115160827_personal_parlays.
      personal_parlays: {
        Row: { user_id: string; id: string; sport: string; legs: Json; created_at: string };
        Insert: { user_id: string; id: string; sport: string; legs: Json; created_at?: string };
        Update: never;
        Relationships: Rel[];
      };
      quant_reports: {
        Row: {id:string;kind:string;sport:string;report:Json;created_at:string};
        Insert:never;Update:never;Relationships:Rel[];
      };
      bets: {
        Row: {
          clv: number | null; description: string; group_id: string | null; id: number; kind: string; legs: Json;
          p_fair: number | null; payout: number | null; pick_id: number | null; placed_at: string; price: number;
          result: number | null; settled_at: string | null; slate_date: string; stake: number; user_id: string;
        };
        Insert: {
          clv?: number | null; description: string; group_id?: string | null; id?: never; kind: string; legs?: Json;
          p_fair?: number | null; payout?: number | null; pick_id?: number | null; placed_at?: string; price: number;
          result?: number | null; settled_at?: string | null; slate_date: string; stake: number; user_id?: string;
        };
        Update: {
          description?: string; group_id?: string | null; price?: number; stake?: number;
        };
        Relationships: Rel[];
      };
      games: {
        Row: {
          away_abbr: string; away_name: string | null; book: string | null; book_away_ml: number | null;
          book_home_ml: number | null; book_home_spread: number | null; book_total: number | null;
          fair_home_spread: number | null; game_id: string; home_abbr: string; home_name: string | null;
          is_current: boolean; p_home_win: number | null; p_ot: number | null; proj_away: number | null;
          proj_home: number | null; proj_total: number | null; slate_date: string; start_utc: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: Rel[];
      };
      group_members: {
        Row: { group_id: string; joined_at: string; role: string; user_id: string };
        Insert: never;
        Update: never;
        Relationships: Rel[];
      };
      groups: {
        Row: { created_at: string; id: string; invite_code: string; name: string; owner_id: string };
        Insert: never;
        Update: { name?: string };
        Relationships: Rel[];
      };
      parlays: {
        Row: {
          correlation_lift: number; ev: number | null; fair_american: number; game_id: string | null; id: number;
          is_current: boolean; legs: Json; offered_american: number | null; p_hit: number; result: number | null;
          same_game: boolean; settled_at: string | null; slate_date: string; stake_frac: number;
        };
        Insert: never;
        Update: never;
        Relationships: Rel[];
      };
      picks: {
        Row: {
          athlete_id: string | null; book: string | null; closing_price: number | null; ev: number;
          fair_price: number | null; game_id: string; id: number; is_current: boolean; is_pick: boolean;
          label: string; line: number | null; market: string; p_close: number | null; p_fair: number;
          p_market: number | null; p_model: number; player: string | null; price: number; result: number | null;
          selection: string; settled_at: string | null; slate_date: string; stake_frac: number; stat: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: Rel[];
      };
      player_projections: {
        Row: {
          athlete_id: string; game_id: string; is_current: boolean; minutes: number | null; player: string;
          proj: Json; slate_date: string; status_note: string | null; team: string;
        };
        Insert: never;
        Update: never;
        Relationships: Rel[];
      };
      profiles: {
        Row: { bankroll: number; created_at: string; display_name: string; kelly_mult: number; user_id: string };
        Insert: never;
        Update: { bankroll?: number; display_name?: string; kelly_mult?: number };
        Relationships: Rel[];
      };
      sim_packs: {
        Row: { bytes: number; game_id: string; n_sims: number; pack: string; slate_date: string };
        Insert: never;
        Update: never;
        Relationships: Rel[];
      };
      slates: {
        Row: {
          blend_weights: Json; data_through: string | null; injury_notes: Json; meta: Json; min_edge: number;
          model_version: string; n_sims: number; run_at: string; slate_date: string;
        };
        Insert: never;
        Update: never;
        Relationships: Rel[];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      create_group: {
        Args: { p_name: string };
        Returns: { created_at: string; id: string; invite_code: string; name: string; owner_id: string };
      };
      get_sim_pack: { Args: { p_date: string; p_game: string }; Returns: string };
      group_leaderboard: {
        Args: { p_group: string };
        Returns: {
          avg_clv: number | null; bets: number; display_name: string; profit: number; roi: number | null;
          settled: number; staked: number; user_id: string;
        }[];
      };
      join_group: { Args: { p_code: string }; Returns: string };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
