import { american } from "./format";
import { sameLeg, type Leg } from "./legs";
import { americanToDecimal, decimalToAmerican, parseOdds } from "./odds";
import { priceParlay, type MarketHint, type ParlayPrice, type SimPack } from "./simpack";
import type { Pick } from "./types";

export interface Teams {
  home: string;
  away: string;
}

export interface SlipLeg extends Leg {
  priceText: string;
  pickId: number | null;
  /** team abbreviations for labels, so the slip can describe legs from any game */
  teams?: Teams;
  /** the book whose price is in priceText; null once the price is typed in by hand */
  book?: string | null;
  /** the slate's price moved since this leg was added (a newer run): what it was, what it is */
  moved?: { from: string; to: string | null; book?: string | null } | null;
}

export function legFromPick(p: Pick, teams?: Teams): SlipLeg {
  return {
    game_id: p.game_id,
    market: p.market as Leg["market"],
    selection: p.selection,
    line: p.line,
    stat: p.stat,
    athlete_id: p.athlete_id,
    player: p.player,
    price: p.price,
    priceText: american(p.price),
    pickId: p.id,
    teams,
    book: p.book,
  };
}

/** The slate's priced row for exactly this leg (same side, line, stat, player), if any. */
export function matchPick(picks: Pick[] | undefined, l: Leg): Pick | undefined {
  return picks?.find((p) => sameLeg(p as unknown as Leg, l));
}

/** What a leg is about, so the other side or another line of the same thing replaces it. */
export function thingKey(l: Leg): string {
  if (l.market === "player") return `${l.game_id}:p:${l.athlete_id}:${l.stat}`;
  if (l.market === "team_total") return `${l.game_id}:tt:${l.selection.split("_")[0]}`;
  return `${l.game_id}:${l.market}`;
}

export interface GamePrice {
  game_id: string;
  /** indices into the slip's legs */
  idx: number[];
  v: ParlayPrice;
}

export interface SlipPrice {
  games: GamePrice[];
  /** per leg, in slip order: the blended chance it wins and the model's alone */
  legFair: number[];
  legModel: number[];
  legPush: number[];
  /** every leg wins: blended marginals, the simulation's correlation within each game */
  pHit: number;
  /** no leg loses but one is void or pushes (the leg drops out and the parlay pays the rest) */
  pPush: number;
  /**
   * Expected payout per unit of the ticket's decimal price: P(every leg wins)
   * plus what void/pushed legs pay back. EV at a decimal price d is d x pPay - 1,
   * and the fair decimal price is 1 / pPay.
   */
  pPay: number;
  /** the model alone, no market */
  pModel: number;
  /** product of the leg prices when every leg is priced at the same book and the legs are
   * from different games: what that book pays for the parlay. Null otherwise. */
  bookParlay: number | null;
  sameGameGroups: number;
}

/**
 * Price a slip with legs from any number of games. Legs in the same game come
 * off that game's simulated games together, so their correlation is kept;
 * different games are independent, so their chances multiply.
 */
export function priceSlip(
  legs: SlipLeg[],
  packs: Map<string, SimPack>,
  picks: Map<string, Pick[]>,
  weights: Record<string, number> | null | undefined,
): SlipPrice {
  const byGame = new Map<string, number[]>();
  legs.forEach((l, i) => byGame.set(l.game_id, [...(byGame.get(l.game_id) ?? []), i]));
  const games: GamePrice[] = [];
  const legFair = new Array<number>(legs.length).fill(NaN);
  const legModel = new Array<number>(legs.length).fill(NaN);
  const legPush = new Array<number>(legs.length).fill(0);
  let pHit = 1;
  let pNoLoss = 1;
  let pModel = 1;
  let pPay = 1;
  for (const [gid, idx] of byGame) {
    const pack = packs.get(gid);
    if (!pack) throw new Error("Still loading the simulations for one of the games.");
    const gl = idx.map((i) => legs[i]);
    const hints: MarketHint[] = gl.map((l) => {
      const pick = matchPick(picks.get(gid), l);
      const own = parseOdds(l.priceText);
      return { slateFair: pick && (own == null || own === pick.price) ? pick.p_fair : null, price: own };
    });
    const decs = gl.map((l) => {
      const a = parseOdds(l.priceText);
      return a == null ? null : americanToDecimal(a);
    });
    const v = priceParlay(pack, gl, hints, weights, decs);
    games.push({ game_id: gid, idx, v });
    idx.forEach((i, k) => {
      legFair[i] = v.legs[k].pFair;
      legModel[i] = v.legs[k].pWin / Math.max(1e-9, 1 - v.legs[k].pPush);
      legPush[i] = v.legs[k].pPush;
    });
    pHit *= v.pHit;
    pNoLoss *= v.pHit + v.pPush;
    pModel *= v.pJointModel;
    pPay *= v.pHit + v.pushPay;
  }
  let dec = 1;
  const books = new Set(legs.map((l) => l.book ?? null));
  // The multiplied price stands only when one book prices every leg and every price is that
  // book's price on the current slate (not a typed or out-of-date one).
  const current = legs.every((l) => {
    const p = matchPick(picks.get(l.game_id), l);
    return !!p && !!l.book && p.book === l.book && parseOdds(l.priceText) === p.price;
  });
  let allPriced = legs.length > 0 && books.size === 1 && !books.has(null) && current;
  for (const l of legs) {
    const a = parseOdds(l.priceText);
    if (a == null) {
      allPriced = false;
      break;
    }
    dec *= americanToDecimal(a);
  }
  const sameGameGroups = games.filter((g) => g.idx.length > 1).length;
  return {
    games,
    legFair,
    legModel,
    legPush,
    pHit,
    pPush: Math.max(0, pNoLoss - pHit),
    pPay,
    pModel,
    bookParlay: allPriced && legs.length > 1 && sameGameGroups === 0 ? Math.round(decimalToAmerican(dec)) : null,
    sameGameGroups,
  };
}
