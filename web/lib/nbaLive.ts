import 'server-only';
import { unstable_cache } from 'next/cache';
import { createHash } from 'node:crypto';
import { normalizeNbaSchedule } from './nbaSchedule';
import { validDate } from './slateDate';
import type { ScheduleDay } from './schedule';

export const NBA_SCHEDULE_MAX_AGE_MS = 180_000;
export type NbaScheduleReader = (date: string) => Promise<ScheduleDay>;
class NbaHttpError extends Error {
  constructor(readonly retryable: boolean, status: number) { super(`NBA schedule returned ${status}.`); }
}

/** Free schedule/results/statistics only. A shared in-flight request lets the
 * first visitor after idle await Next's background refresh instead of losing
 * available statistics to a stats-free persisted schedule. */
export function createNbaScheduleTransport({ fetcher = fetch, now = () => Date.now(),
  sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
}: { fetcher?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}): NbaScheduleReader {
  const pending = new Map<string, Promise<ScheduleDay>>();
  return date => {
    if (!validDate(date)) return Promise.reject(new Error('Invalid schedule date.'));
    const existing = pending.get(date); if (existing) return existing;
    const task = (async (): Promise<ScheduleDay> => {
      const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${date.replaceAll('-', '')}&limit=100`;
      for (let attempt = 0; ; attempt++) {
        try {
          const response = await fetcher(url, { cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(6_000) });
          if (!response.ok) {
            void response.body?.cancel().catch(() => {});
            // Refusals and explicit backoff never cause an immediate retry.
            throw new NbaHttpError([500, 502, 503, 504].includes(response.status) && !response.headers.has('retry-after'), response.status);
          }
          const raw = await response.text();
          const games = normalizeNbaSchedule(JSON.parse(raw), date);
          const received = new Date(now()).toISOString();
          // Normalize before caching, dropping all unrelated bookmaker fields.
          return { sport: 'nba', schedule_date: date, status: 'verified', coverage: 'complete', games,
            source: 'ESPN schedule and statistics', source_at: received, received_at: received,
            source_hash: createHash('sha256').update(raw).digest('hex'), live: true };
        } catch (error) {
          const transient = error instanceof NbaHttpError ? error.retryable
            : error instanceof TypeError || error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
          if (attempt >= 1 || !transient) throw error;
          await sleep(250);
        }
      }
    })();
    pending.set(date, task);
    void task.finally(() => pending.delete(date)).catch(() => {});
    return task;
  };
}

export function isCurrentNbaSchedule(date: string, receipt: ScheduleDay, now: number): boolean {
  const at = Date.parse(receipt.received_at ?? '');
  return receipt.sport === 'nba' && receipt.schedule_date === date && receipt.status === 'verified' && receipt.coverage === 'complete' && receipt.live === true
    && Array.isArray(receipt.games) && receipt.source === 'ESPN schedule and statistics' && /^[a-f0-9]{64}$/.test(receipt.source_hash ?? '')
    && receipt.source_at === receipt.received_at && Number.isFinite(at) && at <= now && now - at < NBA_SCHEDULE_MAX_AGE_MS;
}

/** Time-based Next revalidation returns old data while refreshing. Require a
 * fresh receipt after the hard cutoff; never change a cached evidence time. */
export async function currentNbaSchedule(date: string, cached: NbaScheduleReader, fresh: NbaScheduleReader, now = Date.now): Promise<ScheduleDay> {
  const receipt = await cached(date);
  if (isCurrentNbaSchedule(date, receipt, now())) return receipt;
  const updated = await fresh(date);
  if (!isCurrentNbaSchedule(date, updated, now())) throw new Error('NBA schedule receipt expired or invalid after refresh.');
  return updated;
}

const readFreshSchedule = createNbaScheduleTransport();
const readCachedSchedule = unstable_cache(readFreshSchedule, ['nba-live-schedule-v2'], { revalidate: 60 });
export const getLiveNbaSchedule: NbaScheduleReader = date => currentNbaSchedule(date, readCachedSchedule, readFreshSchedule);
