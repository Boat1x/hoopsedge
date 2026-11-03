import { verifiedMaterial } from "./fixtures/material";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { CLOSE_BEFORE_TIP_MS, isPriceable, pricingClosed, secondsUntilClose } from "@/lib/board";
import type { Leg } from "@/lib/legs";
import { decodePack, legOutcomes, type SimPack } from "@/lib/simpack";
import type { SlipLeg } from "@/lib/slip";
import { clockSkew, emptyRun, forRun, packFitsRun, withError, withLoaded } from "@/lib/slipData";
import type { Pick } from "@/lib/types";

// The four safety rules, checked where an audit found them broken: whole-ticket
// pricing, one book's current prices, closed games, and run-stamped simulations.

const FIX = join(__dirname, "..", "fixtures", "sims");
const G1 = "401909907";
const G2 = "401909908";
const RUN = "2026-11-02T20:58:36.854505+00:00";

/** A fixture pack with its manifest's run stamp set (the fixtures predate stamps). */
function stamped(gameId: string, run: string | null): Uint8Array {
  const raw = gunzipSync(readFileSync(join(FIX, `${gameId}.bin.gz`)));
  const m = raw.readUInt32LE(0);
  const manifest = JSON.parse(raw.subarray(4, 4 + m).toString());
  manifest.run = run;
  const mj = Buffer.from(JSON.stringify(manifest));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(mj.length, 0);
  return new Uint8Array(gzipSync(Buffer.concat([len, mj, raw.subarray(4 + m)])));
}

const fx = vi.hoisted(() => ({
  picks: [] as unknown[],
  games: [] as { game_id: string; home_abbr: string; away_abbr: string; start_utc: string | null; slate_date: string }[],
  // the run stamp each game's pack carries (undefined: the fixture as is, unstamped)
  packRun: {} as Record<string, string | null | undefined>,
  slate: { slate_date: "2026-11-02", meta: { prices_at: "2026-11-02T20:58:36.854505+00:00" } } as unknown,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ DEMO: true }));
vi.mock("@/lib/data", async () => {
  const { readFileSync: read } = await import("node:fs");
  const { join: j } = await import("node:path");
  const dir = j(__dirname, "..", "fixtures", "sims");
  return {
    getGames: async () => fx.games,
    getLatestSlate: async () => fx.slate,
    getSlate: async () => fx.slate,
    assertSnapshot: async () => {},
    getViewer: async () => ({ groups: [{ id: "g" }] }),
    getTopPicks: async () => [...(fx.picks as Pick[])].sort((a, b) => b.ev - a.ev),
    getPicksForGames: async (_d: string, ids: string[]) => (fx.picks as Pick[]).filter((p) => ids.includes(p.game_id)).map((p) => ({ ...p, extra: { offers: [], material: verifiedMaterial() }, quoted_at: new Date().toISOString() })),
    getSimPack: async (_d: string, g: string) =>
      g in fx.packRun ? stamped(g, fx.packRun[g] ?? null) : new Uint8Array(read(j(dir, `${g}.bin.gz`))),
  };
});

import { buildParlays, mySlip, priceParlayTool, ToolState, type ToolEnv } from "@/lib/assistant/tools";
import { GET as picksRoute } from "@/app/api/picks/[date]/route";
import { GET as packRoute } from "@/app/api/simpack/[date]/[game]/route";

let nextId = 1;
async function pick(leg: Leg, book: string, edge: number): Promise<Pick> {
  const p = await decodePack(readFileSync(join(FIX, `${leg.game_id}.bin.gz`)));
  const o = legOutcomes(p, leg);
  const win = o.reduce((a, v) => a + (v === 1 ? 1 : 0), 0) / p.n;
  const dec = (1 + edge) / win;
  const price = Math.round(dec >= 2 ? (dec - 1) * 100 : -100 / (dec - 1));
  return {
    id: nextId++, slate_date: "2026-11-02", game_id: leg.game_id, market: leg.market, selection: leg.selection, line: leg.line,
    stat: leg.stat ?? null, athlete_id: leg.athlete_id ?? null, player: leg.athlete_id ? `P${leg.athlete_id}` : null,
    source_run: RUN, book, price, p_model: win, p_market: win, p_fair: win, fair_price: null, ev: edge, is_pick: edge >= 0.02,
  } as unknown as Pick;
}

const HOUR = 3_600_000;
const T0 = Date.parse("2026-11-03T00:00:00Z"); // 7 PM ET tip
const env = (over: Partial<ToolEnv> = {}): ToolEnv => ({ date: "2026-11-02", weights: {}, minEdge: 0.02, slip: [], packRun: RUN, ...over });

beforeAll(async () => {
  fx.picks = [
    await pick({ game_id: G1, market: "total", selection: "over", line: 224.5 }, "DraftKings", 0.06),
    await pick({ game_id: G2, market: "total", selection: "over", line: 207.5 }, "DraftKings", 0.05),
  ];
});

function setGames(start1: number | null, start2: number | null) {
  const iso = (t: number | null) => (t == null ? null : new Date(t).toISOString());
  fx.games = [
    { game_id: G1, home_abbr: "CLE", away_abbr: "OKC", start_utc: iso(start1), slate_date: "2026-11-02" },
    { game_id: G2, home_abbr: "CHA", away_abbr: "DET", start_utc: iso(start2), slate_date: "2026-11-02" },
  ];
}

afterEach(() => {
  vi.restoreAllMocks();
  fx.packRun = {};
});

const ids = () => (fx.picks as Pick[]).map((p) => ({ pick_id: p.id }));

describe("closing two minutes before tip", () => {
  it("closes at two minutes before tip, after tip, and with no tip time", () => {
    const tip = new Date(T0).toISOString();
    expect(pricingClosed(tip, T0 - CLOSE_BEFORE_TIP_MS - 1)).toBe(false);
    expect(pricingClosed(tip, T0 - CLOSE_BEFORE_TIP_MS)).toBe(true);
    expect(pricingClosed(tip, T0 + 1)).toBe(true);
    expect(pricingClosed(null, 0)).toBe(true);
    expect(pricingClosed("not a time", 0)).toBe(true);
    expect(isPriceable({ start_utc: tip }, T0 - 3 * 60_000)).toBe(true);
    expect(isPriceable({ start_utc: tip }, T0 - 60_000)).toBe(false);
  });

  it("caps how long an answer may be kept at the first game's close", () => {
    const a = new Date(T0).toISOString();
    const b = new Date(T0 + HOUR).toISOString();
    expect(secondsUntilClose([a, b], T0 - CLOSE_BEFORE_TIP_MS - 90_000)).toBe(90);
    expect(secondsUntilClose([a, null], T0 - HOUR)).toBe(0);
    expect(secondsUntilClose([a], T0)).toBe(0);
  });
});

describe("the slip's clock and run data", () => {
  it("only ever moves the device clock forward", () => {
    expect(clockSkew(1_000_000, 1_000_000 - 25_000)).toBe(25_000); // device 25 s slow: corrected
    expect(clockSkew(1_000_000, 1_000_000 + 45_000)).toBe(0); // device fast, or the page took 45 s: left alone
  });

  it("drops everything loaded under an earlier run, and late answers for it", async () => {
    const pack = await decodePack(stamped(G1, "A"));
    let d = withLoaded(emptyRun("A"), "A", G1, pack, []);
    expect(d.packs.has(G1)).toBe(true);
    expect(forRun(d, "B").packs.size).toBe(0); // a new run reads as nothing loaded
    d = forRun(d, "B");
    expect(withLoaded(d, "A", G2, pack, []).packs.size).toBe(0); // a fetch for run A finishing late is ignored
    expect(withError(d, "A", G2, "x").errors.size).toBe(0);
    expect(withError(d, "B", G2, "x").errors.get(G2)).toBe("x");
  });

  it("refuses a pack from another run, or an unstamped one, once the slate is stamped", () => {
    expect(packFitsRun(RUN, RUN)).toBe(true);
    expect(packFitsRun("2026-11-02T15:02:00+00:00", RUN)).toBe(false);
    expect(packFitsRun(null, RUN)).toBe(false);
    expect(packFitsRun(undefined, RUN)).toBe(false);
    expect(packFitsRun(null, null)).toBe(true); // the demo's fixtures, which predate stamps
  });
});

describe("chat tools", () => {
  it("price with this run's simulations only", async () => {
    setGames(Date.now() + 3 * HOUR, Date.now() + 3 * HOUR);
    fx.packRun = { [G1]: RUN, [G2]: RUN };
    const ok = await priceParlayTool(new ToolState(env()), { legs: ids() });
    expect(ok.hit_chance).toBeGreaterThan(0);
    expect(ok.book_parlay_price).toBeNull();

    fx.packRun = { [G1]: "2026-11-02T15:02:00+00:00", [G2]: RUN };
    await expect(priceParlayTool(new ToolState(env()), { legs: ids() })).rejects.toThrow(/different run/);
    fx.packRun = { [G1]: null, [G2]: RUN };
    await expect(priceParlayTool(new ToolState(env()), { legs: ids() })).rejects.toThrow(/different run/);
    // the demo's slate has no stamp, and its packs none either
    fx.packRun = {};
    const savedPicks = fx.picks;
    fx.picks = (fx.picks as Pick[]).map((p) => ({ ...p, source_run: null }));
    const demo = await priceParlayTool(new ToolState(env({ packRun: null })), { legs: ids() });
    expect(demo.hit_chance).toBeGreaterThan(0);
    fx.picks = savedPicks;
  });

  it("leave a game with another run's simulations out of built parlays", async () => {
    setGames(Date.now() + 3 * HOUR, Date.now() + 3 * HOUR);
    const q = { legs_min: 2, legs_max: 2, same_game: "never" as const, count: 10 };
    fx.packRun = { [G1]: RUN, [G2]: RUN };
    const both = await buildParlays(new ToolState(env()), q);
    expect(both.candidates.length).toBeGreaterThan(0); // the pair is built when both fit
    fx.packRun = { [G1]: "2026-11-02T15:02:00+00:00", [G2]: RUN };
    const out = await buildParlays(new ToolState(env()), q);
    expect(out.candidates.length).toBe(0);
  });

  it("check the clock at every call, not once per chat", async () => {
    const t = Date.now();
    setGames(t + 5 * 60_000, t + 5 * HOUR); // G1 tips in five minutes
    fx.packRun = { [G1]: RUN, [G2]: RUN };
    const st = new ToolState(env());
    expect((await priceParlayTool(st, { legs: ids() })).hit_chance).toBeGreaterThan(0);
    vi.spyOn(Date, "now").mockReturnValue(t + 4 * 60_000); // a minute before tip: closed
    await expect(priceParlayTool(st, { legs: ids() })).rejects.toThrow(/tips off within two minutes/);
  });

  it("leave spreads out of the user's slip", async () => {
    setGames(Date.now() + 3 * HOUR, Date.now() + 3 * HOUR);
    fx.packRun = { [G1]: RUN, [G2]: RUN };
    const spread = {
      game_id: G1, market: "spread", selection: "home", line: -4.5, price: -110, priceText: "-110", pickId: null,
      teams: { home: "AAA", away: "BBB" }, book: "DraftKings",
    } as unknown as SlipLeg;
    await expect(mySlip(new ToolState(env({ slip: [spread] })))).rejects.toThrow(/unsupported leg/);
    const p = fx.picks[1] as Pick;
    const total = {
      game_id: p.game_id, market: "total", selection: "over", line: p.line, price: p.price, priceText: String(p.price),
      pickId: p.id, teams: { home: "CCC", away: "DDD" }, book: "DraftKings",
    } as unknown as SlipLeg;
    await expect(mySlip(new ToolState(env({ slip: [spread, total] })))).rejects.toThrow(/unsupported leg/);
  });
});

describe("API routes", () => {
  const req = (u: string) => new Request(`http://x${u}`);
  const params = <T,>(p: T) => ({ params: Promise.resolve(p) });

  it("refuse a game whose pricing has closed", async () => {
    setGames(Date.now() - 10 * 60_000, null); // G1 tipped ten minutes ago; G2 has no tip time
    for (const g of [G1, G2]) {
      const r = await picksRoute(req(`/api/picks/2026-11-02?g=${g}`), params({ date: "2026-11-02" }));
      expect(r.status).toBe(409);
      expect(r.headers.get("cache-control")).toBe("no-store");
      const s = await packRoute(req(`/api/simpack/2026-11-02/${g}`), params({ date: "2026-11-02", game: g }));
      expect(s.status).toBe(409);
    }
    const unknown = await picksRoute(req(`/api/picks/2026-11-02?g=999`), params({ date: "2026-11-02" }));
    expect(unknown.status).toBe(404);
  });

  it("serve an open game with its run, kept no longer than its close", async () => {
    fx.packRun = { [G1]: RUN, [G2]: RUN };
    setGames(Date.now() + CLOSE_BEFORE_TIP_MS + 100_000, Date.now() + 3 * HOUR);
    const r = await picksRoute(req(`/api/picks/2026-11-02?g=${G1}`), params({ date: "2026-11-02" }));
    expect(r.status).toBe(200);
    expect(r.headers.get("x-prices-at")).toBe(RUN);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    const s = await packRoute(req(`/api/simpack/2026-11-02/${G2}`), params({ date: "2026-11-02", game: G2 }));
    expect(s.status).toBe(200);
    expect(s.headers.get("cache-control")).toBe("private, no-store");
  });
});

// keep the type import used (SimPack shapes the run data)
export type _Pack = SimPack;
