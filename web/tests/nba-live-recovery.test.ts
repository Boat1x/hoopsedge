import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  return { fetcher, cached: vi.fn(), db: vi.fn(), saved: vi.fn() };
});
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: (fresh: unknown) => (date: string) => mocks.cached(date, fresh) }));
vi.mock('@/lib/env', () => ({ DEMO: false }));
vi.mock('@/lib/demo', () => ({ demo: {} }));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: mocks.db }));
import { createNbaScheduleTransport, currentNbaSchedule, isCurrentNbaSchedule, type NbaScheduleReader } from '@/lib/nbaLive';
import { getSchedule } from '@/lib/scheduleData';
import type { ScheduleDay } from '@/lib/schedule';

const at = Date.parse('2026-11-15T17:00:00Z'), date = '2026-11-15';
function packet() {
  return { events: [{ id: '123', date: '2026-11-15T23:00:00Z', status: { type: { state: 'pre', name: 'STATUS_SCHEDULED' } }, competitions: [{
    competitors: [{ homeAway: 'home', team: { abbreviation: 'BOS', displayName: 'Boston Celtics' }, records: [{ type: 'total', summary: '8-3' }], statistics: [{ name: 'avgPoints', displayValue: '112.3' }], leaders: [{ name: 'pointsPerGame', displayName: 'Points Per Game', leaders: [{ displayValue: '27.4', athlete: { displayName: 'Example Player' } }] }] },
      { homeAway: 'away', team: { abbreviation: 'DAL', displayName: 'Dallas Mavericks' }, records: [{ type: 'total', summary: '7-5' }] }], odds: [{ details: 'Never import this sportsbook quote' }],
  }] }] };
}
function receipt(age = 0): ScheduleDay {
  const time = new Date(at - age).toISOString();
  return { sport: 'nba', schedule_date: date, status: 'verified', coverage: 'complete', games: [], source: 'ESPN schedule and statistics', source_at: time, received_at: time, source_hash: 'a'.repeat(64), live: true };
}
const response = () => Response.json(packet());
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(at); vi.clearAllMocks();
  mocks.cached.mockImplementation((day: string, fresh: NbaScheduleReader) => fresh(day));
  const query: Record<string, unknown> = {}; for (const key of ['select', 'eq']) query[key] = () => query;
  query.maybeSingle = mocks.saved; mocks.db.mockResolvedValue({ from: () => query }); mocks.saved.mockResolvedValue({ data: null, error: null });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('NBA live receipt recovery', () => {
  it('awaits fresh statistics on the first request after idle instead of returning an expired cache entry', async () => {
    const old = receipt(180_000), fresh = receipt(1_000), read = vi.fn().mockResolvedValue(fresh);
    expect(await currentNbaSchedule(date, async () => old, read, () => at - 1)).toBe(old);
    expect(read).not.toHaveBeenCalled();
    expect(await currentNbaSchedule(date, async () => old, read, () => at)).toBe(fresh);
    expect(read).toHaveBeenCalledExactlyOnceWith(date);
    expect(old.received_at).toBe('2026-11-15T16:57:00.000Z');
  });

  it('shares one ESPN request between background refresh and foreground recovery', async () => {
    let finish!: (value: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
    const read = createNbaScheduleTransport({ fetcher, now: () => at });
    let background!: Promise<ScheduleDay>;
    const cached: NbaScheduleReader = async day => { background = read(day); return receipt(600_000); };
    const result = currentNbaSchedule(date, cached, read, () => at);
    await Promise.resolve(); finish(response());
    expect(await result).toBe(await background); expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await result).games[0].home_stats).toMatchObject({ record: '8-3', stats: [{ label: 'Points / game', value: '112.3' }] });
  });

  it('loads current NBA records, stats and leaders without any publisher/database read', async () => {
    mocks.cached.mockResolvedValue(receipt(600_000)); mocks.fetcher.mockResolvedValue(response());
    const result = await getSchedule(date);
    expect(result.live).toBe(true); expect(result.received_at).toBe(new Date(at).toISOString());
    expect(result.games[0].home_stats).toEqual({ record: '8-3', stats: [{ label: 'Points / game', value: '112.3' }], leaders: [{ name: 'Example Player', label: 'Points Per Game', value: '27.4' }] });
    expect(mocks.fetcher).toHaveBeenCalledTimes(1); expect(mocks.db).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('sportsbook');
  });

  it('retains a saved snapshot and its original times only after live recovery fails', async () => {
    const old = receipt(600_000), saved = { ...receipt(86_400_000), live: undefined, source: 'Saved publisher schedule', games: [{ game_id: '123', start_utc: '2026-11-15T23:00:00Z', home_abbr: 'BOS', away_abbr: 'DAL', home_name: 'Boston', away_name: 'Dallas', status: 'scheduled' }] };
    mocks.cached.mockResolvedValue(old); mocks.fetcher.mockResolvedValue(new Response(null, { status: 403 })); mocks.saved.mockResolvedValue({ data: saved, error: null });
    expect(await getSchedule(date)).toBe(saved);
    expect(saved.received_at).toBe('2026-11-14T17:00:00.000Z'); expect(old.received_at).toBe('2026-11-15T16:50:00.000Z');
    expect(mocks.fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not synthesize an empty verified day when live and saved sources are missing', async () => {
    mocks.cached.mockResolvedValue(receipt(600_000)); mocks.fetcher.mockResolvedValue(new Response(null, { status: 429 }));
    expect(await getSchedule(date)).toMatchObject({ status: 'not_synced', coverage: 'partial', games: [], source_at: null, received_at: null });
  });

  it('keeps historical dates on their recorded snapshot without a current ESPN fetch', async () => {
    const saved = { ...receipt(86_400_000), schedule_date: '2026-11-14', live: undefined };
    mocks.saved.mockResolvedValue({ data: saved, error: null });
    expect(await getSchedule('2026-11-14')).toBe(saved);
    expect(mocks.cached).not.toHaveBeenCalled(); expect(mocks.fetcher).not.toHaveBeenCalled();
  });

  it('rejects wrong-date, future, stale and invalid refreshed receipts instead of relabeling them', async () => {
    for (const updated of [receipt(180_000), receipt(-1), { ...receipt(), received_at: 'invalid' }, { ...receipt(), schedule_date: '2026-11-16' }, { ...receipt(), source_hash: 'bad' }, { ...receipt(), source_at: null }]) {
      expect(isCurrentNbaSchedule(date, updated, at)).toBe(false);
      await expect(currentNbaSchedule(date, async () => receipt(600_000), async () => updated, () => at)).rejects.toThrow('expired or invalid');
    }
  });
});

describe('bounded NBA free transport', () => {
  it.each([new DOMException('timed out', 'TimeoutError'), new TypeError('fetch failed')])('retries a transient network failure only once: %s', async error => {
    const fetcher = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(response()), sleep = vi.fn().mockResolvedValue(undefined);
    const result = await createNbaScheduleTransport({ fetcher, sleep, now: () => at })(date);
    expect(result.games).toHaveLength(1); expect(fetcher).toHaveBeenCalledTimes(2); expect(sleep).toHaveBeenCalledExactlyOnceWith(250);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ cache: 'no-store', redirect: 'error' });
  });
  it.each([500, 502, 503, 504])('recovers from transient HTTP%i within two attempts', async status => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status })).mockResolvedValueOnce(response());
    expect((await createNbaScheduleTransport({ fetcher, sleep: async () => {}, now: () => at })(date)).games).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('does not retry refusals, explicit backoff, malformed JSON or wrong-date schedules', async () => {
    for (const value of [new Response(null, { status: 403 }), new Response(null, { status: 429 }), new Response(null, { status: 503, headers: { 'retry-after': '60' } }), new Response('invalid JSON'), Response.json({ unavailable: true }), Response.json({ events: [{ ...packet().events[0], date: '2026-11-16T23:00:00Z' }] })]) {
      const fetcher = vi.fn().mockResolvedValue(value), sleep = vi.fn();
      await expect(createNbaScheduleTransport({ fetcher, sleep })(date)).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(1); expect(sleep).not.toHaveBeenCalled();
    }
  });
  it('caps failed cold reads at two attempts and allows a later successful visit', async () => {
    const fetcher = vi.fn().mockRejectedValue(new DOMException('timed out', 'TimeoutError')), sleep = vi.fn().mockResolvedValue(undefined);
    const read = createNbaScheduleTransport({ fetcher, sleep, now: () => at });
    await expect(currentNbaSchedule(date, read, read, () => at)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockResolvedValueOnce(response());
    expect((await read(date)).games).toHaveLength(1); expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it('rejects invalid dates before requesting any source', async () => {
    const fetcher = vi.fn(); await expect(createNbaScheduleTransport({ fetcher })('2026-02-30')).rejects.toThrow('Invalid schedule date'); expect(fetcher).not.toHaveBeenCalled();
  });
});
