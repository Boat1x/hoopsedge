import { getPicksForGames, getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";

// The slate's priced legs (every side the model priced, with the book's price
// and the blended chance) for the games in a slip. RLS limits picks to members.

export async function GET(req: Request, ctx: { params: Promise<{ date: string }> }) {
  const { date } = await ctx.params;
  const games = new URL(req.url).searchParams.getAll("g");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || games.length === 0 || games.length > 20 || games.some((g) => !/^\d{1,16}$/.test(g))) {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  if (!DEMO && !(await getViewer())) return Response.json({ error: "sign in first" }, { status: 401 });
  try {
    const rows = await getPicksForGames(date, [...new Set(games)]);
    // the URL carries the run's price time, so a cached answer always belongs to that run
    return Response.json(rows, { headers: { "cache-control": "private, max-age=300" } });
  } catch (e) {
    // never an empty list on failure: the slip would price the ticket without the slate's prices
    return Response.json({ error: (e as Error).message }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
