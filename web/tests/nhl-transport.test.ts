import { describe, expect, it, vi } from "vitest";
import { createNhlTransport } from "@/lib/nhl/transport";

describe("paced NHL transport", () => {
  it("serializes independent requests, shares duplicates, and preserves receipt hashes", async () => {
    let time = Date.parse("2026-11-03T14:00:00Z");
    const starts: number[] = [];
    const fetcher = vi.fn(async () => { starts.push(time); return new Response('{"gameWeek":[]}', { headers: { "content-type": "application/json" } }); }) as unknown as typeof fetch;
    const read = createNhlTransport({ fetcher, now: () => time, sleep: async ms => { time += ms; } });
    const [a, duplicate, b] = await Promise.all([read('/v1/schedule/2026-11-03'), read('/v1/schedule/2026-11-03'), read('/v1/roster/NYR/20262027')]);
    expect(a).toBe(duplicate); expect(starts).toHaveLength(2); expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(600);
    expect(a.source.sha256).toMatch(/^[a-f0-9]{64}$/); expect(b.source.fetchedAt).not.toBe(a.source.fetchedAt);
  });
  it("honors provider Retry-After and cancels queued dispatches", async () => {
    let time = Date.parse("2026-11-03T14:00:00Z");
    const fetcher = vi.fn().mockResolvedValue(new Response('', { status: 429, headers: { 'retry-after': '120' } }));
    const read = createNhlTransport({ fetcher, now: () => time, sleep: async ms => { time += ms; } });
    const results = await Promise.allSettled([read('/v1/schedule/2026-11-03'), read('/v1/roster/NYR/20262027')]);
    expect(results.every(r => r.status === 'rejected')).toBe(true); expect(fetcher).toHaveBeenCalledTimes(1);
    time += 119000; await expect(read('/v1/schedule/2026-11-03')).rejects.toThrow(/paused/);
    time += 2000; await expect(read('/v1/schedule/2026-11-03')).rejects.toThrow(/paused/); expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("rejects unsupported paths without accessing the network", async () => {
    const fetcher = vi.fn(); const read = createNhlTransport({ fetcher });
    await expect(read('/v1/roster/NYR/current')).rejects.toThrow();
    await expect(read('https://example.com')).rejects.toThrow(); expect(fetcher).not.toHaveBeenCalled();
  });
});
