import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { Leg } from "@/lib/legs";
import { decodePack, legOutcomes } from "@/lib/simpack";
import type { Pick } from "@/lib/types";

// The builder reads the slate through lib/data; feed it fixture games and picks.
const fx = vi.hoisted(() => ({
  picks: [] as unknown[],
  // tips well ahead: a game with no tip time can't be priced at all
  games: [
    { game_id: "401909907", home_abbr: "AAA", away_abbr: "BBB", start_utc: "2099-01-01T00:00:00Z" as string | null },
    { game_id: "401909908", home_abbr: "CCC", away_abbr: "DDD", start_utc: "2099-01-01T00:30:00Z" as string | null },
  ],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/data", async () => {
  const { readFileSync: read } = await import("node:fs");
  const { join: j } = await import("node:path");
  const dir = j(__dirname, "..", "fixtures", "sims");
  return {
    getGames: async () => fx.games,
    getTopPicks: async () => [...(fx.picks as Pick[])].sort((a, b) => b.ev - a.ev),
    getPicksForGames: async (_d: string, ids: string[]) => (fx.picks as Pick[]).filter((p) => ids.includes(p.game_id)),
    getSimPack: async (_d: string, g: string) => new Uint8Array(read(j(dir, `${g}.bin.gz`))),
  };
});

import { buildParlays, priceLegs, ToolState } from "@/lib/assistant/tools";
import { legFromPick } from "@/lib/slip";

const FIX = join(__dirname, "..", "fixtures");
const G1 = "401909907";
const G2 = "401909908";

let nextId = 1;
async function pick(leg: Leg, book: string, edge: number): Promise<Pick> {
  // price each leg at `edge` over its simulated chance, so the expected returns are known
  const p = await decodePack(readFileSync(join(FIX, "sims", `${leg.game_id}.bin.gz`)));
  const o = legOutcomes(p, leg);
  const win = o.reduce((a, v) => a + (v === 1 ? 1 : 0), 0) / p.n;
  const dec = (1 + edge) / win;
  const price = Math.round(dec >= 2 ? (dec - 1) * 100 : -100 / (dec - 1));
  return {
    id: nextId++,
    game_id: leg.game_id,
    market: leg.market,
    selection: leg.selection,
    line: leg.line,
    stat: leg.stat ?? null,
    athlete_id: leg.athlete_id ?? null,
    player: leg.athlete_id ? `P${leg.athlete_id}` : null,
    book,
    price,
    p_model: win,
    p_market: win,
    p_fair: win,
    fair_price: null,
    ev: edge,
    is_pick: edge >= 0.02,
  } as unknown as Pick;
}

const env = { date: "2026-11-02", weights: {}, minEdge: 0.02, slip: [] };

describe("parlay builder", () => {
  beforeAll(async () => {
    fx.picks = [
      await pick({ game_id: G1, market: "total", selection: "over", line: 224.5 }, "DraftKings", 0.06),
      await pick({ game_id: G1, market: "player", selection: "over", line: 26.5, stat: "pts", athlete_id: "4278073" }, "DraftKings", 0.05),
      await pick({ game_id: G1, market: "player", selection: "under", line: 3.5, stat: "ast", athlete_id: "4900671" }, "DraftKings", -0.02),
      await pick({ game_id: G2, market: "total", selection: "over", line: 207.5 }, "DraftKings", 0.04),
      await pick({ game_id: G2, market: "player", selection: "over", line: 22.5, stat: "pts", athlete_id: "4432166" }, "FanDuel", 0.08),
    ];
  });

  it("same game only keeps every leg in one game, and never prices the ticket", async () => {
    const out = await buildParlays(new ToolState(env), { legs_min: 2, legs_max: 3, same_game: "only", count: 10 });
    expect(out.parlays).toHaveLength(0);
    expect(out.near_misses).toHaveLength(0);
    expect(out.same_game_to_check.length).toBeGreaterThan(0);
    for (const p of out.same_game_to_check) {
      expect(new Set(p.slip_legs.map((l) => l.game_id)).size).toBe(1);
      expect(p.needs_quote).toBe(true);
      expect(p).not.toHaveProperty("ev_per_dollar");
      expect(p).not.toHaveProperty("book_price");
    }
  });

  it("different games never shares a game", async () => {
    const out = await buildParlays(new ToolState(env), { legs_min: 2, legs_max: 2, same_game: "never", count: 10 });
    for (const p of [...out.parlays, ...out.near_misses]) {
      const g = p.slip_legs.map((l) => l.game_id);
      expect(new Set(g).size).toBe(g.length);
    }
  });

  it("never mixes books in one parlay", async () => {
    const out = await buildParlays(new ToolState(env), { legs_min: 2, legs_max: 3, same_game: "any", count: 10 });
    const all = [...out.parlays, ...out.near_misses, ...out.same_game_to_check];
    expect(all.length).toBeGreaterThan(0);
    for (const p of all) expect(new Set(p.slip_legs.map((l) => l.book)).size).toBe(1);
    // the FanDuel leg has no FanDuel partner, so it's in nothing
    expect(all.some((p) => p.slip_legs.some((l) => l.book === "FanDuel"))).toBe(false);
  });

  it("recommends only parlays that clear the floor", async () => {
    const out = await buildParlays(new ToolState(env), { legs_min: 2, legs_max: 3, same_game: "any", count: 10 });
    for (const p of out.parlays) {
      expect(p.ev_per_dollar).toBeGreaterThanOrEqual(0.02);
      expect(p.recommended).toBe(true);
    }
    for (const p of out.near_misses) {
      expect(p.ev_per_dollar).toBeLessThan(0.02);
      expect(p.recommended).toBe(false);
    }
    // only parlays across games get a price: the book pays its leg prices multiplied
    for (const p of [...out.parlays, ...out.near_misses]) {
      const g = p.slip_legs.map((l) => l.game_id);
      expect(new Set(g).size).toBe(g.length);
    }
  });

  it("leaves out games that have started, and won't price them", async () => {
    fx.games[1].start_utc = new Date(Date.now() - 60_000).toISOString();
    try {
      const out = await buildParlays(new ToolState(env), { legs_min: 2, legs_max: 3, same_game: "any", count: 10 });
      for (const p of [...out.parlays, ...out.near_misses, ...out.same_game_to_check]) {
        expect(p.slip_legs.some((l) => l.game_id === G2)).toBe(false);
      }
      const g2 = (fx.picks as Pick[]).find((p) => p.game_id === G2)!;
      const leg = { ...legFromPick(g2), teams: { home: "CCC", away: "DDD" } };
      await expect(priceLegs(new ToolState(env), [leg])).rejects.toThrow(/has started/);
    } finally {
      fx.games[1].start_utc = "2099-01-01T00:30:00Z";
    }
  });

  it("treats a game with no tip time as unpriceable", async () => {
    fx.games[1].start_utc = null;
    try {
      const out = await buildParlays(new ToolState(env), { legs_min: 2, legs_max: 3, same_game: "any", count: 10 });
      for (const p of [...out.parlays, ...out.near_misses, ...out.same_game_to_check]) {
        expect(p.slip_legs.some((l) => l.game_id === G2)).toBe(false);
      }
    } finally {
      fx.games[1].start_utc = "2099-01-01T00:30:00Z";
    }
  });

  it("returns nothing recommended when nothing clears", async () => {
    const out = await buildParlays(new ToolState({ ...env, minEdge: 0.5 }), { legs_min: 2, legs_max: 2, count: 5 });
    expect(out.parlays).toHaveLength(0);
    expect(out.near_misses).toHaveLength(0);
    expect(out.same_game_to_check.length).toBeGreaterThan(0);
  });
});
