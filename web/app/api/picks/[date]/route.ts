import { changedGames } from "@/lib/material";
import { secondsUntilClose } from "@/lib/board";
import { assertSnapshot, getGames, getSlate, getPicksForGames, getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";
import { predictionRun, quoteSnapshot } from "@/lib/analysis";

// The slate's priced legs (every side the model priced, with the book's price
// and the blended chance) for the games in a slip. RLS limits picks to members.
// Nothing is served for a game whose pricing has closed (two minutes before
// tip, or no tip time), and a browser may keep an answer only until then.

export async function GET(req: Request, ctx: { params: Promise<{ date: string }> }) {
  const { date } = await ctx.params;
  const games = new URL(req.url).searchParams.getAll("g");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || games.length === 0 || games.length > 20 || games.some((g) => !/^\d{1,16}$/.test(g))) {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  if (!DEMO && !(await getViewer())) return Response.json({ error: "sign in first" }, { status: 401 });
  const noStore = { "cache-control": "no-store" };
  try {
    const ids = [...new Set(games)];
    const [slateGames, slate] = await Promise.all([getGames(date), getSlate(date)]);
    const starts = ids.map((id) => slateGames.find((g) => g.game_id === id)?.start_utc);
    if (starts.some((s) => s === undefined)) {
      return Response.json({ error: "That game isn't on this slate." }, { status: 404, headers: noStore });
    }
    const open = secondsUntilClose(starts);
    if (open <= 0) {
      return Response.json(
        { error: "This game has started or tips off within two minutes. Pricing closes two minutes before tip." },
        { status: 409, headers: noStore },
      );
    }
    const rows = await getPicksForGames(date, ids);
    if (secondsUntilClose(starts) <= 0) return Response.json({ error: "Pregame analysis closed while loading." }, { status: 409, headers: noStore });
    if (ids.some((id) => changedGames(slate)[id])) return Response.json({ error: "Model inputs changed or could not be checked. Predictions need recomputation." }, { status: 409, headers: noStore });
    const requested = new URL(req.url).searchParams.get("v");
    if (requested && requested !== quoteSnapshot(slate)) return Response.json({ error: "A newer quote snapshot is available. Reload the page." }, { status: 409, headers: noStore });
    await assertSnapshot(date, slate);
    const headers: Record<string, string> = { "cache-control": "private, no-store" };
    // the run these prices are from, so the slip can tell them from a newer run's
    const run = slate?.slate_date === date ? predictionRun(slate) : null;
    if (run) headers["x-prices-at"] = run;
    if (run) headers["x-prediction-run-id"] = run;
    const snapshot = quoteSnapshot(slate);
    if (snapshot) headers["x-quote-snapshot-id"] = snapshot;
    // the URL carries the run's price time, so a cached answer always belongs to that run
    return Response.json(rows, { headers });
  } catch (e) {
    // never an empty list on failure: the slip would price the ticket without the slate's prices
    return Response.json({ error: (e as Error).message }, { status: 503, headers: noStore });
  }
}
