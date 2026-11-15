import { decimalOdds } from '@/lib/quant/math';
import type { AdvisorData, AdvisorModel, AdvisorSport, AdvisorSearch, AdvisorTicket } from './types';
import { ADVISOR_SPORTS } from './request';
import { ADVISOR_QUOTE_AGE_MS } from './engine';

export interface SavedAdvisorTicket {
  id: string; createdAt: string; ticketId: string; bookKey: string; book: string;
  calculatedAmerican: number; calculatedDecimal: number; oldestQuotedAt: string; expiresAt: string;
  targetAmerican: number | null; pricingBasis: 'same-book-single-price-product';
  legs: Array<{ eventId: string; selectionId: string; quoteId: string; sport: AdvisorSport; event: string;
    label: string; market: string; line: number | null; startsAt: string; american: number; quotedAt: string;
    sourceId: string; model?: AdvisorModel | null }>;
}
export const advisorSaveId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const text = (value: unknown, max = 2048): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const stamp = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

/** Private personal snapshots only. Never read these back as current market/model inputs. */
export function parseSavedAdvisorTicket(value: unknown): SavedAdvisorTicket | null {
  const row = object(value);
  if (!row || !advisorSaveId(row.id) || !stamp(row.createdAt) || !text(row.ticketId, 4096)
    || !text(row.bookKey, 80) || !/^[a-z0-9_-]+$/.test(row.bookKey) || !text(row.book, 160)
    || row.pricingBasis !== 'same-book-single-price-product' || !stamp(row.oldestQuotedAt) || !stamp(row.expiresAt)
    || typeof row.calculatedDecimal !== 'number' || !Number.isFinite(row.calculatedDecimal) || row.calculatedDecimal <= 1 || row.calculatedDecimal > 1_000_000
    || typeof row.calculatedAmerican !== 'number' || !Number.isFinite(row.calculatedAmerican) || Math.abs(row.calculatedAmerican) < 100
    || row.targetAmerican !== null && (typeof row.targetAmerican !== 'number' || !Number.isFinite(row.targetAmerican) || row.targetAmerican < 100 || row.targetAmerican > 100_000)
    || !Array.isArray(row.legs) || row.legs.length < 2 || row.legs.length > 8) return null;
  const legs: SavedAdvisorTicket['legs'] = [], seen = new Set<string>();
  let product = 1;
  for (const raw of row.legs) {
    const leg = object(raw);
    if (!leg || !ADVISOR_SPORTS.includes(leg.sport as AdvisorSport) || !text(leg.eventId) || !text(leg.selectionId) || !text(leg.quoteId)
      || !text(leg.event, 300) || !text(leg.label, 300) || !text(leg.market, 40) || !['moneyline','spread','total','team_total','player'].includes(leg.market) || !stamp(leg.startsAt) || !stamp(leg.quotedAt) || !text(leg.sourceId)
      || typeof leg.american !== 'number' || !Number.isInteger(leg.american) || Math.abs(leg.american) > 1_000_000 || !decimalOdds(leg.american)
      || leg.line !== null && (typeof leg.line !== 'number' || !Number.isFinite(leg.line))) return null;
    const key = `${leg.sport}:${leg.eventId}`;
    if (seen.has(key)) return null;
    seen.add(key); product *= decimalOdds(leg.american)!;
    // A stored model is context, never an authoritative forecast. Discard malformed extras.
    const m = object(leg.model);
    const model: AdvisorModel | null = m && (m.probability === null || typeof m.probability === 'number' && Number.isFinite(m.probability) && m.probability >= 0 && m.probability <= 1)
      && (m.pushProbability === null || typeof m.pushProbability === 'number' && Number.isFinite(m.pushProbability) && m.pushProbability >= 0 && m.pushProbability < 1)
      && ['recorded-model','research-baseline'].includes(String(m.kind)) && ['unvalidated','invalidated','unavailable'].includes(String(m.status))
      && text(m.sourceId) && stamp(m.asOf) && text(m.version, 200) && text(m.validation, 1200) && Array.isArray(m.limitations)
      && m.limitations.length <= 20 && m.limitations.every(v => text(v, 1200))
      ? { probability: m.probability as number | null, pushProbability: m.pushProbability as number | null, kind: m.kind as AdvisorModel['kind'],
        asOf: m.asOf, version: m.version, sourceId: m.sourceId, status: m.status as AdvisorModel['status'], validation: m.validation,
        limitations: m.limitations as string[], ...(stamp(m.validUntil) ? { validUntil: m.validUntil } : {}),
        ...(text(m.runId) ? { runId: m.runId } : {}), ...(text(m.snapshotId) ? { snapshotId: m.snapshotId } : {}) } : null;
    legs.push({ eventId: leg.eventId, selectionId: leg.selectionId, quoteId: leg.quoteId, sport: leg.sport as AdvisorSport,
      event: leg.event, label: leg.label, market: leg.market, line: leg.line as number | null, startsAt: leg.startsAt,
      american: leg.american, quotedAt: leg.quotedAt, sourceId: leg.sourceId, model });
  }
  const american = product >= 2 ? Math.round((product - 1) * 100) : Math.round(-100 / (product - 1));
  if (Math.abs(product - row.calculatedDecimal) > 1e-8 * product || Math.abs(american - row.calculatedAmerican) > 1) return null;
  const oldest = Math.min(...legs.map(leg => Date.parse(leg.quotedAt)));
  const expires = Math.min(...legs.flatMap(leg => [Date.parse(leg.quotedAt) + ADVISOR_QUOTE_AGE_MS, Date.parse(leg.startsAt) - 120_000]));
  const savedAt = Date.parse(row.createdAt);
  if (Date.parse(row.oldestQuotedAt) !== oldest || Date.parse(row.expiresAt) !== expires || savedAt >= expires
    || legs.some(leg => Date.parse(leg.quotedAt) > savedAt)) return null;
  return { id: row.id, createdAt: row.createdAt, ticketId: row.ticketId, bookKey: row.bookKey, book: row.book,
    calculatedAmerican: row.calculatedAmerican, calculatedDecimal: row.calculatedDecimal, oldestQuotedAt: row.oldestQuotedAt,
    expiresAt: row.expiresAt, targetAmerican: row.targetAmerican as number | null, pricingBasis: 'same-book-single-price-product', legs };
}

export function advisorSnapshot(data: AdvisorData, result: AdvisorSearch, ticket: AdvisorTicket, id: string, now: number): SavedAdvisorTicket {
  const legs = ticket.legs.map(leg => {
    const event = data.events.find(e => e.id === leg.eventId && e.sport === leg.sport);
    const selection = event?.selections.find(s => s.id === leg.selectionId), quote = selection?.quotes.find(q => q.id === leg.quoteId);
    if (!event?.startsAt || !selection || !quote || quote.bookKey !== ticket.bookKey) throw new Error('This ticket changed. Build it again before saving.');
    return { ...leg, event: event.label, label: selection.label, market: selection.market, line: selection.line,
      startsAt: event.startsAt, american: quote.american, quotedAt: quote.quotedAt, sourceId: quote.sourceId, model: selection.model };
  });
  const snapshot = parseSavedAdvisorTicket({ id, createdAt: new Date(now).toISOString(), ticketId: ticket.id,
    bookKey: ticket.bookKey, book: ticket.book, calculatedAmerican: ticket.calculatedAmerican, calculatedDecimal: ticket.calculatedDecimal,
    oldestQuotedAt: ticket.oldestQuotedAt, expiresAt: ticket.expiresAt, targetAmerican: result.constraints.preferredAmerican ?? null,
    pricingBasis: ticket.pricingBasis, legs });
  if (!snapshot) throw new Error('This ticket could not be verified for saving. Build it again.');
  return snapshot;
}

export function advisorTicketText(ticket: SavedAdvisorTicket): string {
  return [`Slide research parlay · ${ticket.book}`, ...ticket.legs.map((leg, i) => `${i + 1}. ${leg.label} — ${leg.event} (${leg.american > 0 ? '+' : ''}${leg.american})`),
    `Calculated singles product: ${ticket.calculatedAmerican > 0 ? '+' : ''}${ticket.calculatedAmerican}.`,
    `Prices recorded ${ticket.oldestQuotedAt}. Saved research snapshot; not a current or confirmed sportsbook parlay quote.`,
    'Check the full ticket price and settlement rules at your book.'].join('\n');
}
