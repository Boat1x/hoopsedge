import type { Slate } from "./types";

export interface MaterialCheck {
  status: "verified_unchanged" | "material_changed" | "required_unavailable";
  reason?: string | null;
  checked_at: string | null;
  valid_until: string | null;
  material_input_version: string | null;
  optional_inputs?: Record<string, string>;
}

export function materialVerified(check: MaterialCheck | null | undefined, now: number): boolean {
  if (!check || check.status !== "verified_unchanged" || !check.material_input_version) return false;
  const checked = Date.parse(check.checked_at ?? ""), until = Date.parse(check.valid_until ?? "");
  return Number.isFinite(checked) && Number.isFinite(until) && checked <= now && now < until && until - checked <= 300_000;
}

export function materialReason(check: MaterialCheck | null | undefined, now: number): string {
  if (materialVerified(check, now)) return "Inputs verified unchanged";
  if (check?.status === "material_changed") return check.reason || "Material inputs changed; recomputation required";
  if (check?.status === "verified_unchanged") return "Input verification expired; current-price EV and quote selection unavailable";
  return check?.reason || "Required input verification unavailable; current-price EV and quote selection unavailable";
}

/** Compare recorded timestamps without turning a valid time window into a
 * claim that injuries or other source content were verified. */
export function materialRunTiming(check: MaterialCheck | null | undefined, run: string | null | undefined): string {
  const parse = (value: string | null | undefined) => value && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
  const at = parse(run), checked = parse(check?.checked_at), until = parse(check?.valid_until);
  if (![at, checked, until].every(Number.isFinite) || until <= checked)
    return "Input-check timing relative to the model run is unavailable.";
  const timing = at < checked ? "before the recorded input check" : at >= until ? "at or after the recorded input-check expiry" : "within the recorded input-check window";
  return `The model-run timestamp was ${timing}. Timing alone does not verify source coverage or input validity.`;
}

/** Known material changes block current simulations. Missing/faded verification
 * permits explicitly recorded model exploration, never executable-price analysis. */
export function changedGames(slate: Slate | null | undefined): Record<string, string> {
  const known = Object.entries(slate?.meta?.material_by_game ?? {}).filter(([,c]) => c.status === "material_changed")
    .map(([gid,c]) => [gid,c.reason || "Material inputs changed; recomputation required"]);
  const legacy = Object.entries(slate?.meta?.estimates_invalidated ?? {}).filter(([gid]) => !slate?.meta?.material_by_game?.[gid]);
  return Object.fromEntries([...legacy, ...known]);
}
