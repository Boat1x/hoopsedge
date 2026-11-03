import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const fx = vi.hoisted(() => ({
  viewer: null as unknown,
  history: [] as unknown[],
  run: vi.fn(),
  save: vi.fn(),
  claim: vi.fn(),
  finish: vi.fn(),
  snapshot: vi.fn(),
  noSlate: false,
}));
vi.mock("@/lib/data", () => ({
  getViewer: async () => fx.viewer,
  getLatestSlate: async () =>
    fx.noSlate
      ? null
      : {
          slate_date: "2026-11-02",
          min_edge: 0.02,
          blend_weights: {},
          meta: { prediction_run_id: "run-1", quote_snapshot_id: "quotes-1" },
        },
  getGames: async () => [{ game_id: "g1" }],
  assertSnapshot: fx.snapshot,
}));
vi.mock("@/lib/assistant/agent", () => ({ runChat: fx.run }));
vi.mock("@/lib/assistant/storage", () => ({
  conversations: async () => fx.history,
  saveConversation: fx.save,
  claimRequest: fx.claim,
  finishRequest: fx.finish,
}));
import { POST, GET } from "@/app/api/chat/route";
const body = () => ({
  requestId: crypto.randomUUID(),
  conversationId: crypto.randomUUID(),
  revision: 0,
  question: "Show the saved slate",
  slip: [],
});
const request = (b: unknown) =>
  new Request("https://example.test/api/chat", {
    method: "POST",
    body: JSON.stringify(b),
    headers: { "content-type": "application/json" },
  });
beforeEach(() => {
  fx.noSlate = false;
  fx.viewer = { userId: "owner", groups: [{ id: "group" }] };
  fx.history = [];
  fx.run.mockReset().mockResolvedValue({
    reply: "Recorded analysis",
    artifacts: [],
    proposals: [],
    tools: ["game_analysis"],
    unverified: [],
  });
  fx.claim.mockReset().mockResolvedValue({ kind: "new" });
  fx.save.mockReset().mockResolvedValue(undefined);
  fx.finish.mockReset().mockResolvedValue(undefined);
  fx.snapshot.mockReset().mockResolvedValue(undefined);
});
describe("authenticated chat request boundary", () => {
  it("persists no-data answers so they can be reopened and continued", async () => {
    fx.noSlate = true;
    const r = await POST(request(body()));
    expect(r.status).toBe(200);
    expect((await r.json()).revision).toBe(1);
    expect(fx.save.mock.calls[0][0].messages).toHaveLength(2);
    expect(fx.run).not.toHaveBeenCalled();
  });
  it("uses the latest market for an explicit add, preserving the prior ticket for revision", async () => {
    const ticket = {
      kind: "ticket",
      id: crypto.randomUUID(),
      legs: [{ athlete_id: "ticket-player" }],
      modelRun: "run-1",
      quoteSnapshot: "quotes-1",
    };
    const market = {
      ...ticket,
      kind: "market",
      id: crypto.randomUUID(),
      legs: [{ athlete_id: "latest-player" }],
    };
    fx.history = [
      {
        revision: 1,
        group_id: "group",
        messages: [
          { role: "assistant", content: "ticket", artifacts: [ticket] },
          { role: "assistant", content: "player", artifacts: [market] },
        ],
      },
    ];
    await POST(
      request({ ...body(), revision: 1, question: "Add this to my slip" }),
    );
    expect(fx.run.mock.calls[0][0].activeCandidate).toEqual(market.legs);
    await POST(
      request({ ...body(), revision: 1, question: "Make it three legs" }),
    );
    expect(fx.run.mock.calls[1][0].activeCandidate).toEqual(ticket.legs);
  });
  it("rejects anonymous and groupless requests before loading conversations or tools", async () => {
    fx.viewer = null;
    expect((await POST(request(body()))).status).toBe(401);
    fx.viewer = { userId: "owner", groups: [] };
    expect(
      (await GET(new Request("https://example.test/api/chat"))).status,
    ).toBe(401);
    expect(fx.run).not.toHaveBeenCalled();
  });
  it.each([
    null,
    { messages: {} },
    { ...body(), question: "x".repeat(2001) },
    { ...body(), slip: [{ game_id: "g1", market: "spread" }] },
  ])("rejects invalid request %#", async (b) => {
    expect((await POST(request(b))).status).toBe(400);
    expect(fx.run).not.toHaveBeenCalled();
  });
  it("does not return cached data for a conversation outside current ownership/group scope", async () => {
    fx.claim.mockResolvedValue({
      kind: "cached",
      result: { secret: "foreign" },
    });
    const r = await POST(request({ ...body(), revision: 1 }));
    expect(r.status).toBe(404);
    expect(fx.claim).not.toHaveBeenCalled();
  });
  it("does not execute duplicate submissions", async () => {
    fx.claim.mockResolvedValue({
      kind: "cached",
      result: { reply: "Already saved" },
    });
    const r = await POST(request(body()));
    expect(await r.json()).toEqual({ reply: "Already saved" });
    expect(fx.run).not.toHaveBeenCalled();
  });
  it("requires explicit reanalysis when the snapshot changes", async () => {
    fx.history = [
      {
        id: "x",
        user_id: "owner",
        group_id: "group",
        revision: 1,
        messages: [
          {
            role: "assistant",
            content: "old",
            artifacts: [{ modelRun: "old-run", quoteSnapshot: "old-quotes" }],
          },
        ],
      },
    ];
    const r = await POST(
      request({ ...body(), revision: 1, question: "Make it three legs" }),
    );
    expect(r.status).toBe(409);
    expect((await r.json()).error).toContain("new data snapshot");
    expect(fx.run).not.toHaveBeenCalled();
  });
  it("does not persist an answer if publication changes during calculation", async () => {
    fx.snapshot.mockRejectedValue(new Error("New prices were published"));
    const r = await POST(request(body()));
    expect(r.status).toBe(409);
    expect(fx.save).not.toHaveBeenCalled();
  });
  it("does not expose secret-bearing provider failures", async () => {
    fx.run.mockRejectedValue(
      Object.assign(new Error("bad key sk-test-secret-value"), { status: 401 }),
    );
    const r = await POST(request(body()));
    expect(r.status).toBe(503);
    const j = await r.json();
    expect(j.error).toContain("provider");
    expect(JSON.stringify(j)).not.toContain("sk-test");
  });
  it("does not accept a card ID from another conversation", async () => {
    const r = await POST(
      request({ ...body(), artifactId: crypto.randomUUID() }),
    );
    expect(r.status).toBe(400);
    expect(fx.run).not.toHaveBeenCalled();
  });
});
