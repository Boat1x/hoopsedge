import "server-only";

// Demo data source: web/fixtures (written by scripts/export_web_fixtures.py).
// Same shapes as the database rows, plus a pretend viewer, group and bets so
// every page can be looked at without signing in. Never used on Vercel.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Bet, Game, LeaderRow, Parlay, Pick, Projection, Slate, Viewer } from "./types";

const ANALYSIS_FIXTURE = process.env.HOOPSEDGE_ANALYSIS_FIXTURE === "1" && !process.env.VERCEL;
const FIX = ANALYSIS_FIXTURE ? join(process.cwd(), "tests", "fixtures", "analysis")
  : !process.env.VERCEL && process.env.HOOPSEDGE_UI_FIXTURE === "1" ? join(process.cwd(), "tests", "generated") : join(process.cwd(), "fixtures");

interface Payload {
  slate: Omit<Slate, "run_at">;
  games: Omit<Game, "slate_date" | "is_current">[];
  projections: Projection[];
  picks: Omit<Pick, "id" | "slate_date" | "is_current" | "result" | "closing_price" | "p_close" | "settled_at">[];
  parlays: Omit<Parlay, "id">[];
}

let cached: Payload | null = null;
// One clock anchor keeps the schedule, game detail and slip on the same exact fixture tip.
const demoStartedAt = Date.now();
function payload(): Payload {
  cached ??= JSON.parse(readFileSync(join(FIX, "slate.json"), "utf8")) as Payload;
  return cached;
}

const date = () => payload().slate.slate_date;

export const demo = {
  schedule(day: string): import("./schedule").ScheduleDay | null {
    const file = join(FIX, "schedules.json");
    if (process.env.HOOPSEDGE_DATE_FIXTURE === "1" && existsSync(file)) return JSON.parse(readFileSync(file, "utf8"))[day] ?? null;
    if (day !== date()) return null;
    return { sport: "nba", schedule_date: day, status: "verified", coverage: "complete", source: "Labeled local fixture", source_at: null, received_at: null, source_hash: null,
      games: this.games().map(g => ({ game_id: g.game_id, start_utc: g.start_utc ?? "", home_abbr: g.home_abbr, away_abbr: g.away_abbr, home_name: g.home_name, away_name: g.away_name, status: "fixture" })) };
  },
  nextGameDay(day: string): string | null {
    const file = join(FIX, "schedules.json");
    if (process.env.HOOPSEDGE_DATE_FIXTURE !== "1" || !existsSync(file)) return null;
    const rows = JSON.parse(readFileSync(file, "utf8"));
    return Object.keys(rows).sort().find(d => d > day && rows[d].status === "verified" && rows[d].games.length) ?? null;
  },
  viewer(): Viewer {
    return {
      userId: "00000000-0000-4000-8000-000000000001",
      email: "demo@example.test",
      profile: { user_id: "00000000-0000-4000-8000-000000000001", display_name: "Ryan", bankroll: 1000, kelly_mult: 0.25 },
      groups: [
        { id: "demo-group", name: "Thursday crew", invite_code: "3f9a0c71d2be", owner_id: "00000000-0000-4000-8000-000000000001", role: "owner", members: 4 },
      ],
    };
  },
  slate(): Slate {
    const s = payload().slate;
    return { ...s, run_at: (s as Slate).run_at ?? s.meta?.prices_at ?? `${s.slate_date}T15:48:00Z` } as Slate;
  },
  games(): Game[] {
    // keep the fixture's tips a few hours ahead, so the demo never shows every game as started
    const tips = payload().games.map((g) => (g.start_utc ? new Date(g.start_utc).getTime() : NaN)).filter(Number.isFinite);
    const shift = !ANALYSIS_FIXTURE && tips.length ? Math.max(0, demoStartedAt + 3 * 3_600_000 - Math.min(...tips)) : 0;
    return payload().games.map(
      (g) =>
        ({
          ...g,
          start_utc: g.start_utc ? new Date(new Date(g.start_utc).getTime() + shift).toISOString() : g.start_utc,
          slate_date: date(),
          is_current: true,
        }) as Game,
    );
  },
  projections(gameId: string): Projection[] {
    return payload().projections.filter((p) => p.game_id === gameId);
  },
  picks(): Pick[] {
    return payload().picks.map(
      (p, i) =>
        ({ ...p, id: i + 1, slate_date: date(), is_current: true, result: null, closing_price: null, p_close: null, settled_at: null }) as Pick,
    );
  },
  parlays(): Parlay[] {
    return payload().parlays.map((p, i) => ({ ...p, id: i + 1 }));
  },
  simPack(gameId: string): Uint8Array | null {
    const f = join(FIX, "sims", `${gameId}.bin.gz`);
    return existsSync(f) ? new Uint8Array(readFileSync(f)) : null;
  },
  bets(): Bet[] {
    const g = this.games();
    const a = g[0];
    const b = g[1] ?? g[0];
    const base = { user_id: this.viewer().userId, group_id: "demo-group", pick_id: null, settled_at: null };
    return [
      { ...base, id: 3, kind: "sgp", slate_date: date(), placed_at: `${date()}T17:02:00Z`, description: `${a.away_abbr} at ${a.home_abbr}: Over ${a.book_total ?? 225.5} + Shai Gilgeous-Alexander over 25.5 points`, legs: [], price: 265, stake: 5, p_fair: 0.262, result: null, payout: null, clv: null },
      { ...base, id: 2, kind: "straight", slate_date: "2026-11-01", placed_at: "2026-11-01T22:40:00Z", description: `${b.away_abbr} at ${b.home_abbr}: Under 226.5`, legs: [], price: -108, stake: 20, p_fair: 0.531, result: 1, payout: 38.52, clv: 0.021, settled_at: "2026-11-02T15:45:00Z" },
      { ...base, id: 1, kind: "straight", slate_date: "2026-10-31", placed_at: "2026-10-31T23:05:00Z", description: "Under 231.5", legs: [], price: -110, stake: 20, p_fair: 0.512, result: -1, payout: 0, clv: -0.008, settled_at: "2026-11-01T15:45:00Z" },
    ] as Bet[];
  },
  leaderboard(): LeaderRow[] {
    return [
      { user_id: "u2", display_name: "Marcus", bets: 14, settled: 12, staked: 240, profit: 31.4, roi: 0.131, avg_clv: 0.012 },
      { user_id: this.viewer().userId, display_name: "Ryan", bets: 3, settled: 2, staked: 40, profit: -1.48, roi: -0.037, avg_clv: 0.0065 },
      { user_id: "u3", display_name: "Dev", bets: 9, settled: 9, staked: 180, profit: -22.7, roi: -0.126, avg_clv: -0.018 },
      { user_id: "u4", display_name: "Jordan", bets: 0, settled: 0, staked: 0, profit: 0, roi: null, avg_clv: null },
    ];
  },
};
