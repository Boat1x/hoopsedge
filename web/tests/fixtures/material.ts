import type { MaterialCheck } from "@/lib/material";
/** Synthetic verification; no provider or account data. */
export const verifiedMaterial = (now = Date.now()): MaterialCheck => ({
  status: "verified_unchanged", checked_at: new Date(now).toISOString(),
  valid_until: new Date(now + 300_000).toISOString(), material_input_version: "synthetic-fixture-inputs",
});
