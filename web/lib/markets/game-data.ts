import "server-only";
import { supabaseServer } from "../supabase/server";
import { DEMO } from "../env";
import { storedGameMarketCapture, type GameMarketSport, type StoredGameMarketCapture } from "./capture";

/** Authenticated RLS reads only. Every request sees newly published captures;
 * original quote and receipt times survive all reads. No provider requests. */
export async function getGameMarketCaptures(sport: GameMarketSport, now = Date.now()): Promise<{ captures: StoredGameMarketCapture[]; warnings: string[] }> {
  if (DEMO) return { captures: [], warnings: [] };
  try {
    const db = await supabaseServer();
    const result = await db.from("quant_reports").select("id,created_at,report").eq("sport", sport.toLowerCase()).eq("kind", "capture")
      .eq("report->>schema", "slide-game-market-capture-v1").gte("created_at", new Date(now - 7 * 86_400_000).toISOString())
      .order("created_at", { ascending: false }).order("id").limit(32).abortSignal(AbortSignal.timeout(6_000));
    if (result.error) throw Error("Stored game markets unavailable.");
    const captures = (result.data ?? []).flatMap(row => { const valid = storedGameMarketCapture(row, now); return valid?.report.sport === sport ? [valid] : []; });
    return { captures, warnings: captures.length === (result.data?.length ?? 0) ? [] : [`${sport}: some game-market captures failed source verification and were withheld.`] };
  } catch { return { captures: [], warnings: [`${sport}: independent recorded game-market prices could not be loaded. Model research remains available.`] }; }
}
