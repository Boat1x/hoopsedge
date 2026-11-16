import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoNhlSlate } from "@/lib/nhl/demo";
const mocks = vi.hoisted(() => ({ viewer: vi.fn(), slate: vi.fn(), datedSlate: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/data", () => ({ getViewer: mocks.viewer }));
vi.mock("@/lib/env", () => ({ DEMO: false }));
vi.mock("@/lib/nhl/data", () => ({ getNhlSlate: mocks.slate, getNhlSlateForDate: mocks.datedSlate }));
import { POST } from "@/app/api/nhl/ask/route";
import { GET } from "@/app/api/nhl/slate/route";
const request = (body: unknown) => new Request("http://localhost/api/nhl/ask", { method: "POST", headers: {origin:"http://localhost"}, body: JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); mocks.viewer.mockResolvedValue({ userId: "test-viewer", groups: [{}] }); mocks.slate.mockResolvedValue(createDemoNhlSlate(new Date("2026-11-03T14:00:00Z"))); });
describe("NHL assistant API boundaries", () => {
  it('keeps a selected historical date when the board refreshes', async () => {
    mocks.datedSlate.mockResolvedValue({ sport:'NHL',date:'2026-10-01',games:[] });
    const response = await GET(new Request('http://localhost/api/nhl/slate?date=2026-10-01'));
    expect((await response.json()).date).toBe('2026-10-01');
    expect(mocks.datedSlate).toHaveBeenCalledWith('2026-10-01');
    expect(mocks.slate).not.toHaveBeenCalled();
    expect((await GET(new Request('http://localhost/api/nhl/slate?date=invalid'))).status).toBe(400);
  });
  it("protects the background analysis endpoint and never caches private responses publicly", async () => {
    mocks.viewer.mockResolvedValue(null);
    const denied = await GET();
    expect(denied.status).toBe(401);
    expect(mocks.slate).not.toHaveBeenCalled();
    expect(denied.headers.get("Cache-Control")).toBe("private, no-store");
    mocks.viewer.mockResolvedValue({ groups: [{}] });
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).sport).toBe("NHL");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("rejects cross-origin and oversized requests before calling a provider", async () => {
    expect((await POST(new Request("http://localhost/api/nhl/ask",{method:"POST",headers:{origin:"https://other.example"},body:JSON.stringify({question:"Analyze Rangers"})}))).status).toBe(403);
    expect((await POST(request({question:"Analyze Rangers",padding:"x".repeat(10000)}))).status).toBe(400);
  });
  it("authenticates membership before reading model inputs", async () => {
    mocks.viewer.mockResolvedValue({ groups: [] });
    expect((await POST(request({ question: "Analyze Rangers" }))).status).toBe(401);
    expect(mocks.slate).not.toHaveBeenCalled();
  });
  it.each([null, [], { question: "" }, { question: "a".repeat(2001) }, { question: "hello", context: [] }, { question: "hello", context: { gameId: 12 } }])("rejects malformed requests %j", async body => {
    expect((await POST(request(body))).status).toBe(400);
    expect(mocks.slate).not.toHaveBeenCalled();
  });
  it("returns structured context with private cache control", async () => {
    const response = await POST(request({ question: "Analyze Rangers" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect((await response.json()).context.gameId).toBe("demo-nhl-0");
  });
  it("reports provider failures without leaking internal errors or generating forecasts", async () => {
    mocks.slate.mockRejectedValue(new Error("internal secret"));
    const response = await POST(request({ question: "Analyze Rangers" }));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("internal secret");
  });
});
