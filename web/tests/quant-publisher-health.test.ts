import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('react', () => ({ cache: (fn: unknown) => fn }));
vi.mock('@/lib/env', () => ({ DEMO: false }));
vi.mock('@/lib/data', () => ({ getLatestSlate: async () => null, getGames: vi.fn(), getPicks: vi.fn() }));
vi.mock('@/lib/nhl/data', () => ({ getNhlSlate: async () => ({ warnings: [], games: [] }) }));
vi.mock('@/lib/ufc/analysis-data', () => ({ upcomingUfcResearch: async () => [] }));
const fixture = vi.hoisted(() => ({ rows: [] as Array<{ id: string; kind: string; sport: string; report: Record<string, unknown>; created_at: string }> }));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => ({ from: () => {
  const filters: Array<[string, string]> = [];
  const query = {
    select: () => query,
    eq: (field: string, value: string) => { filters.push([field, value]); return query; },
    order: () => query,
    limit: async (count: number) => ({ data: fixture.rows.filter(row => filters.every(([field, value]) =>
      (field.startsWith('report->>') ? row.report[field.slice(9)] : row[field as 'kind' | 'sport']) === value))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, count), error: null }),
  };
  return query;
} }) }));
import { getQuantDesk } from '@/lib/quant/data';
const daily = { id: 'model', kind: 'publisher', sport: 'nba', created_at: '2026-11-15T20:01:00Z',
  report: { operation: 'daily-analysis', state: 'missed_deadline', checked_at: '2026-11-15T20:01:00Z', publication: null } };
const collector = { id: 'quotes', kind: 'publisher', sport: 'nba', created_at: '2026-11-15T20:15:00Z',
  report: { schema: 'game-market-worker-v1', status: 'ok', checkedAt: '2026-11-15T20:15:00Z', results: [] } };
beforeEach(() => { fixture.rows = []; });
it('does not hide a failed NBA forecast publication behind a newer successful market heartbeat', async () => {
  fixture.rows = [daily, collector];
  const desk = await getQuantDesk('NBA');
  expect(desk.publisher).toEqual(daily.report); expect(desk.publisher).not.toHaveProperty('status', 'ok');
  expect(desk.warnings).toContain('No NBA analysis has been published.');
});
it('does not invent model-publication health when only quote collection has run', async () => {
  fixture.rows = [collector]; expect((await getQuantDesk('NBA')).publisher).toBeNull();
});
it('preserves the existing UFC sampler-health report', async () => {
  const ufc = { ...collector, sport: 'ufc', report: { schema: 'ufc-forward-worker-v1', status: 'captured' } };
  fixture.rows = [ufc]; expect((await getQuantDesk('UFC')).publisher).toEqual(ufc.report);
});
