import { changedGames } from "@/lib/material";
import { predictionRun, quoteSnapshot } from "@/lib/analysis";
import { runChat, type ChatTurn } from "@/lib/assistant/agent";
import { assertSnapshot, getLatestSlate, getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";
import type { SlipLeg } from "@/lib/slip";

// The parlay chat. Claude answers with numbers from the app's own tools only
// (the slate's priced legs and the games' simulations). Needs ANTHROPIC_API_KEY.

export const maxDuration = 120;

export async function POST(req: Request) {
  const viewer = DEMO ? null : await getViewer();
  if (!DEMO && (!viewer || viewer.groups.length === 0)) return Response.json({ error: "Join a group first." }, { status: 401 });
  let slate;
  try {
    slate = await getLatestSlate();
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 503 });
  }
  if (!slate) return Response.json({ error: "No slate yet." }, { status: 404 });

  let body: { messages?: ChatTurn[]; slip?: SlipLeg[] };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  const history = (body.messages ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  if (!history.length || history[history.length - 1].role !== "user") {
    return Response.json({ error: "Ask something first." }, { status: 400 });
  }
  while (history.length && history[0].role !== "user") history.shift();
  const slip = Array.isArray(body.slip) ? body.slip : [];
  if (slip.length > 10 || slip.some((l) => !l || typeof l !== "object" || typeof l.game_id !== "string" || l.market === "spread")) {
    return Response.json({ error: "This ticket contains an unsupported or invalid leg. No partial ticket was priced." }, { status: 400 });
  }
  try {
    const out = await runChat(
      {
        date: slate.slate_date,
        weights: slate.blend_weights ?? {},
        minEdge: slate.min_edge,
        slip,
        pricesAt: slate.meta?.prices_at ?? slate.run_at,
        packRun: predictionRun(slate),
        quoteSnapshotId: quoteSnapshot(slate),
        invalidated: changedGames(slate),
      },
      history,
    );
    await assertSnapshot(slate.slate_date, slate);
    return Response.json(out);
  } catch (e) {
    const msg = (e as Error).message ?? "";
    const status = /rate|overloaded|429|529/i.test(msg) ? 503 : 500;
    return Response.json({ error: status === 503 ? "The chat is busy. Try again in a minute." : `Chat failed: ${msg.slice(0, 200)}` }, { status });
  }
}
