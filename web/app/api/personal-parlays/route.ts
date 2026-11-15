import { getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";
import { supabaseServer } from "@/lib/supabase/server";
import { readBody, sameOrigin } from "@/lib/assistant/http";
import { parsePersonalParlay, personalParlayId, personalParlaySport, personalParlayTicket, type PersonalParlayRow } from "@/lib/personalParlays";
import type { Json } from "@/lib/database.types";

const headers = { "Cache-Control": "private, no-store" };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
const unavailable = () => json({ mode: "unavailable", error: "Account parlay storage is unavailable. You can keep a copy on this device and retry syncing later." }, 503);
async function viewer() {
  const current = await getViewer();
  return current?.groups.length ? current : null;
}

export async function GET(request: Request) {
  const sport = new URL(request.url).searchParams.get("sport");
  if (!personalParlaySport(sport)) return json({ error: "Choose NBA, NHL or NFL." }, 400);
  if (DEMO) return json({ mode: "local", tickets: [] });
  try {
    const current = await viewer();
    if (!current) return json({ error: "Sign in and join a group first." }, 401);
    const db = await supabaseServer();
    const { data, error } = await db.from("personal_parlays").select("id,sport,legs,created_at")
      .eq("user_id", current.userId).eq("sport", sport).order("created_at", { ascending: false }).limit(100)
      .abortSignal(AbortSignal.timeout(8_000));
    if (error) return unavailable();
    return json({ mode: "account", tickets: ((data ?? []) as unknown as PersonalParlayRow[]).map(personalParlayTicket) });
  } catch { return unavailable(); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Open this action from Slide." }, 403);
  let body;
  try { body = await readBody(request, 16_000); } catch { return json({ error: "Invalid personal parlay." }, 400); }
  const ticket = parsePersonalParlay(body.ticket);
  if (!ticket) return json({ error: "Choose two to eight different games with valid teams and start times." }, 400);
  if (DEMO) return json({ mode: "local" });
  try {
    const current = await viewer();
    if (!current) return json({ error: "Sign in and join a group first." }, 401);
    const db = await supabaseServer();
    const { data, error } = await db.from("personal_parlays")
      .insert({ id: ticket.id, user_id: current.userId, sport: ticket.sport, legs: ticket.legs as unknown as Json })
      .select("id,sport,legs,created_at").abortSignal(AbortSignal.timeout(8_000)).single();
    if (error?.code === "23505") {
      const previous = await db.from("personal_parlays").select("id,sport,legs,created_at")
        .eq("id", ticket.id).eq("user_id", current.userId).abortSignal(AbortSignal.timeout(8_000)).maybeSingle();
      if (previous.error) return unavailable();
      const normalized = parsePersonalParlay(previous.data);
      if (!normalized || normalized.sport !== ticket.sport || JSON.stringify(normalized.legs) !== JSON.stringify(ticket.legs))
        return json({ error: "This ticket ID was already saved with different selections." }, 409);
      return json({ mode: "account", ticket: personalParlayTicket(previous.data as unknown as PersonalParlayRow) });
    }
    if (error || !data) return unavailable();
    return json({ mode: "account", ticket: personalParlayTicket(data as unknown as PersonalParlayRow) }, 201);
  } catch { return unavailable(); }
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Open this action from Slide." }, 403);
  let body;
  try { body = await readBody(request, 1_000); } catch { return json({ error: "Invalid ticket ID." }, 400); }
  if (!personalParlayId(body.id)) return json({ error: "Invalid ticket ID." }, 400);
  if (DEMO) return json({ mode: "local" });
  try {
    const current = await viewer();
    if (!current) return json({ error: "Sign in and join a group first." }, 401);
    const db = await supabaseServer();
    const { error } = await db.from("personal_parlays").delete().eq("id", body.id).eq("user_id", current.userId)
      .abortSignal(AbortSignal.timeout(8_000));
    if (error) return unavailable();
    return json({ mode: "account", deleted: true });
  } catch { return unavailable(); }
}
