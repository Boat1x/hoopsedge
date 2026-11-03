import { selectedDate, validDate } from "@/lib/slateDate";
import { changedGames } from "@/lib/material";
import { predictionRun, quoteSnapshot } from "@/lib/analysis";
import { buildParlays, ToolState, type BuildInput } from "@/lib/assistant/tools";
import { assertSnapshot, getSlate, getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";

// The parlay builder without the chat: the same search, driven by a form.

export const maxDuration = 30;

export async function POST(req: Request) {
  const viewer = DEMO ? null : await getViewer();
  if (!DEMO && (!viewer || viewer.groups.length === 0)) return Response.json({ error: "Join a group first." }, { status: 401 });
  let q: BuildInput & { date?: string }, slate;
  try {
    q = await req.json();
    if (q.date != null && !validDate(q.date)) return Response.json({ error: "Invalid date" }, { status: 400 });
    slate = await getSlate(selectedDate(q.date).date);
  } catch { return Response.json({ error: "Request or saved data unavailable" }, { status: 503 }); }
  if (!slate) return Response.json({ error: "Analysis not published for the selected day." }, { status: 404 });
  try {
    const st = new ToolState({
      date: slate.slate_date,
      weights: slate.blend_weights ?? {},
      minEdge: slate.min_edge,
      slip: [],
      pricesAt: slate.meta?.prices_at ?? slate.run_at,
      packRun: predictionRun(slate),
      quoteSnapshotId: quoteSnapshot(slate),
      invalidated: changedGames(slate),
    });
    const result = await buildParlays(st, q);
    await assertSnapshot(slate.slate_date, slate);
    return Response.json(result);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
