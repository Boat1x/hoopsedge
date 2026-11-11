import { createHash } from "node:crypto";
import { NHL_API_ORIGIN, NhlFeedPausedError, type NhlFeedResponse } from "./provider";

/** Shared per-process dispatch queue. Callers cache receipts outside this transport. */
export function createNhlTransport({ fetcher = fetch, now = Date.now,
  sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)), spacingMs = 600,
}: { fetcher?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void>; spacingMs?: number } = {}) {
  let tail: Promise<unknown> = Promise.resolve(), lastStarted = -Infinity, pausedUntil = 0;
  const pending = new Map<string, Promise<NhlFeedResponse>>();
  return (path: string): Promise<NhlFeedResponse> => {
    if (!/^\/v1\/(schedule\/\d{4}-\d{2}-\d{2}|club-schedule-season\/[A-Z]{2,3}\/\d{8}|roster\/[A-Z]{2,3}\/\d{8}|gamecenter\/\d{10}\/boxscore)$/.test(path)) return Promise.reject(new Error("Unsupported NHL feed path."));
    const existing = pending.get(path); if (existing) return existing;
    const task = tail.then(async () => {
      if (now() < pausedUntil) throw new NhlFeedPausedError();
      await sleep(Math.max(0, lastStarted + spacingMs - now()));
      if (now() < pausedUntil) throw new NhlFeedPausedError();
      lastStarted = now();
      const url = NHL_API_ORIGIN + path;
      let response: Response;
      // The public schedule is a free idempotent read. A single transport-timeout
      // retry fits inside the slate deadline; HTTP refusals never enter this path.
      try {
        response = await fetcher(url, { cache: "no-store", headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(7_000) });
      } catch (error) {
        if (!path.startsWith('/v1/schedule/') || !(error instanceof Error) || error.name !== 'TimeoutError') throw error;
        await sleep(600);
        if (now() < pausedUntil) throw new NhlFeedPausedError();
        lastStarted = now();
        response = await fetcher(url, { cache: "no-store", headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(7_000) });
      }
      if (response.status === 429 || response.status === 403) {
        const retry = response.headers.get("retry-after");
        const retryAt = retry && /^\d+$/.test(retry) ? now() + Number(retry) * 1000 : retry ? Date.parse(retry) : NaN;
        pausedUntil = Math.max(now() + 60_000, Number.isFinite(retryAt) ? retryAt : 0);
        throw new NhlFeedPausedError();
      }
      if (!response.ok) throw new Error(`NHL feed returned HTTP ${response.status}.`);
      if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Unexpected NHL feed content type.");
      if (Number(response.headers.get("content-length")) > 4_000_000) throw new Error("NHL response exceeds size limit.");
      const reader = response.body?.getReader(); if (!reader) throw new Error("Empty NHL response.");
      const chunks: Uint8Array[] = []; let bytes = 0;
      try {
        for (;;) { const { done, value } = await reader.read(); if (done) break;
          bytes += value.byteLength; if (bytes > 4_000_000) throw new Error("NHL response exceeds size limit."); chunks.push(value); }
      } catch (error) { await reader.cancel(); throw error; } finally { reader.releaseLock(); }
      const body = Buffer.concat(chunks);
      return { data: JSON.parse(body.toString("utf8")), source: { url, fetchedAt: new Date(now()).toISOString(), sha256: createHash("sha256").update(body).digest("hex") } };
    });
    tail = task.catch(() => undefined);
    pending.set(path, task);
    void task.finally(() => pending.delete(path)).catch(() => undefined);
    return task;
  };
}

/** Await revalidation when a cached current receipt is beyond the hard cutoff.
 * Never relabel or serve expired evidence. The shared transport deduplicates a
 * concurrent background refresh and continues to honor provider pauses. */
export async function currentNhlReceipt(path: string, cached: (path:string)=>Promise<NhlFeedResponse>,
  fresh: (path:string)=>Promise<NhlFeedResponse>, now=Date.now()):Promise<NhlFeedResponse>{
 const receipt=await cached(path);
 return now-Date.parse(receipt.source.fetchedAt)>=600_000 ? fresh(path) : receipt;
}
