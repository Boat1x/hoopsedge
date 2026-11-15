import { randomUUID } from 'node:crypto';
import { getViewer } from '@/lib/data';
import { DEMO } from '@/lib/env';
import { supabaseServer } from '@/lib/supabase/server';
import { readBody, sameOrigin } from '@/lib/assistant/http';
import { boundedAnalysis } from '@/lib/analysis/budget';
import { getAdvisorData } from '@/lib/advisor/data';
import { advisorQuoteStatus, searchAdvisor } from '@/lib/advisor/engine';
import { advisorRequest } from '@/lib/advisor/request';
import { advisorSaveId, advisorSnapshot, parseSavedAdvisorTicket } from '@/lib/advisor/saved';
import type { Json } from '@/lib/database.types';

export const maxDuration = 120;
const headers = { 'Cache-Control': 'private, no-store' };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
const unavailable = () => json({ mode: 'unavailable', error: 'Account saves are unavailable. Keep a device copy and try again when connected.' }, 503);
async function viewer() { return DEMO ? { userId: 'demo', groups: [{}] } : getViewer(); }
type SavedRow = { id: string; snapshot: Json; created_at: string; ticket_key: string };
const saved = (row: SavedRow) => parseSavedAdvisorTicket({ ...(row.snapshot as object), id: row.id, createdAt: row.created_at });

export async function GET() {
  const current = await viewer();
  if (!current?.groups.length) return json({ error: 'Sign in and join a group first.' }, 401);
  if (DEMO) return json({ mode: 'local', tickets: [] });
  try {
    const db = await supabaseServer();
    const { data, error } = await db.from('advisor_tickets').select('id,ticket_key,snapshot,created_at').eq('user_id', current.userId)
      .order('created_at', { ascending: false }).limit(100).abortSignal(AbortSignal.timeout(8_000));
    if (error) return unavailable();
    return json({ mode: 'account', tickets: (data ?? []).flatMap(row => { const ticket = saved(row); return ticket ? [ticket] : []; }) });
  } catch { return unavailable(); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: 'Open this action from Slide.' }, 403);
  const current = await viewer();
  if (!current?.groups.length) return json({ error: 'Sign in and join a group first.' }, 401);
  let raw;
  try { raw = await readBody(request, 192_000); } catch { return json({ error: 'Invalid save request.' }, 400); }
  const body = advisorRequest(raw);
  if (!body || typeof raw.ticketId !== 'string' || !raw.ticketId.length || raw.ticketId.length > 4096
    || raw.id !== undefined && !advisorSaveId(raw.id)) return json({ error: 'Rebuild this ticket before saving.' }, 400);
  const id = typeof raw.id === 'string' ? raw.id.toLowerCase() : randomUUID(), ticketId = raw.ticketId;
  try {
    return await boundedAnalysis(`advisor-save:${current.userId}`, async () => {
      const db = DEMO ? null : await supabaseServer();
      if (db) {
        const previous = await db.from('advisor_tickets').select('id,ticket_key,snapshot,created_at').eq('user_id', current.userId)
          .eq('id', id).abortSignal(AbortSignal.timeout(8_000)).maybeSingle();
        if (previous.error) return unavailable();
        if (previous.data) {
          const ticket = saved(previous.data);
          return ticket && ticket.ticketId === ticketId ? json({ mode: 'account', ticket })
            : json({ error: 'This save ID already belongs to a different ticket.' }, 409);
        }
      }
      // Client odds, labels, forecasts, ownership and timestamps are never accepted.
      const data = await getAdvisorData({ sports: body.sports, date: body.date }), now = Date.now();
      const result = searchAdvisor(data.events, body.constraints, now), ticket = result.tickets.find(t => t.id === ticketId);
      const savedAt = Date.now();
      if (!ticket || Date.parse(ticket.expiresAt) <= savedAt || ticket.legs.some(leg => {
        const event = data.events.find(e => e.id === leg.eventId && e.sport === leg.sport);
        const selection = event?.selections.find(s => s.id === leg.selectionId), quote = selection?.quotes.find(q => q.id === leg.quoteId);
        return !event || !selection || !quote || advisorQuoteStatus(event, selection, quote, savedAt) !== 'fresh';
      })) return json({ error: 'The prices or selections changed. Build the ticket again before saving.' }, 409);
      const snapshot = advisorSnapshot(data, result, ticket, id, savedAt);
      if (!db) return json({ mode: 'local', ticket: snapshot }, 201);
      const inserted = await db.from('advisor_tickets').insert({ user_id: current.userId, id, ticket_key: ticketId, snapshot: snapshot as unknown as Json })
        .select('id,ticket_key,snapshot,created_at').abortSignal(AbortSignal.timeout(8_000)).single();
      if (inserted.error?.code === '23505') {
        const existing = await db.from('advisor_tickets').select('id,ticket_key,snapshot,created_at').eq('user_id', current.userId)
          .eq('ticket_key', ticketId).abortSignal(AbortSignal.timeout(8_000)).maybeSingle();
        const copy = existing.data && saved(existing.data);
        return copy ? json({ mode: 'account', ticket: copy }) : json({ error: 'This save conflicts with another ticket. Refresh your saved tickets.' }, 409);
      }
      if (inserted.error?.code === '23514') return json({ error: 'This ticket expired before it could be saved. Build it again.' }, 409);
      if (inserted.error || !inserted.data) return unavailable();
      const copy = saved(inserted.data);
      return copy ? json({ mode: 'account', ticket: copy }, 201) : unavailable();
    });
  } catch { return unavailable(); }
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return json({ error: 'Open this action from Slide.' }, 403);
  const current = await viewer();
  if (!current?.groups.length) return json({ error: 'Sign in and join a group first.' }, 401);
  let body;
  try { body = await readBody(request, 1000); } catch { return json({ error: 'Invalid ticket ID.' }, 400); }
  if (!advisorSaveId(body.id)) return json({ error: 'Invalid ticket ID.' }, 400);
  if (DEMO) return json({ mode: 'local', deleted: true });
  try {
    const db = await supabaseServer();
    const { error } = await db.from('advisor_tickets').delete().eq('user_id', current.userId).eq('id', body.id).abortSignal(AbortSignal.timeout(8_000));
    return error ? unavailable() : json({ mode: 'account', deleted: true });
  } catch { return unavailable(); }
}
