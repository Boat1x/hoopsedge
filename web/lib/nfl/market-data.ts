import "server-only";
import { supabaseServer } from "@/lib/supabase/server";
import { DEMO } from "@/lib/env";
import { storedNflMarketCapture } from "./markets";
import type { NflStoredMarketCapture } from "./markets";

export async function getNflMarketCaptures(now = Date.now()): Promise<{ captures: NflStoredMarketCapture[]; warning: string | null }> {
  // UI fixtures never borrow real prices for fictional games.
  if (DEMO) return { captures: [], warning: null };
  try {
    const db = await supabaseServer();
    const result = await db.from("quant_reports").select("id,created_at,report").eq("sport", "nfl").eq("kind", "capture")
      .gte("created_at", new Date(now - 7 * 86_400_000).toISOString()).order("created_at", { ascending: false }).order("id").limit(24)
      .abortSignal(AbortSignal.timeout(6_000));
    if (result.error) return { captures: [], warning: "Saved NFL sportsbook prices could not be loaded. Games and personal picks are still available." };
    const captures = (result.data ?? []).flatMap(row => { const valid = storedNflMarketCapture(row); return valid ? [valid] : []; });
    return { captures, warning: (result.data?.length ?? 0) > 0 && !captures.length ? "Saved NFL prices could not be verified and were withheld." : null };
  } catch { return { captures: [], warning: "Saved NFL sportsbook prices are temporarily unavailable." }; }
}
