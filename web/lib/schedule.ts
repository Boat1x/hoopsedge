import type { Game } from "./types";
export interface ScheduledGame {
  game_id: string; start_utc: string; home_abbr: string; away_abbr: string;
  home_name: string | null; away_name: string | null; status: string;
  home_score?: number | null; away_score?: number | null;
  home_stats?: TeamScheduleStats; away_stats?: TeamScheduleStats;
}
export interface TeamScheduleStats {
  record: string | null;
  stats: Array<{ label: string; value: string }>;
  leaders: Array<{ name: string; label: string; value: string }>;
}
export interface ScheduleDay {
  sport: "nba"; schedule_date: string; status: "verified" | "unavailable" | "not_synced";
  games: ScheduledGame[]; source: string | null; source_at: string | null;
  received_at: string | null; persisted_at?: string; source_hash: string | null;
  coverage: "complete" | "partial";
  live?: boolean;
}
export function joinSchedule(schedule: ScheduleDay, analysis: Game[]) {
  const exact = analysis.filter(g => g.slate_date === schedule.schedule_date);
  const byId = new Map(exact.map(g => [g.game_id, g]));
  const rows = schedule.games.map(game => ({ game, analysis: byId.get(game.game_id) }));
  const ids = new Set(rows.map(r => r.game.game_id));
  for (const g of exact) if (!ids.has(g.game_id)) rows.push({ game: { ...g, start_utc: g.start_utc ?? "", status: "recorded" }, analysis: g });
  return rows.sort((a,b) => a.game.start_utc.localeCompare(b.game.start_utc));
}
export function scheduleMessage(s: ScheduleDay) {
  if (s.status === "unavailable") return "Schedule unavailable";
  if (s.status === "not_synced") return "Schedule has not been synced";
  if (!s.games.length && s.coverage === "complete") return `No NBA games scheduled for ${s.schedule_date}`;
  return s.coverage === "partial" ? "Partial saved schedule" : "Saved NBA schedule";
}
