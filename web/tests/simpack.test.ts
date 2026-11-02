import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { Leg } from "@/lib/legs";
import { decodePack, legOutcomes, priceParlay } from "@/lib/simpack";

const FIX = join(__dirname, "..", "fixtures");
const expected: {
  game_id: string;
  legs: Omit<Leg, "game_id">[];
  marginals: number[];
  p_all_win: number;
  p_any_loss: number;
}[] = JSON.parse(readFileSync(join(FIX, "sgp_expected.json"), "utf8"));

async function pack(gameId: string) {
  return decodePack(readFileSync(join(FIX, "sims", `${gameId}.bin.gz`)));
}

describe("sim pack reader", () => {
  it("reads every fixture pack completely", async () => {
    for (const f of readdirSync(join(FIX, "sims"))) {
      const p = await decodePack(readFileSync(join(FIX, "sims", f)));
      expect(p.n).toBe(4000);
      expect(p.players.length).toBeGreaterThan(12);
      expect(p.homePts.length).toBe(p.n);
      // team points are the sum of the packed players' points only approximately
      // (deep bench is left out), but they must be plausible NBA scores
      const mean = p.homePts.reduce((a, b) => a + b, 0) / p.n;
      expect(mean).toBeGreaterThan(90);
      expect(mean).toBeLessThan(140);
    }
  });

  it("prices same-game parlays exactly as the Python pipeline does", async () => {
    for (const e of expected) {
      if (e.legs.some((l) => l.market === "spread")) {
        const p = await pack(e.game_id);
        expect(() => priceParlay(p, e.legs.map((l) => ({ ...l, game_id: e.game_id })), [], {})).toThrow(/spreads/);
        continue;
      }
      const p = await pack(e.game_id);
      const legs = e.legs.map((l) => ({ ...l, game_id: e.game_id }) as Leg);
      const marg = legs.map((l) => {
        const o = legOutcomes(p, l);
        return o.reduce((a, v) => a + (v === 1 ? 1 : 0), 0) / p.n;
      });
      marg.forEach((m, i) => expect(m).toBeCloseTo(e.marginals[i], 10));
      const price = priceParlay(p, legs, [], {});
      expect(price.pJointModel).toBeCloseTo(e.p_all_win, 10);
      expect(1 - price.pJointModel - price.pPushModel).toBeCloseTo(e.p_any_loss, 10);
      expect(price.pHit).toBeCloseTo(e.p_all_win, 10); // no market info: pure model
    }
  });

  it("uses coherent joint draws even when legs carry different marginal market prices", async () => {
    const e = expected[0];
    const p = await pack(e.game_id);
    const legs = e.legs.map((l) => ({ ...l, game_id: e.game_id }) as Leg);
    const base = priceParlay(p, legs, [], {});
    const withMarket = priceParlay(p, legs, [{ slateFair: 0.5 }, { slateFair: 0.5 }], {});
    expect(withMarket.lift).toBeCloseTo(base.lift, 12);
    expect(withMarket.pHit).toBeCloseTo(base.pJointModel, 12);
  });

  it("voids a player's props in draws where he sits", async () => {
    const e = expected.find((x) => x.legs.some((l) => l.market === "player"))!;
    const p = await pack(e.game_id);
    const leg = { ...e.legs.find((l) => l.market === "player")!, game_id: e.game_id } as Leg;
    const j = p.players.findIndex((x) => x.id === leg.athlete_id);
    const o = legOutcomes(p, { ...leg, line: -0.5, selection: "over" });
    for (let i = 0; i < p.n; i++) {
      const played = ((p.played[j][i >> 3] >> (7 - (i & 7))) & 1) === 1;
      expect(o[i]).toBe(played ? 1 : 0);
    }
  });
});
