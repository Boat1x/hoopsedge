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

/** Only display independently dated, usable model evidence. */
export function researchModelAvailable(model: AdvisorEvent['selections'][number]['model'], now: number) {
  return !!model && model.status === 'unvalidated' && model.probability != null && Number.isFinite(model.probability)
    && model.probability >= 0 && model.probability <= 1 && Date.parse(model.asOf) <= now
    && (!model.validUntil || Date.parse(model.validUntil) > now);
}
