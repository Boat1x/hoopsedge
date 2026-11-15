import { getViewer } from '@/lib/data';
import { DEMO } from '@/lib/env';
import { readBody, sameOrigin } from '@/lib/assistant/http';
import { boundedAnalysis } from '@/lib/analysis/budget';
import { getAdvisorData } from '@/lib/advisor/data';
import { searchAdvisor } from '@/lib/advisor/engine';
import { parseAdvisorIntent } from '@/lib/advisor/intent';
import { ADVISOR_SPORTS, advisorRequest, advisorSports } from '@/lib/advisor/request';
import { advisorEventInScope, advisorEvidence } from '@/lib/advisor/evidence';
import { explainAdvisor } from '@/lib/advisor/explain';
import { easternDate, validDate } from '@/lib/slateDate';
import type { AdvisorSearch } from '@/lib/advisor/types';

export const maxDuration = 180;
const headers = { 'Cache-Control': 'private, no-store' };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
async function viewer() { return DEMO ? { userId: 'demo', groups: [{}] } : getViewer(); }
const failure = (error: unknown) => json({ error: error instanceof Error && /^Analysis is busy/.test(error.message)
  ? error.message : 'Slide could not load the research right now. Refresh and try again.' }, 503);

export async function GET(request: Request) {
  const current = await viewer();
  if (!current?.groups.length) return json({ error: 'Sign in and join a group first.' }, 401);
  const params = new URL(request.url).searchParams, sports = advisorSports(params.get('sports')?.split(','));
  const date = params.get('date') ?? easternDate();
  if (!sports || !validDate(date)) return json({ error: 'Choose supported sports and a valid date.' }, 400);
  try { return json(await getAdvisorData({ sports, date })); } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: 'Open the advisor from Slide.' }, 403);
  const current = await viewer();
  if (!current?.groups.length) return json({ error: 'Sign in and join a group first.' }, 401);
  let body;
  try { body = advisorRequest(await readBody(request, 192_000)); } catch { return json({ error: 'The research request is invalid or too large.' }, 400); }
  if (!body) return json({ error: 'Check your sport, target, date, and selection filters.' }, 400);
  try {
    return await boundedAnalysis(`advisor:${current.userId}`, async () => {
      const mentioned = ADVISOR_SPORTS.filter(sport => new RegExp(`\\b${sport}\\b`, 'i').test(body.question));
      const requestedSports = /\b(?:all|every) sports?\b/i.test(body.question) ? ADVISOR_SPORTS
        : ADVISOR_SPORTS.filter(sport => body.sports.includes(sport) || mentioned.includes(sport));
      const loaded = await getAdvisorData({ sports: requestedSports, date: body.date });
      const interpretation = body.question ? parseAdvisorIntent(body.question, loaded.events, body.constraints) : null;
      const constraints = interpretation?.constraints ?? body.constraints;
      const selectedEvent = body.selectedSelectionId ? loaded.events.find(e => e.selections.some(s => s.id === body.selectedSelectionId)) : undefined;
      const scopeChanged = JSON.stringify(constraints.sports) !== JSON.stringify(body.constraints.sports)
        || JSON.stringify(constraints.eventIds) !== JSON.stringify(body.constraints.eventIds);
      if (body.selectedSelectionId && !selectedEvent && !scopeChanged && interpretation?.action !== 'clarify')
        return json({ error: 'This selection is unavailable. Refresh the data.' }, 409);
      const selectedSelectionId = selectedEvent && advisorEventInScope(selectedEvent, constraints) ? body.selectedSelectionId : undefined;
      // Extra sports were loaded only to resolve the text. Return the canonical
      // interpreted scope, so neither the UI nor explanations retain an old sport.
      const data = { ...loaded, events: loaded.events.filter(e => constraints.sports.includes(e.sport)),
        warnings: loaded.warnings.filter(warning => { const sport = ADVISOR_SPORTS.find(s => warning.startsWith(`${s}:`)); return !sport || constraints.sports.includes(sport); }) };
      // Ambiguity is a question, never permission to silently relax a locked pick or target.
      const result: AdvisorSearch = interpretation?.action === 'clarify'
        ? { asOf: new Date().toISOString(), constraints, status: 'invalid', tickets: [], unavailable: [],
          search: { visited: 0, complete: true }, explanationFacts: [] }
        : searchAdvisor(data.events, constraints, Date.now());
      const analysis = body.question && interpretation?.action !== 'clarify'
        ? await explainAdvisor(body.question, advisorEvidence(data, result, selectedSelectionId), request.signal) : null;
      return json({ data, result, interpretation, analysis, selectedSelectionId: selectedSelectionId ?? null });
    });
  } catch (error) { return failure(error); }
}
