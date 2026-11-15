import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ viewer: vi.fn(), database: vi.fn(), demo: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/data", () => ({ getViewer: mocks.viewer }));
vi.mock("@/lib/env", () => ({ get DEMO() { return mocks.demo; } }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: mocks.database }));
import { DELETE, GET, POST } from "@/app/api/personal-parlays/route";
import { parsePersonalParlay } from "@/lib/personalParlays";

const ticket = { id: "00000000-0000-4000-8000-000000000011", sport: "NHL", createdAt: "1999-01-01T00:00:00Z", user_id: "forged",
  legs: [{ gameId: "game-1", side: "home", label: "Team A", matchup: "B at A", startTime: "2026-11-16T00:30:00Z" },
    { gameId: "game-2", side: "away", label: "Team C", matchup: "C at D", startTime: "2026-11-16T01:00:00Z" }] };
const row = { id: ticket.id, sport: "NHL", legs: parsePersonalParlay(ticket)!.legs, created_at: "2026-11-15T16:00:00Z" };
const request = (method: string, body?: unknown, origin = "https://slide.test") => new Request("https://slide.test/api/personal-parlays?sport=NHL", { method,
  headers: { origin, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
function query(result: unknown) {
  const chain = { select: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn(), insert: vi.fn(), delete: vi.fn(), single: vi.fn(), maybeSingle: vi.fn(), abortSignal: vi.fn(),
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject) };
  for (const [key, method] of Object.entries(chain)) if (key !== "then") (method as ReturnType<typeof vi.fn>).mockReturnValue(chain);
  return chain;
}
beforeEach(() => { vi.clearAllMocks(); mocks.demo = false; mocks.viewer.mockResolvedValue({ userId: "authenticated-owner", groups: [{}] }); });

describe("private account parlay API", () => {
  it("requires group membership and same-origin mutations before any database access", async () => {
    mocks.viewer.mockResolvedValue(null);
    expect((await GET(request("GET"))).status).toBe(401);
    expect((await POST(request("POST", { ticket }))).status).toBe(401);
    expect((await DELETE(request("DELETE", { id: ticket.id }))).status).toBe(401);
    expect((await POST(request("POST", { ticket }, "https://other.test"))).status).toBe(403);
    expect((await DELETE(request("DELETE", { id: ticket.id }, "https://other.test"))).status).toBe(403);
    expect(mocks.database).not.toHaveBeenCalled();
  });
  it("filters reads and deletes by authenticated ownership and returns a private bounded list", async () => {
    const read = query({ data: [row], error: null }), remove = query({ error: null });
    const from = vi.fn().mockReturnValueOnce(read).mockReturnValueOnce(remove);
    mocks.database.mockResolvedValue({ from });
    const response = await GET(request("GET"));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ mode: "account", tickets: [{ id: row.id, sport: row.sport, legs: row.legs, createdAt: row.created_at }] });
    expect(read.eq).toHaveBeenCalledWith("user_id", "authenticated-owner");
    expect(read.eq).toHaveBeenCalledWith("sport", "NHL");
    expect(read.limit).toHaveBeenCalledWith(100);
    expect((await DELETE(request("DELETE", { id: ticket.id }))).status).toBe(200);
    expect(remove.eq).toHaveBeenCalledWith("user_id", "authenticated-owner");
    expect(remove.eq).toHaveBeenCalledWith("id", ticket.id);
  });
  it("writes sanitized selections with server ownership and accepts the database timestamp", async () => {
    const insert = query({ data: row, error: null });
    mocks.database.mockResolvedValue({ from: vi.fn().mockReturnValue(insert) });
    const response = await POST(request("POST", { ticket }));
    expect(response.status).toBe(201);
    expect(insert.insert).toHaveBeenCalledWith({ id: ticket.id, user_id: "authenticated-owner", sport: "NHL", legs: row.legs });
    expect((await response.json()).ticket.createdAt).toBe(row.created_at);
  });
  it("handles idempotent retries despite JSON object key order and rejects changed selections", async () => {
    const conflict = query({ error: { code: "23505" } }), previous = query({ data: { ...row, legs: row.legs.map(leg => ({ startTime: leg.startTime, label: leg.label, side: leg.side, matchup: leg.matchup, gameId: leg.gameId })) }, error: null });
    mocks.database.mockResolvedValue({ from: vi.fn().mockReturnValueOnce(conflict).mockReturnValueOnce(previous) });
    expect((await POST(request("POST", { ticket }))).status).toBe(200);
    mocks.database.mockResolvedValue({ from: vi.fn().mockReturnValueOnce(conflict).mockReturnValueOnce(query({ data: { ...row, sport: "NBA" }, error: null })) });
    expect((await POST(request("POST", { ticket }))).status).toBe(409);
  });
  it("rejects malformed payloads and exposes a clear local fallback on missing storage", async () => {
    expect((await POST(request("POST", { ticket: { ...ticket, legs: [ticket.legs[0], ticket.legs[0]] } }))).status).toBe(400);
    expect(mocks.database).not.toHaveBeenCalled();
    mocks.database.mockResolvedValue({ from: vi.fn().mockReturnValue(query({ error: { message: "relation personal_parlays absent" } })) });
    const response = await GET(request("GET"));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ mode: "unavailable" });
    mocks.demo = true;
    expect(await (await GET(request("GET"))).json()).toEqual({ mode: "local", tickets: [] });
  });
});
