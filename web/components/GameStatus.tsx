"use client";
import { gameStatus } from "@/lib/analysis";
import { useMaybeSlip } from "./SlipProvider";
export function GameStatus({ start, now }: { start: string | null; now: number }) {
  const slip = useMaybeSlip();
  return <span>{gameStatus(start, slip?.now ?? now)}</span>;
}
