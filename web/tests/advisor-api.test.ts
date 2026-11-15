import { beforeEach, describe, expect, it, vi } from "vitest";
const fx = vi.hoisted(() => ({ viewer: vi.fn(), data: vi.fn(), explain: vi.fn(), budget: vi.fn(), demo: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/data", () => ({ getViewer: fx.viewer }));
vi.mock("@/lib/env", () => ({ get DEMO() { return fx.demo; } }));
vi.mock("@/lib/advisor/data", () => ({ getAdvisorData: fx.data }));
vi.mock("@/lib/advisor/explain", () => ({ explainAdvisor: fx.explain }));
vi.mock("@/lib/analysis/budget", () => ({ boundedAnalysis: fx.budget }));
import { GET, POST } from "@/app/api/advisor/route";
import { computedAdvisorExplanation } from "@/lib/advisor/evidence";
import { defaultAdvisorConstraints } from "@/lib/advisor/engine";
import { advisorFixture, advisorNow } from "./advisor-api-fixtures";
const payload = () => ({ sports: ["NBA"], date: "2026-11-15", constraints: defaultAdvisorConstraints(["NBA"]) });
const request = (value: unknown = payload(), origin = "https://slide.test") => new Request("https://slide.test/api/advisor", {
  method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(value) });
beforeEach(() => {
  vi.clearAllMocks(); fx.demo = false; vi.spyOn(Date, "now").mockReturnValue(advisorNow);
  fx.viewer.mockResolvedValue({ userId: "user-1", groups: [{}] }); fx.data.mockResolvedValue(advisorFixture());
  fx.budget.mockImplementation(async (_key: string, run: () => unknown) => run());
  fx.explain.mockImplementation(async (_question, evidence) => computedAdvisorExplanation(evidence));
});

describe("advisor API boundary", () => {
  it("returns full large market evidence through streamed GET and POST JSON envelopes", async () => {
    const data = advisorFixture(), event = data.events[0], selection = event.selections[0];
    event.selections = Array.from({ length: 2678 }, (_, index) => ({ ...selection,
      id: `NBA:1:market:${index}`, label: `Jokić — Montréal 東京 🏀 ${index}`,
      quotes: [{ ...selection.quotes[0], id: `NBA:1:quote:${index}`, sourceId: 'snapshot:é🏀東京'.repeat(180) }],
    }));
    data.events = [event];
    expect(new TextEncoder().encode(JSON.stringify(data)).byteLength).toBeGreaterThan(7_000_000);
    fx.data.mockResolvedValue(data);
    const input = payload(); input.constraints.eventIds = [];
    const getResponse = await GET(new Request('https://slide.test/api/advisor?sports=NBA&date=2026-11-15'));
    const postResponse = await POST(request(input));
    for (const response of [getResponse, postResponse]) {
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('content-type')).toBe('application/json');
      expect(response.headers.has('content-length')).toBe(false);
      // A complete payload over 7 MB must not be returned in one buffered chunk.
      const reader = response.clone().body!.getReader();
      expect((await reader.read()).value?.byteLength).toBeLessThanOrEqual(64 * 1024);
      void reader.cancel();
    }
    expect(await getResponse.json()).toEqual(data);
    const post = await postResponse.json();
    expect(post.data).toEqual(data);
    expect(post.data.events[0].selections).toHaveLength(2678);
    expect(post.result.constraints.eventIds).toEqual([]);
    expect(post.analysis).toBeNull(); expect(post.selectedSelectionId).toBeNull();
  });
  it("requires authentication, group membership and same-origin POST before loading sources", async () => {
    fx.viewer.mockResolvedValue(null); expect((await GET(new Request("https://slide.test/api/advisor?sports=NBA"))).status).toBe(401);
    expect((await POST(request())).status).toBe(401);
    fx.viewer.mockResolvedValue({ userId: "user-1", groups: [] }); expect((await POST(request())).status).toBe(401);
    fx.viewer.mockResolvedValue({ userId: "user-1", groups: [{}] }); expect((await POST(request(payload(), "https://foreign.test"))).status).toBe(403);
    expect(fx.data).not.toHaveBeenCalled(); expect(fx.explain).not.toHaveBeenCalled();
  });
  it("rejects malformed bodies and unsupported GET scopes without touching source data", async () => {
    for (const body of [null, [], { ...payload(), sports: ["INVALID"] }, { ...payload(), date: "2026-02-30" }, { ...payload(), question: "x".repeat(2001) }, { ...payload(), constraints: null }])
      expect((await POST(request(body))).status).toBe(400);
    const invalid = new Request("https://slide.test/api/advisor", { method: "POST", headers: { origin: "https://slide.test" }, body: "bad JSON" });
    expect((await POST(invalid)).status).toBe(400);
    expect((await GET(new Request("https://slide.test/api/advisor?sports=NBA&date=invalid"))).status).toBe(400);
    expect(fx.data).not.toHaveBeenCalled();
  });
  it("clears an old selected pick when the question changes sports and scopes returned evidence", async () => {
    const data = advisorFixture(); data.warnings = ["NBA: saved data missing", "NHL: player data sparse", "Shared research limitation"];
    fx.data.mockResolvedValue(data);
    const response = await POST(request({ ...payload(), question: "Use NHL", selectedSelectionId: "NBA:1:home" })), body = await response.json();
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(fx.data).toHaveBeenCalledWith({ sports: ["NBA", "NHL"], date: "2026-11-15" });
    expect(body.interpretation.constraints.sports).toEqual(["NHL"]); expect(body.selectedSelectionId).toBeNull();
    expect(body.data.events.map((e: { sport: string }) => e.sport)).toEqual(["NHL"]);
    expect(body.data.warnings).toEqual(["NHL: player data sparse", "Shared research limitation"]);
    expect(body.analysis.evidence.sport).toBe("NHL"); expect(JSON.stringify(body.analysis)).not.toContain("NBA-version");
  });
  it("keeps an explicit empty event filter empty in search and explanation", async () => {
    const input = payload(); input.constraints.eventIds = [];
    const body = await (await POST(request({ ...input, question: "Why no match?", selectedSelectionId: "NBA:1:home" }))).json();
    expect(body.result.constraints.eventIds).toEqual([]); expect(body.result.tickets).toEqual([]); expect(body.selectedSelectionId).toBeNull();
    expect(body.analysis.evidence.facts.some((f: { id: string }) => f.id.startsWith("event"))).toBe(false);
  });
  it("returns clarification with the original constraints and no model call", async () => {
    const input = payload(); input.constraints.lockedSelectionIds = ["NBA:1:home"];
    const body = await (await POST(request({ ...input, question: "Build same game parlay" }))).json();
    expect(body.interpretation.action).toBe("clarify"); expect(body.result.constraints).toEqual(input.constraints);
    expect(body.result).toMatchObject({ status: "invalid", tickets: [], search: { visited: 0 } }); expect(fx.explain).not.toHaveBeenCalled();
  });
  it("returns explicit unavailable evidence when current data is empty, never fabricated tickets", async () => {
    fx.data.mockResolvedValue({ asOf: new Date(advisorNow).toISOString(), events: [], warnings: ["NBA: source unavailable"] });
    const response = await POST(request({ ...payload(), question: "Why no match?" })), body = await response.json();
    expect(response.status).toBe(200); expect(body.result.status).toBe("unavailable"); expect(body.result.tickets).toEqual([]);
    expect(body.analysis.evidence.facts.find((f: { id: string }) => f.id === "coverage").value).toContain("No event evidence");
  });
  it("rejects a vanished focused pick and reports source failures without exposing internal errors", async () => {
    expect((await POST(request({ ...payload(), selectedSelectionId: "missing" }))).status).toBe(409);
    fx.data.mockRejectedValue(new Error("private internal connection secret"));
    const response = await POST(request()), body = await response.json();
    expect(response.status).toBe(503); expect(JSON.stringify(body)).not.toContain("secret");
  });
});
