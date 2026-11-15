import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ viewer: vi.fn(), database: vi.fn(), data: vi.fn(), search: vi.fn(), demo: false }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({ getViewer: mocks.viewer }));
vi.mock('@/lib/env', () => ({ get DEMO() { return mocks.demo; } }));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: mocks.database }));
vi.mock('@/lib/advisor/data', () => ({ getAdvisorData: mocks.data }));
vi.mock('@/lib/analysis/budget', () => ({ boundedAnalysis: (_: string, fn: () => unknown) => fn() }));
vi.mock('@/lib/advisor/engine', async original => ({ ...await original<object>(), searchAdvisor: mocks.search }));
import { GET, POST, DELETE } from '@/app/api/advisor/tickets/route';
import { createAdvisorDemo } from '@/lib/advisor/demo';
import { advisorSnapshot } from '@/lib/advisor/saved';
const engine = await vi.importActual<typeof import('@/lib/advisor/engine')>('@/lib/advisor/engine');
const now = Date.parse('2026-11-15T16:00:00Z'), id = '00000000-0000-4000-8000-000000000011';
function fixtures() {
  const data = createAdvisorDemo(['NBA'], '2026-11-15', now), constraints = engine.defaultAdvisorConstraints(['NBA']);
  const result = engine.searchAdvisor(data.events, constraints, now), ticket = advisorSnapshot(data, result, result.tickets[0], id, now);
  return { data, result, ticket, body: { id, sports: ['NBA'], date: '2026-11-15', constraints, ticketId: ticket.ticketId }, row: { id, snapshot: ticket, created_at: ticket.createdAt, ticket_key: ticket.ticketId } };
}
function query(result: unknown) {
  const chain = { select: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn(), insert: vi.fn(), delete: vi.fn(), single: vi.fn(), maybeSingle: vi.fn(), abortSignal: vi.fn(),
    then: (resolve: (v: unknown) => unknown, reject?: (v: unknown) => unknown) => Promise.resolve(result).then(resolve, reject) };
  for (const [key, method] of Object.entries(chain)) if (key !== 'then') (method as ReturnType<typeof vi.fn>).mockReturnValue(chain);
  return chain;
}
const request = (method: string, body?: unknown, origin = 'https://slide.test') => new Request('https://slide.test/api/advisor/tickets', { method,
  headers: { origin, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); vi.clearAllMocks(); mocks.demo = false; mocks.viewer.mockResolvedValue({ userId: 'owner', groups: [{}] }); mocks.data.mockResolvedValue(fixtures().data); mocks.search.mockImplementation(engine.searchAdvisor); });
afterEach(() => vi.useRealTimers());
describe('advisor saved account API', () => {
  it('rejects unauthenticated, groupless and cross-origin actions before reads or writes', async () => {
    mocks.viewer.mockResolvedValue(null);
    expect((await GET()).status).toBe(401); expect((await POST(request('POST', fixtures().body))).status).toBe(401);
    mocks.viewer.mockResolvedValue({ userId: 'owner', groups: [] });
    expect((await DELETE(request('DELETE', { id }))).status).toBe(401);
    expect((await POST(request('POST', fixtures().body, 'https://other.test'))).status).toBe(403);
    expect(mocks.database).not.toHaveBeenCalled(); expect(mocks.data).not.toHaveBeenCalled();
  });
  it('recomputes the ticket and ignores forged labels, owner, price and model fields', async () => {
    const f = fixtures(), read = query({ data: null, error: null }), write = query({ data: f.row, error: null });
    mocks.database.mockResolvedValue({ from: vi.fn().mockReturnValueOnce(read).mockReturnValueOnce(write) });
    const response = await POST(request('POST', { ...f.body, user_id: 'attacker', snapshot: { calculatedAmerican: 999999 }, legs: [{ label: 'invented' }] }));
    expect(response.status).toBe(201); expect(write.insert).toHaveBeenCalledWith({ user_id: 'owner', id, ticket_key: f.ticket.ticketId, snapshot: f.ticket });
    expect((await response.json()).ticket).toEqual(f.ticket); expect(read.eq).toHaveBeenCalledWith('user_id', 'owner');
  });
  it('returns own prior snapshot idempotently without treating it as fresh evidence', async () => {
    const f = fixtures(), read = query({ data: f.row, error: null }); mocks.database.mockResolvedValue({ from: vi.fn().mockReturnValue(read) });
    vi.setSystemTime(now + 86400000);
    expect((await POST(request('POST', f.body))).status).toBe(200); expect(mocks.data).not.toHaveBeenCalled();
    expect((await POST(request('POST', { ...f.body, ticketId: 'other' }))).status).toBe(409);
  });
  it('rejects changed or expired quotes, including expiration during the search', async () => {
    const f = fixtures(); mocks.demo = true;
    const stale = structuredClone(f.data); stale.events.forEach(e => e.selections.forEach(s => s.quotes.forEach(q => q.quotedAt = new Date(now - 3600000).toISOString()))); mocks.data.mockResolvedValue(stale);
    expect((await POST(request('POST', f.body))).status).toBe(409);
    mocks.data.mockResolvedValue(f.data); mocks.search.mockImplementation((...args: Parameters<typeof engine.searchAdvisor>) => { const result = engine.searchAdvisor(...args); vi.setSystemTime(Date.parse(result.tickets[0].expiresAt)); return result; });
    expect((await POST(request('POST', f.body))).status).toBe(409);
  });
  it('treats database cutoff failure as a rebuild, and filters reads/deletes by owner', async () => {
    const f = fixtures(), read = query({ data: null }), write = query({ error: { code: '23514' } });
    mocks.database.mockResolvedValue({ from: vi.fn().mockReturnValueOnce(read).mockReturnValueOnce(write) });
    expect((await POST(request('POST', f.body))).status).toBe(409);
    const list = query({ data: [f.row, { ...f.row, snapshot: {} }], error: null }), remove = query({ error: null });
    mocks.database.mockResolvedValue({ from: vi.fn().mockReturnValueOnce(list).mockReturnValueOnce(remove) });
    const response = await GET(); expect(response.headers.get('Cache-Control')).toBe('private, no-store'); expect((await response.json()).tickets).toHaveLength(1);
    expect(list.eq).toHaveBeenCalledWith('user_id', 'owner'); expect(list.limit).toHaveBeenCalledWith(100);
    expect((await DELETE(request('DELETE', { id }))).status).toBe(200); expect(remove.eq).toHaveBeenCalledWith('user_id', 'owner');
  });
});
