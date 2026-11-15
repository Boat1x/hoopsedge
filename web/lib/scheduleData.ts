import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseServer } from "./supabase/server";
import { DEMO } from "./env";
import { demo } from "./demo";
import { easternDate } from "./slateDate";
import type { ScheduleDay } from "./schedule";
import { getLiveNbaSchedule } from './nbaLive';
import { shiftDate } from './slateDate';
export const getSchedule = cache(async (date: string, sport = "nba"): Promise<ScheduleDay> => {
  const empty: ScheduleDay = { sport: "nba", schedule_date: date, status: "not_synced", games: [], source: null, source_at: null, received_at: null, source_hash: null, coverage: "partial" };
  if (sport !== "nba") return empty;
  if (DEMO) return demo.schedule(date) ?? empty;
  // A missed publisher run must not make today's games and actual stats disappear.
  // Historical reads retain their recorded point-in-time schedule.
  const today = easternDate();
  if (date >= today && date <= shiftDate(today, 28)) {
    try {
      // The live reader awaits recovery when Next returns an expired receipt.
      // Only a failed recovery falls back; saved evidence keeps its original time.
      return await getLiveNbaSchedule(date);
    } catch { /* Fall back to an explicitly saved schedule, never a fake empty day. */ }
  }
  try {
    const db = await supabaseServer() as unknown as SupabaseClient;
    const { data, error } = await db.from("schedule_days").select("*").eq("sport", sport).eq("schedule_date", date).maybeSingle();
    if (error) return { ...empty, status: "unavailable" };
    if (!data) return empty;
    // Invalid persisted rows are NOT evidence of an empty day.
    if (!Array.isArray(data.games) || data.games.some((g: {game_id?: string; start_utc?: string}) => !g.game_id || !g.start_utc || easternDate(new Date(g.start_utc)) !== date)) return { ...empty, status: "unavailable" };
    return data as ScheduleDay;
  } catch { return { ...empty, status: "unavailable" }; }
});
export const getNextGameDay = cache(async (date: string): Promise<string | null> => {
  if (DEMO) return demo.nextGameDay(date);
  try {
    const db = await supabaseServer() as unknown as SupabaseClient;
    const { data, error } = await db.from("schedule_days").select("schedule_date").eq("sport", "nba").eq("status", "verified").gt("schedule_date", date).not("games", "eq", "[]").order("schedule_date").limit(1).maybeSingle();
    return error ? null : data?.schedule_date ?? null;
  } catch { return null; }
});
