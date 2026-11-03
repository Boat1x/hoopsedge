import { verifiedMaterial } from "./fixtures/material";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { predictionRun, quoteSnapshot, recommendationsEnabled } from "@/lib/analysis";
import { priceSlip, type SlipLeg } from "@/lib/slip";
import { decodePack } from "@/lib/simpack";
import type { Pick, Slate } from "@/lib/types";
import { verifySingleMarket } from "@/lib/verifyTicket";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/data", () => ({ getViewer: async () => ({ groups: [{ id: "g" }] }) }));
import { POST } from "@/app/api/quotes/refresh/route";

const gid = "401909907";
const leg: SlipLeg = { game_id: gid, market: "moneyline", selection: "home", line: null, priceText: "+150", pickId: 1, book: "DraftKings" };
const load = async () => ({ ...await decodePack(readFileSync(join(__dirname, "../fixtures/sims", `${gid}.bin.gz`))), run: "prediction-1" });

describe("research and execution are separate", () => {
  it("requires explicit recommendation enablement and separate prediction/snapshot ids", () => {
    const slate = { meta: { recommendation_status: "disabled_unvalidated", prediction_run_id: "model-1", quote_snapshot_id: "quote-2", prices_at: "later" } } as Slate;
    expect(recommendationsEnabled(slate)).toBe(false);
    expect(predictionRun(slate)).toBe("model-1");
    expect(quoteSnapshot(slate)).toBe("quote-2");
    expect(recommendationsEnabled({ meta: {} } as Slate)).toBe(false);
  });
  it("keeps a model estimate after expiry but never blends a stale market", async () => {
    const pack = await load(), now = Date.now();
    const pick = { ...leg, extra: {offers: [], material: verifiedMaterial(now)}, price: 150, p_fair: .001, prediction_run_id: pack.run, quote_snapshot_id: "quote-2", quoted_at: new Date(now-21*60_000).toISOString() } as unknown as Pick;
    const value = priceSlip([leg], new Map([[gid,pack]]), new Map([[gid,[pick]]]), {}, now);
    expect(value.quoteEligible).toEqual([false]);
    expect(value.pHit).toBe(value.pModel);
    expect(value.pHit).toBeGreaterThan(.001);
    expect(value.bookParlay).toBeNull();
  });
  it("accepts a fresh single quote without a full-ticket quote and rejects input invalidation", async () => {
    const pack = await load(), now = Date.now();
    const pick = { ...leg, extra: {offers: [], material: verifiedMaterial(now)}, price: 150, p_fair: .4, prediction_run_id: pack.run, quote_snapshot_id: "different-quote-id", quoted_at: new Date(now).toISOString() } as unknown as Pick;
    const value = priceSlip([leg], new Map([[gid,pack]]), new Map([[gid,[pick]]]), {}, now);
    expect(value.quoteEligible).toEqual([true]);
    expect(value.pHit).toBeCloseTo(.4);
    expect(() => priceSlip([leg], new Map([[gid,pack]]), new Map([[gid,[{...pick, estimate_status:"invalidated"}]]]), {}, now)).toThrow(/Material model inputs/);
  });
  it("repeated user refreshes have no path to a paid request", async () => {
    for (let i=0;i<20;i++) {
      const r = await POST(new Request("https://example.test/api/quotes/refresh", { method:"POST", headers:{origin:"https://example.test"} }));
      expect(await r.json()).toMatchObject({ paid_requests:0, refresh_enabled:false, status:"published_cache_only" });
    }
    expect((await POST(new Request("https://example.test/api/quotes/refresh", { method:"POST", headers:{origin:"https://evil.test"} }))).status).toBe(403);
  });
  it("verifies a single from its exact market quote and never reuses it as a parlay quote", () => {
    const now = Date.now();
    const p = { ...leg, extra: {offers: [], material: verifiedMaterial(now)}, price: 150, prediction_run_id: "prediction-1", quoted_at: new Date(now).toISOString() } as unknown as Pick;
    expect(verifySingleMarket([leg], "DraftKings", "prediction-1", now, [p])?.execution.status).toBe("verified");
    expect(verifySingleMarket([leg, leg], "DraftKings", "prediction-1", now, [p])).toBeNull();
    for (const invalid of [{...p, book:"other"}, {...p, prediction_run_id:"old"}, {...p, estimate_status:"invalidated"}, {...p, quoted_at:new Date(now-20*60_000).toISOString()}])
      expect(verifySingleMarket([leg], "DraftKings", "prediction-1", now, [invalid])).toBeNull();
  });
});
