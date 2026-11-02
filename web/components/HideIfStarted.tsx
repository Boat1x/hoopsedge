"use client";

import { useMaybeSlip } from "@/components/SlipProvider";

/**
 * Renders its children only while the game hasn't tipped, by the slip's clock
 * (the server's time, ticking). Pages filter started games when they render;
 * this takes a pick off a page that was left open across tip-off.
 */
export function HideIfStarted({ gameId, children }: { gameId: string; children: React.ReactNode }) {
  const slip = useMaybeSlip();
  if (slip && slip.started(gameId)) return null;
  return <>{children}</>;
}
