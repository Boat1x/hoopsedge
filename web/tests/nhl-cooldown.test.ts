import { afterEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ DEMO: false }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });
it("honors Retry-After across requests and does not retry a denied feed during cooldown", async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date("2026-11-03T14:00:00Z"));
  const fetch = vi.fn().mockResolvedValue(new Response("", { status: 429, headers: { "retry-after": "120" } }));
  vi.stubGlobal("fetch", fetch);
  const { getNhlSlate } = await import("@/lib/nhl/data");
  expect((await getNhlSlate()).status).toBe("unavailable");
  vi.setSystemTime(new Date("2026-11-03T14:01:30Z"));
  expect((await getNhlSlate()).status).toBe("unavailable");
  expect(fetch).toHaveBeenCalledTimes(1);
  vi.setSystemTime(new Date("2026-11-03T14:02:01Z"));
  await getNhlSlate();
  expect(fetch).toHaveBeenCalledTimes(2);
});
