import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { Leg } from "@/lib/legs";
import { decodePack, legOutcomes, priceParlay, type SimPack } from "@/lib/simpack";
import { priceSlip, type SlipLeg } from "@/lib/slip";
import type { Pick } from "@/lib/types";

const FIX = join(__dirname, "..", "fixtures");
const ids = readdirSync(join(FIX, "sims")).map((f) => f.replace(".bin.gz", ""));

async function packs(): Promise<Map<string, SimPack>> {
  const m = new Map<string, SimPack>();
  for (const id of ids) m.set(id, await decodePack(readFileSync(join(FIX, "sims", `${id}.bin.gz`))));
  return m;
}

function ml(gameId: string, book: string | null, price = 150): SlipLeg {
  return {
    game_id: gameId,
    market: "moneyline",
    selection: "home",
    line: null,
    stat: null,
    athlete_id: null,
    player: null,
    price,
    priceText: price > 0 ? `+${price}` : `${price}`,
    pickId: null,
    book,
  };
}

describe("slip pricing", () => {
  it("pays a pushed leg's parlay at the other legs' price", async () => {
    const p = (await packs()).get(ids[0])!;
    // the most common simulated total, so this line pushes often
    const counts = new Map<number, number>();
    for (let i = 0; i < p.n; i++) {
      const t = p.homePts[i] + p.awayPts[i];
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    const mode = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const legs: Leg[] = [
      { game_id: ids[0], market: "total", selection: "over", line: mode },
      { game_id: ids[0], market: "moneyline", selection: "home", line: null },
    ];
    const dec = [1.9, 2.5];
    const v = priceParlay(p, legs, [], {}, dec);
    expect(v.pPush).toBeGreaterThan(0.01);
    // brute force: a win pays its price, a push pays 1 (drops out), a loss pays 0
    const outs = legs.map((l) => legOutcomes(p, l));
    let pay = 0;
    for (let i = 0; i < p.n; i++) {
      let r = 1;
      for (let k = 0; k < legs.length; k++) {
        const o = outs[k][i];
        r *= o === 1 ? 1 : o === 0 ? 1 / dec[k] : 0;
      }
      pay += r;
    }
    expect(v.pHit + v.pushPay).toBeCloseTo(pay / p.n, 12);
    // and the push is worth less than a refund of the whole ticket price
    expect(v.pushPay).toBeLessThan(v.pPush);
  });

  it("never turns single-leg prices into a verified ticket quote", async () => {
    const pk = await packs();
    // the slate: DraftKings prices both home moneylines at +150
    const slate = (book: string, price: number) =>
      new Map(ids.slice(0, 2).map((g, i) => [g, [{ id: i + 1, game_id: g, market: "moneyline", selection: "home", line: null,
        stat: null, athlete_id: null, player: null, book, price, p_fair: 0.4 } as unknown as Pick]]));
    const dk = slate("DraftKings", 150);
    const same = priceSlip([ml(ids[0], "DraftKings"), ml(ids[1], "DraftKings")], pk, dk, {});
    expect(same.bookParlay).toBeNull(); // one venue still does not supply a ticket quote
    expect(priceSlip([ml(ids[0], "DraftKings"), ml(ids[1], "FanDuel")], pk, dk, {}).bookParlay).toBeNull();
    expect(priceSlip([ml(ids[0], "DraftKings"), ml(ids[1], null)], pk, dk, {}).bookParlay).toBeNull();
    // a price from an earlier run (the slate now says +130) is never multiplied
    expect(priceSlip([ml(ids[0], "DraftKings"), ml(ids[1], "DraftKings")], pk, slate("DraftKings", 130), {}).bookParlay).toBeNull();
    // and nothing is multiplied before the slate's prices have loaded
    expect(priceSlip([ml(ids[0], "DraftKings"), ml(ids[1], "DraftKings")], pk, new Map(), {}).bookParlay).toBeNull();
  });

  it("won't price a prop or total without its line", async () => {
    const pk = await packs();
    const noLine = { ...ml(ids[0], "DraftKings"), market: "total" as const, selection: "over", line: null };
    expect(() => priceSlip([noLine], pk, new Map(), {})).toThrow(/no line/);
  });

  it("multiplies independent games and their payouts", async () => {
    const pk = await packs();
    const a = priceSlip([ml(ids[0], "DraftKings")], pk, new Map(), {});
    const b = priceSlip([ml(ids[1], "DraftKings")], pk, new Map(), {});
    const both = priceSlip([ml(ids[0], "DraftKings"), ml(ids[1], "DraftKings")], pk, new Map(), {});
    expect(both.pHit).toBeCloseTo(a.pHit * b.pHit, 12);
    expect(both.pPay).toBeCloseTo(a.pPay * b.pPay, 12);
  });

  it("won't price a ticket with a game it has no simulations for", async () => {
    const pk = await packs();
    expect(() => priceSlip([ml(ids[0], "DraftKings"), ml("999", "DraftKings")], pk, new Map(), {})).toThrow();
  });
});
