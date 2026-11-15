import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const fx = vi.hoisted(() => ({ desk: vi.fn(), evaluate: vi.fn(), settle: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/quant/data", () => ({ getQuantDesk: fx.desk }));
vi.mock("@/lib/quant/settlement", () => ({ collectFinalResults: fx.settle }));
vi.mock("@/lib/publisher/ufc-evaluate", () => ({ publishUfcEvaluation: fx.evaluate }));
import { POST } from "@/app/api/publisher/research/route";
const packet = { sport: "NFL", scheduledFor: "2026-11-15T15:41:00Z", receivedAt: "2026-11-15T15:59:59Z", events: [{
  id: "provider1", sport_key: "americanfootball_nfl", commence_time: "2026-11-15T18:00:00Z", home_team: "Buffalo Bills", away_team: "Kansas City Chiefs",
  bookmakers: [{ key: "draftkings", title: "DraftKings", last_update: "2026-11-15T15:59:50Z", markets: [{ key: "h2h", outcomes: [{ name: "Buffalo Bills", price: -150 }, { name: "Kansas City Chiefs", price: 130 }] }] }],
}] };
const request = (body: unknown = packet, token = "t".repeat(40)) => new Request("https://slide.test/api/publisher/research", { method: "POST", headers: { "x-hoopsedge-token": token }, body: JSON.stringify(body) });
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers().setSystemTime(new Date("2026-11-15T16:00:00Z"));
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
    const body = JSON.parse(options.body);
    return Response.json(body.action === "health" ? { ok: true } : { id: "a".repeat(64), created_at: new Date().toISOString() });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
describe("NFL scheduled capture publishing", () => {
  it("authenticates and stores supplied evidence without a provider call or a fabricated model", async () => {
    expect((await POST(request(packet, "bad"))).status).toBe(401); expect(fetch).not.toHaveBeenCalled();
    const response = await POST(request()); expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ offers: 1, modeled: 0 });
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls).toHaveLength(2); expect(calls.every(([url]) => String(url).includes("/functions/v1/publisher"))).toBe(true);
    const stored = JSON.parse(calls[1][1]!.body as string);
    expect(stored).toMatchObject({ action: "report", kind: "capture", sport: "nfl", report: { schema: "slide-nfl-market-capture-v1", source: "the-odds-api" } });
    expect(fx.desk).not.toHaveBeenCalled(); expect(fx.settle).not.toHaveBeenCalled();
  });
  it("rejects a source receipt that cannot support a current capture", async () => {
    const response = await POST(request({ ...packet, receivedAt: "2026-11-15T14:00:00Z" }));
    expect(response.status).toBe(503); expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("keeps unsupported NFL evaluation explicit and free", async () => {
    const response = await POST(request({ ...packet, action: "evaluate" }));
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ status: "not-commissioned" });
    expect(fetch).toHaveBeenCalledTimes(1); expect(fx.evaluate).not.toHaveBeenCalled();
  });
  it("refuses unsupported actions and unapproved slots before storing a report", async () => {
    expect((await POST(request({ ...packet, action: "trade" }))).status).toBe(503);
    expect((await POST(request({ ...packet, scheduledFor: "2026-11-15T15:42:00Z" }))).status).toBe(503);
    expect(vi.mocked(fetch).mock.calls.every(([, options]) => JSON.parse(options!.body as string).action === "health")).toBe(true);
  });
});
