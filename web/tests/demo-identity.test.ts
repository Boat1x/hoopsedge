import { afterEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.resetModules(); });
it('keeps the exact demo event identity stable between schedule and game reads', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-15T12:00:00Z')); vi.stubEnv('HOOPSEDGE_UI_FIXTURE', '0'); vi.stubEnv('HOOPSEDGE_ANALYSIS_FIXTURE', '0'); vi.resetModules();
  const { demo } = await import('@/lib/demo');
  const first = demo.games()[0]; vi.advanceTimersByTime(5_000);
  const scheduled = demo.schedule(demo.slate().slate_date)!.games.find(g => g.game_id === first.game_id)!;
  expect(scheduled.start_utc).toBe(first.start_utc); expect(demo.games()[0].start_utc).toBe(first.start_utc);
});
