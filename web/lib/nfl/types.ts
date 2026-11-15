export type NflView = "board" | "picks" | "research" | "results";
export interface NflTeam { id: string; abbr: string; name: string; record: string; score: number | null }
export interface NflLeader { category: string; name: string; teamId: string; display: string }
export interface NflGame {
  id: string; startsAt: string; season: number; seasonType: number; week: number;
  status: "scheduled" | "live" | "final" | "postponed" | "unavailable";
  statusText: string; home: NflTeam; away: NflTeam; neutral: boolean;
  venue: string; broadcast: string; leaders: NflLeader[];
}
export interface NflForm {
  games: number; wins: number; losses: number; ties: number;
  scored: number; allowed: number; recent: NflGame[];
}
export interface NflProjection {
  homePoints: number; awayPoints: number; total: number;
  homeForm: NflForm; awayForm: NflForm;
}
export interface NflAnalysis { game: NflGame; projection: NflProjection | null; reason: string | null; homeForm: NflForm; awayForm: NflForm; markets?: import("./markets").NflGameMarket[] }
export interface NflSource { url: string; fetchedAt: string }
export interface NflSlate {
  sport: "NFL"; source: "espn" | "demo"; date: string; weekStart: string; weekEnd: string;
  generatedAt: string; status: "ready" | "partial" | "empty" | "unavailable";
  games: NflAnalysis[]; warnings: string[]; sources: NflSource[];
}
