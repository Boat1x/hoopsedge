import { describe, expect, it } from 'vitest';
import { createAdvisorDemo } from '@/lib/advisor/demo';
import { defaultAdvisorConstraints, searchAdvisor } from '@/lib/advisor/engine';
import { advisorSnapshot, advisorTicketText, parseSavedAdvisorTicket } from '@/lib/advisor/saved';
import { advisorRequest } from '@/lib/advisor/request';
const now = Date.parse('2026-11-15T16:00:00Z');
const data = createAdvisorDemo(['NBA'], '2026-11-15', now);
const result = searchAdvisor(data.events, defaultAdvisorConstraints(['NBA']), now);
const snapshot = () => advisorSnapshot(data, result, result.tickets[0], '00000000-0000-4000-8000-000000000001', now);
describe('private advisor snapshots', () => {
  it('retains source contracts, model identity and historical prices', () => {
    const copy = snapshot(); expect(parseSavedAdvisorTicket(copy)).toEqual(copy);
    expect(copy.legs.every(leg => !!leg.quoteId && !!leg.sourceId && !!leg.model?.runId)).toBe(true);
    expect(advisorTicketText(copy)).toContain('not a current or confirmed sportsbook parlay quote');
  });
  it('preserves fractional calculated American products without rounding the target search', () => {
    const fractional = structuredClone(data);
    fractional.events.forEach(e => e.selections.forEach(s => s.quotes.forEach(q => q.american = 225)));
    const found = searchAdvisor(fractional.events, defaultAdvisorConstraints(['NBA']), now);
    const copy = advisorSnapshot(fractional, found, found.tickets[0], snapshot().id, now);
    expect(copy.calculatedAmerican).toBe(956.25); expect(parseSavedAdvisorTicket(copy)).toEqual(copy);
  });
  it('rejects duplicate events, false products, fabricated freshness and unsupported markets', () => {
    const good = snapshot();
    for (const value of [
      { ...good, legs: [good.legs[0], good.legs[0]] }, { ...good, calculatedDecimal: good.calculatedDecimal + 1 },
      { ...good, calculatedAmerican: good.calculatedAmerican + 5 }, { ...good, oldestQuotedAt: new Date(now).toISOString() },
      { ...good, expiresAt: new Date(now + 3600000).toISOString() }, { ...good, createdAt: good.expiresAt }, { ...good, book: null },
      { ...good, legs: good.legs.map(l => ({ ...l, market: 'invented' })) },
    ]) expect(parseSavedAdvisorTicket(value)).toBeNull();
  });
  it('reconstructs only exact server quote identities and drops malformed saved models', () => {
    const copy = structuredClone(data); copy.events.forEach(e => e.selections.forEach(s => s.quotes = []));
    expect(() => advisorSnapshot(copy, result, result.tickets[0], snapshot().id, now)).toThrow(/changed/);
    const malformed = snapshot(); malformed.legs[0].model!.probability = 99;
    expect(parseSavedAdvisorTicket(malformed)?.legs[0].model).toBeNull();
  });
  it('strips client facts and ownership while bounding filter identities', () => {
    const request = { sports: ['NBA'], date: '2026-11-15', constraints: result.constraints, userId: 'forged', odds: 99, facts: ['invented'] };
    expect(advisorRequest(request)).toEqual({ sports: ['NBA'], date: '2026-11-15', constraints: result.constraints, question: '', selectedSelectionId: undefined });
    expect(advisorRequest({ ...request, constraints: { ...result.constraints, sports: ['NFL'] } })).toBeNull();
    expect(advisorRequest({ ...request, date: '2026-02-31' })).toBeNull();
    expect(advisorRequest({ ...request, constraints: { ...result.constraints, selectionIds: Array.from({ length: 1001 }, (_, i) => String(i)) } })).toBeNull();
  });
});
