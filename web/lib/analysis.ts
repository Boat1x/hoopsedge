import type { Slate } from "./types";

/** Explicit capability, never inferred from an empty list or positive estimated EV. */
export function recommendationsEnabled(slate: Slate | null): boolean {
  return slate?.meta?.recommendation_status === "validated_enabled";
}

export function predictionRun(slate: Slate | null): string | null {
  return slate?.meta?.prediction_run_id ?? slate?.meta?.prices_at ?? null;
}

export function quoteSnapshot(slate: Slate | null): string | null {
  return slate?.meta?.quote_snapshot_id ?? slate?.meta?.prices_at ?? null;
}

export const ANALYSIS_STATUS = "Model estimates available · validated recommendations not enabled";
