import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoNhlSlate } from "@/lib/nhl/demo";
const mocks = vi.hoisted(() => ({ viewer: vi.fn(), slate: vi.fn() }));
vi.mock("@/lib/data", () => ({ getViewer: mocks.viewer }));
vi.mock("@/lib/env", () => ({ DEMO: false }));
vi.mock("@/lib/nhl/data", () => ({ getNhlSlate: mocks.slate }));
import { POST } from "@/app/api/nhl/ask/route";
const request = (body: unknown) => new Request("http://localhost/api/nhl/ask", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); mocks.viewer.mockResolvedValue({ groups: [{}] }); mocks.slate.mockResolvedValue(createDemoNhlSlate(new Date("2026-11-03T14:00:00Z"))); });
describe("NHL assistant API boundaries", () => {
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
