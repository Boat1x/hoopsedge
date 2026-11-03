import { changedGames } from "@/lib/material";
import { predictionRun, quoteSnapshot } from "@/lib/analysis";
import { decodePack } from "@/lib/simpack";
import { secondsUntilClose } from "@/lib/board";
import { assertSnapshot, getGames, getSlate, getSimPack, getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";

// The gzip'd sim pack for one game. Membership is enforced by RLS on
// sim_packs (get_sim_pack runs as the signed-in user). Not served once the
// game's pricing has closed (two minutes before tip, or no tip time), and a
// browser may keep it only until then.

export async function GET(_req: Request, ctx: { params: Promise<{ date: string; game: string }> }) {
  const { date, game } = await ctx.params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,16}$/.test(game)) {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  if (!DEMO && !(await getViewer())) return Response.json({ error: "sign in first" }, { status: 401 });
  const noStore = { "cache-control": "no-store" };
  let bytes: Uint8Array | null;
  let open: number;
  try {
    const g = (await getGames(date)).find((x) => x.game_id === game);
    if (!g) return Response.json({ error: "That game isn't on this slate." }, { status: 404, headers: noStore });
    open = secondsUntilClose([g.start_utc]);
    if (open <= 0) {
      return Response.json(
        { error: "This game has started or tips off within two minutes. Pricing closes two minutes before tip." },
        { status: 409, headers: noStore },
      );
    }
    bytes = await getSimPack(date, game);
    const slate = await getSlate(date);
    if (changedGames(slate)[game]) return Response.json({ error: "Material model inputs changed or could not be verified; recomputation required." }, { status: 409, headers: noStore });
    const requested = new URL(_req.url).searchParams.get("v");
    if (requested && requested !== quoteSnapshot(slate)) throw new Error("Analysis snapshot changed. Reload the page.");
    if (bytes) {
      const pack = await decodePack(bytes);
      if (pack.run !== predictionRun(slate) || pack.gameId !== game) throw new Error("Incompatible prediction simulation.");
    }
    await assertSnapshot(date, slate);
    open = secondsUntilClose([g.start_utc]);
    if (open <= 0) return Response.json({ error: "Pregame analysis closed while loading." }, { status: 409, headers: noStore });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 503, headers: noStore });
  }
  if (!bytes) return Response.json({ error: "no simulation for this game" }, { status: 404, headers: noStore });
  return new Response(new Blob([bytes as BlobPart]), {
    headers: {
      "content-type": "application/octet-stream",
      "cache-control": "private, no-store",
    },
  });
}
