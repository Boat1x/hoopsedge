import type { SimPack } from "./simpack";
import type { Pick } from "./types";

// What the slip has loaded for one run: each game's simulations, the slate's
// priced legs and any load errors. Everything is tied to the run (the slate's
// prices_at) it was fetched for, so a newer run can never be priced with an
// older run's simulations or prices, and a fetch that finishes after a newer
// run has appeared is dropped.

export interface RunData {
  run: string | null;
  packs: Map<string, SimPack>;
  picks: Map<string, Pick[]>;
  errors: Map<string, string>;
}

export function emptyRun(run: string | null): RunData {
  return { run, packs: new Map(), picks: new Map(), errors: new Map() };
}

/** The data for this run: anything loaded under another run counts as not loaded. */
export function forRun(d: RunData, run: string | null): RunData {
  return d.run === run ? d : emptyRun(run);
}

/** A game's simulations and prices arrived. Kept only if they were fetched for the run `d` holds. */
export function withLoaded(d: RunData, fetchedFor: string | null, gameId: string, pack: SimPack, rows: Pick[]): RunData {
  if (d.run !== fetchedFor) return d;
  const errors = new Map(d.errors);
  errors.delete(gameId);
  return { ...d, packs: new Map(d.packs).set(gameId, pack), picks: new Map(d.picks).set(gameId, rows), errors };
}

/** A game failed to load. Recorded only for the run it was fetched for. */
export function withError(d: RunData, fetchedFor: string | null, gameId: string, message: string): RunData {
  if (d.run !== fetchedFor) return d;
  return { ...d, errors: new Map(d.errors).set(gameId, message) };
}

/**
 * Simulations may be used with the slate's prices only if the same run made
 * them. `slateRun` is the slate's prices_at; it is null only in the demo, whose
 * fixtures predate run stamps. A pack with no stamp never matches a stamped slate.
 */
export function packFitsRun(packRun: string | null | undefined, slateRun: string | null | undefined): boolean {
  return !slateRun || packRun === slateRun;
}

/**
 * The server's clock minus the device's, to add to the device clock. Only ever
 * moves the clock forward: `serverNow` was taken when the page was rendered, so
 * it is already behind by however long the page took to load, and a device that
 * runs fast only makes the slip close a game early, never late.
 */
export function clockSkew(serverNow: number, deviceNow: number): number {
  return Math.max(0, serverNow - deviceNow);
}
