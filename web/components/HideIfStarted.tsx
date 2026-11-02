"use client";

import { useMaybeSlip } from "@/components/SlipProvider";

/**
 * Renders its children only while pricing is open for every game given, by the
 * slip's clock (the server's time, ticking; pricing closes two minutes before
 * tip). Pages filter closed games when they render; this takes a pick or a
 * parlay off a page that was left open across tip-off.
 */
export function HideIfStarted({ gameId, gameIds, children }: { gameId?: string; gameIds?: string[]; children: React.ReactNode }) {
  const slip = useMaybeSlip();
  const ids = gameIds ?? (gameId ? [gameId] : []);
  if (slip && ids.some((g) => slip.started(g))) return null;
  return <>{children}</>;
}
