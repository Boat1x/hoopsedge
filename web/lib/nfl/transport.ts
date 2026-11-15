import { parseNflScoreboard } from "./normalize";
import { isCurrentNflSource, NFL_SCOREBOARD_URL, type NflReader } from "./provider";

class NflHttpError extends Error {
  constructor(readonly retryable: boolean, status: number) { super(`NFL scoreboard returned ${status}`); }
}

/** Free schedule/results reads only. Share in-flight work across foreground
 * recovery and Next's background revalidation, with a 12.25s transport budget. */
export function createNflTransport({ fetcher = fetch, now = Date.now,
  sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
}: { fetcher?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}): NflReader {
  const pending = new Map<number, ReturnType<NflReader>>();
  return year => {
    if (!Number.isInteger(year) || year < 1000 || year > 9999) return Promise.reject(new Error("Invalid NFL calendar year"));
    const existing = pending.get(year); if (existing) return existing;
    const task = (async () => {
      const url = `${NFL_SCOREBOARD_URL}?dates=${year}&limit=1000`;
      for (let attempt = 0; ; attempt++) {
        try {
          const response = await fetcher(url, { cache: "no-store", redirect: "error",
            signal: AbortSignal.timeout(6_000), headers: { Accept: "application/json" } });
          if (!response.ok) {
            void response.body?.cancel().catch(() => {});
            // Refusals and explicit backoff do not trigger another request.
            throw new NflHttpError([500, 502, 503, 504].includes(response.status) && !response.headers.has("retry-after"), response.status);
          }
          // Only normalized schedules/results enter the cache. Discard ESPN's
          // unrelated bookmaker payload, retaining the actual receipt time.
          return { ...parseNflScoreboard(await response.json()), source: { url, fetchedAt: new Date(now()).toISOString() } };
        } catch (error) {
          const transient = error instanceof NflHttpError ? error.retryable
            : error instanceof TypeError || error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
          if (attempt >= 1 || !transient) throw error;
          await sleep(250);
        }
      }
    })();
    pending.set(year, task);
    void task.finally(() => pending.delete(year)).catch(() => {});
    return task;
  };
}

/** A time-revalidated Next cache returns its old value during background work.
 * Await new evidence after the hard cutoff instead of blanking the first visit
 * after idle. A cache/fresh failure propagates; expired rows are never relabeled. */
export async function currentNflReceipt(year: number, cached: NflReader, fresh: NflReader,
  now = Date.now): ReturnType<NflReader> {
  const receipt = await cached(year);
  if (isCurrentNflSource(year, receipt.source, now())) return receipt;
  const updated = await fresh(year);
  if (!isCurrentNflSource(year, updated.source, now())) throw new Error("NFL source expired or invalid after refresh");
  return updated;
}
