import { describe, expect, it } from "vitest";
import { materialReason, materialVerified, materialRunTiming, changedGames } from "@/lib/material";
import { eligibleOffer } from "@/lib/market";
import { verifiedMaterial } from "./fixtures/material";
import type { Slate } from "@/lib/types";

const now = Date.parse("2026-11-03T22:00:00Z");
describe("material compatibility is independent of quote age", () => {
  it.each([
    [-1, 'before the recorded input check'],
    [0, 'within the recorded input-check window'],
    [299999, 'within the recorded input-check window'],
    [300000, 'at or after the recorded input-check expiry'],
  ])('compares the historical run with the check window at offset %s', (offset, expected) => {
    const check = {...verifiedMaterial(now), status: 'required_unavailable' as const};
    expect(materialRunTiming(check, new Date(now + offset).toISOString())).toContain(expected);
    expect(materialRunTiming(check, new Date(now + offset).toISOString())).toContain('does not verify source coverage');
    expect(materialVerified(check, now)).toBe(false);
  });
  it('does not infer historical timing from a missing, opaque or inverted timestamp', () => {
    expect(materialRunTiming(verifiedMaterial(now), 'prediction-1')).toContain('unavailable');
    expect(materialRunTiming(undefined, new Date(now).toISOString())).toContain('unavailable');
    expect(materialRunTiming({...verifiedMaterial(now), valid_until: new Date(now - 1).toISOString()}, new Date(now).toISOString())).toContain('unavailable');
  });
  it("requires dated verification and a normalized version", () => {
    const c = verifiedMaterial(now);
    expect(materialVerified(c, now)).toBe(true);
    for (const invalid of [undefined, {...c,material_input_version:null}, {...c,checked_at:"bad"},
      {...c,checked_at:new Date(now+1000).toISOString()}, {...c,valid_until:new Date(now+301000).toISOString()}])
      expect(materialVerified(invalid,now)).toBe(false);
  });
  it("expires material checks even when the source quote is still fresh", () => {
    const c=verifiedMaterial(now);
    const offer={book:"Fixture",book_key:"fixture",price:-110,quoted_at:new Date(now).toISOString(),fetched_at:new Date(now).toISOString(),estimated_ev:.05,link:null,material:c};
    expect(eligibleOffer(offer,now)).toBe(true);
    expect(eligibleOffer(offer,now+300000)).toBe(false);
    expect(materialReason(c,now+300000)).toContain("verification expired");
    expect(eligibleOffer({...offer,quoted_at:new Date(now+300000).toISOString()},now+300000)).toBe(false);
  });
  it("scopes known changes and keeps unavailable checks distinct", () => {
    const slate={slate_date:"2026-11-03",run_at:new Date(now).toISOString(),model_version:"fixture",data_through:null,n_sims:1000,min_edge:0,blend_weights:{},injury_notes:[],meta:{material_by_game:{a:{...verifiedMaterial(now),status:"material_changed",reason:"injury changed"},
      b:{...verifiedMaterial(now),status:"required_unavailable",reason:"source failed"}},estimates_invalidated:{a:"injury changed",b:"source failed"}}} as Slate;
    expect(changedGames(slate)).toEqual({a:"injury changed"});
    expect(materialVerified(slate.meta.material_by_game!.b,now)).toBe(false);
    expect(materialReason(slate.meta.material_by_game!.b,now)).toBe("source failed");
  });
});
