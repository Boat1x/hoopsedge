import type { AnalysisEvidence, GroundedAnalysis } from '@/lib/analysis/types';
import type { AdvisorConstraints, AdvisorData, AdvisorEvent, AdvisorSearch, AdvisorSelection } from './types';

const odds = (value: number) => `${value > 0 ? '+' : ''}${Math.round(value)}`;
const pct = (value: number | null) => value === null ? 'Unavailable' : `${(value * 100).toFixed(1)}%`;
const clip = (value: string, length: number) => value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, length);
export function advisorEventInScope(event: AdvisorEvent, constraints: AdvisorConstraints): boolean {
  return constraints.sports.includes(event.sport) && (constraints.eventIds === undefined
    || constraints.eventIds.includes(event.id) || constraints.eventIds.includes(`${event.sport}:${event.id}`));
}
/** The explanation gets numbers only from this canonical, server-computed packet. */
export function advisorEvidence(data: AdvisorData, result: AdvisorSearch, selectedSelectionId?: string): AnalysisEvidence {
  const selected = selectedSelectionId ? data.events.find(e => e.selections.some(s => s.id === selectedSelectionId)) : undefined;
  if (selectedSelectionId && !selected) throw new Error('This selection is unavailable. Refresh the data.');
  const scoped = data.events.filter(event => advisorEventInScope(event, result.constraints));
  // A previous focused pick cannot override a newly interpreted sport/event filter.
  const selectedEvent = selected && advisorEventInScope(selected, result.constraints) ? selected : undefined;
  const chosen = selectedEvent?.selections.find(s => s.id === selectedSelectionId);
  const ticket = result.tickets[0];
  const targetEvents = selectedEvent ? [selectedEvent] : scoped.filter(e =>
    !ticket || ticket.legs.some(l => l.eventId === e.id && l.sport === e.sport)).slice(0, 5);
  const sports = [...new Set(targetEvents.map(e => e.sport))];
  const evidence: AnalysisEvidence = { sport: sports.length === 1 ? sports[0] : 'MIXED',
    title: clip(chosen ? `${selectedEvent!.label}: ${chosen.label}` : 'Slide parlay research', 400),
    modelVersion: clip([...new Set(targetEvents.flatMap(e => e.selections.map(s => s.model?.version).filter(Boolean)))].slice(0, 5).join(', ') || 'No supported independent probability model', 600),
    asOf: clip(data.asOf, 80), source: 'Slide canonical model evidence and archived sportsbook observations', facts: [],
    limitations: [
      'No prospective profitable betting strategy is established. Model research leans are not validated betting recommendations.',
      'A requested payout changes the search constraints, never the model probabilities or event research ranking.',
      'Combined prices are products of recorded singles at the same sportsbook, not verified full-ticket sportsbook offers.',
      'One leg per event avoids same-game combination assumptions. Cross-event independence and a calibrated joint ticket probability have not been established.',
      'No joint ticket win probability or expected value is supplied. Pushes, voids, eligibility and settlement rules require verification at the book.',
      ...data.warnings.slice(0, 4).map(value => clip(value, 600)), ...result.unavailable.slice(0, 5).map(i => clip(i.reason, 600)),
    ] };
  const add = (id: string, label: string, value: string) => evidence.facts.push({ id, label: clip(label, 200), value: clip(value, 1800) });
  add('scope', 'Research boundaries', evidence.limitations.slice(0, 5).join(' '));
  add('target', 'Your requested constraints', `Target range ${odds(result.constraints.minAmerican)} to ${odds(result.constraints.maxAmerican)}; preferred ${result.constraints.preferredAmerican ? odds(result.constraints.preferredAmerican) : 'none'}; ${result.constraints.minLegs} to ${result.constraints.maxLegs} legs; sportsbook ${result.constraints.bookKey ?? 'compare each book separately'}. All explicit locked selections must be included.`);
  add('search', 'Search result', `${result.tickets.length} calculated target matches. Status: ${result.status}. Searched ${result.search.visited} states. Exhaustive within eligible inputs: ${result.search.complete ? 'yes' : 'no; bounded search stopped, so no global optimum or absence claim is justified'}. ${result.unavailable.map(i => i.reason).join(' ')}`);
  if (!targetEvents.length) add('coverage', 'Evidence within your scope', 'No event evidence is available within the requested sports and event filters. No other sport or matchup was substituted.');
  if (ticket) add('ticket', 'First target match', `${ticket.legs.length} legs at ${ticket.book}. Calculated singles product ${odds(ticket.calculatedAmerican)}, decimal ${ticket.calculatedDecimal.toFixed(4)}. Earliest recorded price ${ticket.oldestQuotedAt}; calculation expires ${ticket.expiresAt}. Ranking: ${ticket.rankReason.join(' ')}. No full-ticket quote, joint win probability or ticket EV.`);
  let eventIndex = 0;
  for (const event of targetEvents) {
    const prefix = `event${++eventIndex}`;
    add(prefix, `${event.sport}: ${event.label}`, `Event status ${event.status}; starts ${event.startsAt ?? 'unverified'}; source evidence ${event.evidenceAt ?? 'unavailable'}. ${event.warnings.join(' ')}`);
    for (const [i, fact] of event.facts.slice(0, 5).entries()) add(`${prefix}_fact${i}`, fact.label, `${fact.value} Source: ${fact.source}. Recorded: ${fact.asOf ?? 'unknown'}.`);
    const selections: AdvisorSelection[] = chosen && event === selectedEvent ? [chosen]
      : ticket ? event.selections.filter(s => ticket.legs.some(l => l.selectionId === s.id && l.sport === event.sport))
      : event.selections.filter(s => s.id === event.lean?.selectionId).slice(0, 1);
    for (const [i, selection] of selections.entries()) {
      const model = selection.model;
      add(`${prefix}_selection${i}`, selection.label, `Market ${selection.market}; side ${selection.side}; line ${selection.line ?? 'none'}; ${selection.warnings.join(' ')}. ${model ? `Model ${model.version}, status ${model.status}, conditional win estimate ${pct(model.probability)}, unconditional push/void ${pct(model.pushProbability)}. Forecast recorded ${model.asOf}; source ${model.sourceId}. Validation: ${model.validation}. Limits: ${model.limitations.join(' ')}` : 'No supported independent model probability is attached. Market prices or descriptive scoring means must not be promoted into a model probability.'}`);
      const ticketQuote = ticket?.legs.find(l => l.selectionId === selection.id && l.sport === event.sport)?.quoteId;
      const requestedBook = result.constraints.bookKey;
      const offers = selection.quotes.filter(q => (!requestedBook || q.bookKey === requestedBook)
        && Number.isFinite(Date.parse(q.quotedAt)) && Number.isFinite(Date.parse(q.capturedAt)));
      // A ticket keeps its exact source observation. Standalone research uses
      // the latest recorded quote within the requested book, never array order
      // or a substitute venue with a more attractive price.
      const quote = ticketQuote ? offers.find(q => q.id === ticketQuote) : [...offers].sort((a, b) =>
        Date.parse(b.quotedAt) - Date.parse(a.quotedAt) || Date.parse(b.capturedAt) - Date.parse(a.capturedAt)
        || a.id.localeCompare(b.id))[0];
      if (quote) add(`${prefix}_quote${i}`, `Recorded price: ${selection.label}`, `${quote.book}: ${odds(quote.american)}. Bookmaker timestamp ${quote.quotedAt}; capture timestamp ${quote.capturedAt}; original source ${quote.sourceId}. Model and quote timestamps may differ. No arithmetic comparison with a forecast from another capture is provided; this is not a verified available ticket price.`);
      else add(`${prefix}_quote${i}`, `Recorded price unavailable: ${selection.label}`, ticketQuote
        ? 'The exact quote used by this ticket is unavailable within the requested bookmaker scope. No other quote was substituted.'
        : requestedBook ? `No recorded quote is available for this selection at the requested bookmaker ${requestedBook}. No other bookmaker was substituted.`
          : 'No recorded quote is available for this selection. Its model research remains separate from sportsbook pricing.');
    }
  }
  // Hard bounds keep evidence interpretable and within the existing explanation budget.
  while (JSON.stringify(evidence).length > 24_000 && evidence.facts.length > 4) evidence.facts.pop();
  return evidence;
}

export function computedAdvisorExplanation(evidence: AnalysisEvidence, reason: GroundedAnalysis['status'] = 'not-configured'): GroundedAnalysis {
  const focus = evidence.facts.find(f => /_selection/.test(f.id));
  const search = evidence.facts.find(f => f.id === 'search')!;
  return { status: 'computed', fallbackReason: reason === 'generated' || reason === 'unavailable' || reason === 'rejected' || reason === 'not-configured' ? reason : 'unavailable', evidence,
    summary: [{ text: focus ? `${focus.label}: ${focus.value}` : search.value, evidenceIds: [focus?.id ?? 'search'] }],
    counterpoints: [{ text: 'Recorded prices and model estimates are research evidence. The target payout does not establish a betting edge or a joint chance of winning.', evidenceIds: ['scope', 'target'] }] };
}
