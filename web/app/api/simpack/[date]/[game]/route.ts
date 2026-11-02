import { getSimPack, getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";

// The gzip'd sim pack for one game. Membership is enforced by RLS on
// sim_packs (get_sim_pack runs as the signed-in user).

export async function GET(_req: Request, ctx: { params: Promise<{ date: string; game: string }> }) {
  const { date, game } = await ctx.params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,16}$/.test(game)) {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  if (!DEMO && !(await getViewer())) return Response.json({ error: "sign in first" }, { status: 401 });
  let bytes: Uint8Array | null;
  try {
    bytes = await getSimPack(date, game);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 503, headers: { "cache-control": "no-store" } });
  }
  if (!bytes) return Response.json({ error: "no simulation for this game" }, { status: 404, headers: { "cache-control": "no-store" } });
  return new Response(new Blob([bytes as BlobPart]), {
    headers: {
      "content-type": "application/octet-stream",
      "cache-control": "private, max-age=600",
    },
  });
}
