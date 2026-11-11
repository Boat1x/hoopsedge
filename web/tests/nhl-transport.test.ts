import { describe, expect, it, vi } from "vitest";
import { createNhlTransport, currentNhlReceipt } from "@/lib/nhl/transport";

describe("paced NHL transport", () => {
  it('retries a free schedule timeout once while keeping a fresh source receipt',async()=>{
    const fetcher=vi.fn().mockRejectedValueOnce(new DOMException('timed out','TimeoutError'))
      .mockResolvedValueOnce(new Response('{"gameWeek":[]}',{headers:{'content-type':'application/json'}}));
    const read=createNhlTransport({fetcher,sleep:async()=>{},spacingMs:0});
    const receipt=await read('/v1/schedule/2026-11-10');
    expect(fetcher).toHaveBeenCalledTimes(2);expect(receipt.source.sha256).toMatch(/^[a-f0-9]{64}$/);
    const failed=vi.fn().mockRejectedValue(new DOMException('timed out','TimeoutError'));
    await expect(createNhlTransport({fetcher:failed,sleep:async()=>{},spacingMs:0})('/v1/schedule/2026-11-10')).rejects.toThrow();
    expect(failed).toHaveBeenCalledTimes(2);
  });
  it('does not retry an HTTP refusal or a boxscore timeout',async()=>{
    for(const status of [403,429,503]){
      const fetcher=vi.fn().mockResolvedValue(new Response('',{status}));
      await expect(createNhlTransport({fetcher,sleep:async()=>{}})('/v1/schedule/2026-11-10')).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    const fetcher=vi.fn().mockRejectedValue(new DOMException('timed out','TimeoutError'));
    await expect(createNhlTransport({fetcher,sleep:async()=>{}})('/v1/gamecenter/2026020001/boxscore')).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('awaits new evidence after hard cache expiry without changing the old timestamp',async()=>{
    const at=Date.parse('2026-11-10T20:00Z'),old={data:{},source:{url:'fixture',sha256:'a'.repeat(64),fetchedAt:new Date(at-600_000).toISOString()}};
    const fresh={...old,source:{...old.source,fetchedAt:new Date(at).toISOString()}},network=vi.fn().mockResolvedValue(fresh);
    expect(await currentNhlReceipt('path',async()=>old,network,at-1)).toBe(old);expect(network).not.toHaveBeenCalled();
    expect(await currentNhlReceipt('path',async()=>old,network,at)).toBe(fresh);
    expect(old.source.fetchedAt).toBe('2026-11-10T19:50:00.000Z');
    network.mockRejectedValueOnce(Error('unavailable'));
    await expect(currentNhlReceipt('path',async()=>old,network,at)).rejects.toThrow('unavailable');
  });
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
