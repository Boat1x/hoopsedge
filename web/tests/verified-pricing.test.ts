import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifiedAnswer, priceWasSupplied } from "@/lib/assistant/verified";
import { freshQuote, safeBookLink } from "@/lib/market";
import { decodePack } from "@/lib/simpack";
import { priceSlip, ticketEV, matchPick, type SlipLeg } from "@/lib/slip";
import type { Pick } from "@/lib/types";

const gid = "401909907";
const load = () => decodePack(readFileSync(join(__dirname, "../fixtures/sims", `${gid}.bin.gz`)));
const leg = { game_id: gid, market: "moneyline", selection: "home", line: null, priceText: "+150", pickId: null } as SlipLeg;

describe("verified pricing boundaries", () => {
  it("does not publish an invented model response, a guessed price, or a recommended stake", () => {
    expect(verifiedAnswer([])).not.toMatch(/\d/);
    expect(priceWasSupplied(250, "the chance is 250%" )).toBe(false);
    expect(priceWasSupplied(250, "The ticket is +250 at my book")).toBe(true);
    expect(priceWasSupplied(250, "Build a ticket")).toBe(false);
    const reply = verifiedAnswer([{ name: "price_parlay", data: { hit_chance: .25, fair_price: 300, ev_per_dollar: null, price_used_for_ev: null } }]);
    expect(reply).toContain("25.0%");
    expect(reply).toContain("No verified ticket quote");
    expect(reply).toContain("No recommended stake");
  });

  it("refuses stale, missing and future source timestamps", () => {
    const now = Date.now();
    expect(freshQuote(new Date(now - 19*60_000).toISOString(), now)).toBe(true);
    expect(freshQuote(new Date(now - 20*60_000).toISOString(), now)).toBe(false);
    expect(freshQuote(new Date(now + 61_000).toISOString(), now)).toBe(false);
    expect(freshQuote(null, now)).toBe(false);
    expect(safeBookLink("javascript:alert(1)")).toBeNull();
    expect(safeBookLink("https://fanduel.com.evil.test/")).toBeNull();
    expect(safeBookLink("https://{state}.betparx.com/event/1")).toBeNull();
    expect(safeBookLink("https://sportsbook.caesars.com/us/%7Bstate%7D/bet/1")).toBeNull();
    expect(safeBookLink("https://sportsbook.draftkings.com/?outcomes=verified")).toBe("https://sportsbook.draftkings.com/?outcomes=verified");
  });

  it("checks game identity and run identity for every simulation", async () => {
    const pack = await load();
    expect(() => priceSlip([leg], new Map([[gid, { ...pack, run: "a" }]]), new Map([[gid, [{ ...leg, source_run: "b" } as unknown as Pick]]]), {})).toThrow(/different model runs/);
    expect(() => priceSlip([leg], new Map([[gid, { ...pack, gameId: "wrong" }]]), new Map(), {})).toThrow(/match/);
    expect(() => priceSlip([leg, { ...leg, game_id: "other" }], new Map([[gid, { ...pack, run: "a" }], ["other", { ...pack, gameId: "other", run: "b" }]]), new Map(), {})).toThrow(/different model runs/);
  });

  it("preserves model analysis but rejects vanished quotes and unknown timestamps for EV", async () => {
    const pack = await load();
    const unquoted = priceSlip([{ ...leg, book: "Missing" }], new Map([[gid, pack]]), new Map(), {});
    expect(unquoted.pHit).toBeGreaterThan(0);
    expect(unquoted.quoteEligible).toEqual([false]);
    const row = { ...leg, source_run: "a", price: 150 } as unknown as Pick;
    expect(priceSlip([leg], new Map([[gid, { ...pack, run: "a" }]]), new Map([[gid, [row]]]), {}).quoteEligible).toEqual([false]);
  });

  it("can explore an unquoted candidate without using its stale price", async () => {
    const pack = await load();
    const candidate = { ...leg, book: "Missing", priceText: "+99999" };
    const value = priceSlip([candidate], new Map([[gid, pack]]), new Map(), {}, { modelOnly: true });
    expect(value.pHit).toBeCloseTo(value.pModel, 12);
    expect(value.bookParlay).toBeNull();
    expect(priceSlip([candidate], new Map([[gid, pack]]), new Map(), {}).quoteEligible).toEqual([false]);
    expect(() => priceSlip([candidate], new Map([[gid, { ...pack, gameId: "wrong" }]]), new Map(), {}, { modelOnly: true })).toThrow(/match/);
  });

  it("keeps the selected sportsbook's exact price", () => {
    const p = { ...leg, book: "DraftKings", price: -110, extra: { offers: [{ book: "FanDuel", price: 105, estimated_ev: .1, quoted_at: "2026-11-02T22:00:00Z" }] } } as unknown as Pick;
    const chosen = matchPick([p], { ...leg, book: "FanDuel" } as SlipLeg);
    expect(chosen?.book).toBe("FanDuel");
    expect(chosen?.price).toBe(105);
    expect(matchPick([p], { ...leg, book: "Missing book" } as SlipLeg)).toBeUndefined();
  });

  it("does not invent SGP void payouts and uses a price-independent single-leg fair value", async () => {
    const pack = await load();
    const p = priceSlip([leg], new Map([[gid, pack]]), new Map(), {});
    expect(p.fairDecimal).toBeCloseTo((1-p.legPush[0])/p.pHit, 12);
    expect(ticketEV(p, 150, 1)).toBeCloseTo(p.pHit*2.5+p.legPush[0]-1, 12);
    const total = { ...leg, market: "total", selection: "over", line: pack.homePts[0]+pack.awayPts[0] } as SlipLeg;
    const sgp = priceSlip([leg, total], new Map([[gid, pack]]), new Map(), {});
    expect(sgp.settlementKnown).toBe(false);
    expect(sgp.fairDecimal).toBeNull();
    expect(ticketEV(sgp, 300, 2)).toBeNull();
  });
});
