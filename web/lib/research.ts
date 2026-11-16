import type { AdvisorEvent } from './advisor/types';

export function researchGameHref(event: AdvisorEvent, date: string) {
  const id = event.id.split(':')[1];
  if (!/^\d+$/.test(id ?? '')) return `/${event.sport.toLowerCase()}`;
  if (event.sport === 'NBA') return `/game/${id}?d=${date}`;
  if (event.sport === 'NHL') return `/nhl?game=${id}&date=${date}`;
  if (event.sport === 'NFL') return `/nfl?date=${date}&view=research&game=${id}`;
  return '/ufc';
}

export function researchMatches(event: AdvisorEvent, search: string) {
  return `${event.label} ${event.aliases?.join(' ') ?? ''} ${event.selections.map(s => s.label).join(' ')} ${event.facts.map(f => `${f.label} ${f.value}`).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase());
}

/** Keep the next game visible above completed games in a whole-week view. */
export function researchEventOrder(a: AdvisorEvent, b: AdvisorEvent) {
  const priority = { live: 0, scheduled: 1, unknown: 2, postponed: 3, final: 4 };
  const rank = priority[a.status] - priority[b.status];
  if (rank) return rank;
  const time = (event: AdvisorEvent) => Date.parse(event.startsAt ?? '') || 0;
  return a.status === 'final' ? time(b) - time(a) : time(a) - time(b);
}

/** Only display independently dated, usable model evidence. */
export function researchModelAvailable(model: AdvisorEvent['selections'][number]['model'], now: number) {
  return !!model && model.status === 'unvalidated' && model.probability != null && Number.isFinite(model.probability)
    && model.probability >= 0 && model.probability <= 1 && Date.parse(model.asOf) <= now
    && (!model.validUntil || Date.parse(model.validUntil) > now);
}
