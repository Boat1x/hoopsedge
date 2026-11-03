import { getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";
import { NhlAgent } from "@/lib/nhl/agent";
import { getNhlSlate } from "@/lib/nhl/data";

export const maxDuration = 60;
export async function POST(request: Request) {
  if (!DEMO) {
    const viewer = await getViewer();
    if (!viewer?.groups.length) return Response.json({ error: "Join a group first." }, { status: 401 });
  }
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid request." }, { status: 400 }); }
  if (!body || typeof body.question !== "string" || !body.question.trim() || body.question.length > 2000
    || (body.context != null && (typeof body.context !== "object" || Array.isArray(body.context)))
    || [body.context?.gameId, body.context?.playerId].some(x => x != null && (typeof x !== "string" || x.length > 100))) {
    return Response.json({ error: "Supply a question and valid NHL context." }, { status: 400 });
  }
  try {
    return Response.json(await new NhlAgent(getNhlSlate).explainAnalysis(body.question, body.context ?? {}), { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "NHL model inputs are unavailable. Try again shortly." }, { status: 503 });
  }
}
