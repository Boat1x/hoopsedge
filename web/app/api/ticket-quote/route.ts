import { selectedDate, validDate } from "@/lib/slateDate";
import { changedGames } from "@/lib/material";
import { ToolState } from "@/lib/assistant/tools";
import { assertSnapshot, getSlate, getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";
import { priceSlip, type SlipLeg } from "@/lib/slip";
import { validAnalysisLegs, verifySingleMarket, verifyTicket } from "@/lib/verifyTicket";
import { predictionRun, quoteSnapshot } from "@/lib/analysis";

export async function POST(req: Request) {
  const viewer = DEMO ? null : await getViewer();
  if (!DEMO && (!viewer || viewer.groups.length === 0)) return Response.json({ error: "Join a group first." }, { status: 401 });
  try {
    const body = await req.json();
    if (!body || typeof body.book !== "string" || !body.book.trim() || body.book.length > 100 || !validAnalysisLegs(body.legs)) {
      return Response.json({ error: "Choose a bookmaker and a complete supported ticket. Spreads and conflicting legs are excluded." }, { status: 400 });
    }
    if (body.date != null && !validDate(body.date)) throw new Error("Invalid date");
    const slate = await getSlate(selectedDate(body.date).date);
    if (!slate) return Response.json({ error: "No slate yet." }, { status: 404 });
    const run = predictionRun(slate);
    if (body.run !== run) return Response.json({ error: "The source run changed. Refresh the ticket before verification." }, { status: 409 });
    const st = new ToolState({ date: slate.slate_date, weights: slate.blend_weights ?? {}, minEdge: slate.min_edge, slip: [], packRun: run, quoteSnapshotId: quoteSnapshot(slate), invalidated: changedGames(slate) });
    const legs = body.legs as SlipLeg[], ids = [...new Set(legs.map(l => l.game_id))];
    for (const id of ids) if (await st.started(id)) throw new Error("A game has started or reached the two-minute pregame cutoff.");
    await st.loadPacks(ids);
    await st.loadPicks(ids);
    priceSlip(legs, st.packs, st.picks, st.env.weights, { modelOnly: true });
    for (const id of ids) if (await st.started(id)) throw new Error("A game reached the two-minute pregame cutoff during verification.");
    await assertSnapshot(slate.slate_date, slate);
    // No full-ticket provider adapter is connected. Never accept a quote from the body
    // and never multiply individual prices to fabricate one.
    return Response.json(verifySingleMarket(legs, body.book.trim(), run, Date.now(), st.picks.get(legs[0].game_id) ?? [])
      ?? verifyTicket(legs, body.book, run, Date.now(), []));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
