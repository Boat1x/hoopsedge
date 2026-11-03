import { materialVerified } from "./material";
import { freshQuote, pickAtOffer } from "./market";
import { american } from "./format";
import { conflicts, sameLeg, type Leg } from "./legs";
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
  book_key?: string | null;
  quoted_at?: string | null;
  source_run?: string | null;
  /** Explicit unpriced research selection; never silently attach an offer. */
  researchOnly?: boolean;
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
    book_key: p.book_key ?? p.extra?.offers?.find((o) => o.book === p.book && o.price === p.price)?.book_key ?? null,
    quoted_at: p.quoted_at ?? null,
    source_run: p.source_run ?? null,
  };
}

/** The slate's priced row for exactly this leg (same side, line, stat, player), if any. */
export function matchPick(picks: Pick[] | undefined, l: Leg): Pick | undefined {
  const p = picks?.find((p) => sameLeg(p as unknown as Leg, l));
  const book = (l as SlipLeg).book;
  if (!p || !book) return p;
  const bookKey = (l as SlipLeg).book_key;
  const offer = p.extra?.offers?.find((o) => bookKey ? o.book_key === bookKey : o.book === book);
  if (p.extra?.offers.length) return offer ? pickAtOffer(p, offer) : undefined;
  return book === p.book ? p : undefined;
}

/** Refresh all provenance, including equal-price quotes from a newer run. */
export function refreshLegQuote(leg: SlipLeg, p: Pick | undefined): SlipLeg {
  if (!p) return { ...leg, book: null, book_key: null, pickId: null, quoted_at: null, source_run: null,
    moved: { from: leg.priceText, to: null, book: leg.book } };
  const next = legFromPick(p, leg.teams);
  const moved = leg.book !== next.book || leg.priceText.trim() !== next.priceText;
  return { ...next, moved: moved ? { from: leg.priceText, to: next.priceText, book: leg.book } : leg.moved };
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
  pAnyPush: number;
  /**
   * Expected payout per unit of the ticket's decimal price: P(every leg wins)
   * plus what void/pushed legs pay back. EV at a decimal price d is d x pPay - 1,
   * and the fair decimal price is 1 / pPay.
   */
  pPay: number;
  /** the model alone, no market */
  pModel: number;
  /** No product of single-leg prices establishes a complete-ticket quote. */
  bookParlay: number | null;
  sameGameGroups: number;
  fairDecimal: number | null;
  settlementKnown: boolean;
  dependenceBounds: [number, number];
  /** Per-leg executable comparison eligibility, independent of model exploration. */
  quoteEligible: boolean[];
  quoteWarnings: string[];
}

/**
 * Price a slip with legs from any number of games. Legs in the same game come
 * off that game's simulated games together, so their correlation is kept;
 * different games use an explicitly limited conditional-independence estimate.
 */
export function priceSlip(
  legs: SlipLeg[],
  packs: Map<string, SimPack>,
  picks: Map<string, Pick[]>,
  weights: Record<string, number> | null | undefined,
  options: { modelOnly?: boolean; now?: number } | number = {},
): SlipPrice {
  const now = typeof options === "number" ? options : options.now ?? Date.now();
  const modelOnly = typeof options === "object" && options.modelOnly === true;
  if (legs.some((l) => l.market === "spread")) throw new Error("The app does not price spreads.");
  if (!legs.length) throw new Error("An empty ticket cannot be priced.");
  if (legs.some((l, i) => legs.slice(0, i).some((p) => conflicts(p, l)))) throw new Error("Conflicting or duplicate legs cannot be priced together.");
  const runs = new Set(legs.map((l) => packs.get(l.game_id)?.run ?? null));
  if (runs.size > 1) throw new Error("The simulations come from different model runs.");
  const byGame = new Map<string, number[]>();
  legs.forEach((l, i) => byGame.set(l.game_id, [...(byGame.get(l.game_id) ?? []), i]));
  const games: GamePrice[] = [];
  const legFair = new Array<number>(legs.length).fill(NaN);
  const legModel = new Array<number>(legs.length).fill(NaN);
  const legPush = new Array<number>(legs.length).fill(0);
  const quoteEligible = new Array<boolean>(legs.length).fill(false);
  const quoteWarnings: string[] = [];
  let pHit = 1;
  let pNoLoss = 1;
  let pModel = 1;
  let pPay = 1;
  let pNoPush = 1;
  for (const [gid, idx] of byGame) {
    const pack = packs.get(gid);
    if (!pack) throw new Error("Still loading the simulations for one of the games.");
    const gl = idx.map((i) => legs[i]);
    const hints: MarketHint[] = gl.map((l, k) => {
      const pick = matchPick(picks.get(gid), l);
      const run = pick?.prediction_run_id ?? pick?.source_run;
      if (run && run !== pack.run) throw new Error("Prices and simulations come from different model runs. Refresh the ticket.");
      if (pick?.estimate_status === "invalidated") throw new Error("Material model inputs changed or could not be verified. Recompute this game's predictions before analysis.");
      const own = parseOdds(l.priceText);
      const eligible = !!l.book && !!pick && own === pick.price && freshQuote(pick.quoted_at, now) && materialVerified(pick.extra?.material, now);
      quoteEligible[idx[k]] = eligible;
      if (!eligible) quoteWarnings.push(`${l.player ?? l.game_id}: ${!pick ? "no exact market quote" : !freshQuote(pick.quoted_at, now) ? "quote stale or timestamp unavailable" : "price unverified or moved"}. Model analysis only; no executable EV.`);
      // Old/missing/typed prices never influence a probability or executable EV.
      return { slateFair: eligible && !modelOnly ? pick.p_fair : null, price: eligible && !modelOnly ? own : null };
    });
    const decs = gl.map((l) => {
      const a = !modelOnly && quoteEligible[legs.indexOf(l)] ? parseOdds(l.priceText) : null;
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
    pNoPush *= 1 - v.pAnyPushModel;
  }
  const sameGameGroups = games.filter((g) => g.idx.length > 1).length;
  const pPush = Math.max(0, pNoLoss - pHit);
  // A book can reprice/void an SGP or a boosted ticket differently when a leg
  // pushes. Without subset ticket quotes/rules, no executable payout is known.
  const settlementKnown = legs.length === 1 || games.every((g) => g.v.legs.every((l) => l.pPush === 0));
  const fairDecimal = legs.length === 1
    ? (pHit > 0 ? (1 - legPush[0]) / pHit : null)
    : settlementKnown && pHit > 0 ? 1 / pHit : null;
  if (!settlementKnown) pPay = NaN;
  const ps = games.map((g) => g.v.pHit);
  const dependenceBounds: [number, number] = [Math.max(0, ps.reduce((a, b) => a + b, 0) - ps.length + 1), Math.min(...ps)];
  return {
    games,
    legFair,
    legModel,
    legPush,
    pHit,
    pPush,
    pAnyPush: 1 - pNoPush,
    pPay,
    pModel,
    bookParlay: null, // Single-leg quotes never establish an executable ticket quote.
    fairDecimal, settlementKnown, dependenceBounds,
    quoteEligible, quoteWarnings,
    sameGameGroups,
  };
}

/** EV only where the payout rule is known. A ticket quote is supplied explicitly. */
export function ticketEV(v: SlipPrice, americanPrice: number, nLegs: number): number | null {
  if (!Number.isFinite(americanPrice) || Math.abs(americanPrice) < 100 || !v.settlementKnown) return null;
  const d = americanToDecimal(americanPrice);
  return nLegs === 1 ? v.pHit*d + v.legPush[0] - 1 : v.pHit*d - 1;
}
