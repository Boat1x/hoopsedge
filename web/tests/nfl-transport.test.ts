import { afterEach, describe, expect, it, vi } from "vitest";
import { createNflTransport, currentNflReceipt } from "@/lib/nfl/transport";
import { loadNflSlate, NFL_SCOREBOARD_URL, type NflReader } from "@/lib/nfl/provider";
import { parseNflScoreboard } from "@/lib/nfl/normalize";

const now = Date.parse("2026-11-15T15:00:00Z");
const event = { id: "123", date: "2026-11-15T18:00:00Z", season: { year: 2026, type: 2 }, week: { number: 10 },
  competitions: [{ status: { type: { state: "pre", name: "STATUS_SCHEDULED" } }, competitors: [
    { homeAway: "home", team: { id: "1", abbreviation: "BUF", displayName: "Buffalo Bills" } },
    { homeAway: "away", team: { id: "2", abbreviation: "KC", displayName: "Kansas City Chiefs" } },
  ], odds: [{ details: "Discard this bookmaker payload" }] }] };
const body = { events: [event] };
const receipt = (age = 0, year = 2026): Awaited<ReturnType<NflReader>> => ({ ...parseNflScoreboard(body),
  source: { url: `${NFL_SCOREBOARD_URL}?dates=${year}&limit=1000`, fetchedAt: new Date(now - age).toISOString() } });
const response = () => Response.json(body);
afterEach(() => vi.restoreAllMocks());

describe("NFL receipt recovery", () => {
  it("awaits fresh evidence on the first visit after cache expiry and preserves both timestamps", async () => {
    const old = receipt(600_001), fresh = receipt(1_000), network = vi.fn().mockResolvedValue(fresh);
    expect(await currentNflReceipt(2026, async () => old, network, () => now - 2)).toBe(old);
    expect(network).not.toHaveBeenCalled();
    const slate = await loadNflSlate("2026-11-15", year => currentNflReceipt(year, async () => old, network, () => now), new Date(now));
    expect(slate.status).toBe("ready"); expect(slate.games).toHaveLength(1);
    expect(slate.sources).toEqual([fresh.source]);
    expect(old.source.fetchedAt).toBe("2026-11-15T14:49:59.999Z");
    expect(network).toHaveBeenCalledExactlyOnceWith(2026);
  });

  it("shares the free request already started by background revalidation", async () => {
    let finish!: (value: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
    const network = createNflTransport({ fetcher, now: () => now });
    let background!: ReturnType<NflReader>;
    const cached: NflReader = async year => { background = network(year); return receipt(900_000); };
    const current = currentNflReceipt(2026, cached, network, () => now);
    await Promise.resolve();
    finish(response());
    expect(await current).toBe(await background);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed recovery unavailable instead of serving old rows or a false empty schedule", async () => {
    const old = receipt(900_000), network = vi.fn().mockRejectedValue(new Error("offline"));
    const slate = await loadNflSlate("2026-11-15", year => currentNflReceipt(year, async () => old, network, () => now), new Date(now));
    expect(slate.status).toBe("unavailable"); expect(slate.games).toEqual([]); expect(slate.sources).toEqual([]);
    expect(slate.warnings).toEqual([expect.stringContaining("temporarily unavailable")]);
    expect(old.games).toHaveLength(1); expect(network).toHaveBeenCalledTimes(1);
  });

  it("does not add another retry sequence after a cold cache fetch already failed", async () => {
    const fetcher = vi.fn().mockRejectedValue(new DOMException("timed out", "TimeoutError"));
    const network = createNflTransport({ fetcher, sleep: async () => {}, now: () => now });
    const slate = await loadNflSlate("2026-11-15", year => currentNflReceipt(year, network, network, () => now), new Date(now));
    expect(slate.status).toBe("unavailable"); expect(slate.games).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("revalidates the recovered receipt and never relabels a stale or invalid result", async () => {
    for (const source of [receipt(900_000).source, { ...receipt().source, url: "https://example.com" },
      { ...receipt().source, fetchedAt: "invalid" }, { ...receipt().source, fetchedAt: new Date(now + 30_001).toISOString() }]) {
      await expect(currentNflReceipt(2026, async () => receipt(900_000), async () => ({ ...receipt(), source }), () => now)).rejects.toThrow();
    }
  });

  it("recovers each required calendar year around New Year without dropping history", async () => {
    const at = Date.parse("2027-01-03T15:00:00Z"), years: number[] = [];
    const cached: NflReader = async year => ({ games: [], rejected: 0, source: { ...receipt(0, year).source, fetchedAt: new Date(at - 900_000).toISOString() } });
    const fresh: NflReader = async year => { years.push(year); return { ...await cached(year), source: { ...receipt(0, year).source, fetchedAt: new Date(at).toISOString() } }; };
    const slate = await loadNflSlate("2027-01-03", year => currentNflReceipt(year, cached, fresh, () => at), new Date(at));
    expect(years.sort()).toEqual([2026, 2027]); expect(slate.status).toBe("empty"); expect(slate.sources).toHaveLength(2);
  });
});

describe("bounded free NFL transport", () => {
  it.each([new DOMException("timed out", "TimeoutError"), new TypeError("fetch failed")])("retries a transient transport failure once: %s", async error => {
    const timeouts = vi.spyOn(AbortSignal, "timeout"), sleep = vi.fn().mockResolvedValue(undefined);
    const fetcher = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(response());
    const result = await createNflTransport({ fetcher, sleep, now: () => now })(2026);
    expect(fetcher).toHaveBeenCalledTimes(2); expect(sleep).toHaveBeenCalledExactlyOnceWith(250);
    expect(timeouts.mock.calls).toEqual([[6_000], [6_000]]);
    expect(result.source).toEqual(receipt().source); expect(result.games).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("bookmaker");
    expect(fetcher.mock.calls[0][1]).toMatchObject({ cache: "no-store", redirect: "error" });
  });

  it.each([500, 502, 503, 504])("recovers from one transient HTTP %i", async status => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status })).mockResolvedValueOnce(response());
    expect((await createNflTransport({ fetcher, sleep: async () => {}, now: () => now })(2026)).games).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("caps consecutive timeouts and server failures at two attempts", async () => {
    for (const fail of [() => Promise.reject(new DOMException("timed out", "TimeoutError")), async () => new Response(null, { status: 503 })]) {
      const fetcher = vi.fn(fail), sleep = vi.fn().mockResolvedValue(undefined);
      await expect(createNflTransport({ fetcher, sleep })(2026)).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(2); expect(sleep).toHaveBeenCalledExactlyOnceWith(250);
    }
  });

  it.each([400, 401, 403, 404, 429])("does not retry HTTP refusal %i", async status => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status })), sleep = vi.fn();
    await expect(createNflTransport({ fetcher, sleep })(2026)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1); expect(sleep).not.toHaveBeenCalled();
  });

  it("respects explicit provider backoff and does not retry invalid JSON or schema", async () => {
    for (const value of [new Response(null, { status: 503, headers: { "retry-after": "60" } }),
      new Response("invalid", { headers: { "content-type": "application/json" } }), Response.json({ unavailable: true })]) {
      const fetcher = vi.fn().mockResolvedValue(value);
      await expect(createNflTransport({ fetcher, sleep: async () => {} })(2026)).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("clears failed in-flight requests so a later visit can recover", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(response());
    const read = createNflTransport({ fetcher, now: () => now });
    await expect(read(2026)).rejects.toThrow();
    expect((await read(2026)).games).toHaveLength(1); expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
