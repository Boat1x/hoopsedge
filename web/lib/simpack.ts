// Reader and pricer for sim packs (format: src/hoopsedge/live/simpack.py, v2).
//
// A pack holds the simulator's joint draws for one game: both teams' points,
// overtime, and every rotation player's box line in the same simulated game.
// Pricing a same-game parlay is counting the draws where every leg wins.

import { modelWeight, type Leg } from "./legs";
import { blend, devigSingle } from "./odds";

export interface PackPlayer {
  id: string;
  name: string;
  team: 0 | 1; // 0 home, 1 away
}

export interface SimPack {
  gameId: string;
  /** the run that made it (the slate's prices_at); null in packs from before runs were stamped */
  run: string | null;
  n: number;
  home: string;
  away: string;
  players: PackPlayer[];
  homePts: Int16Array;
  awayPts: Int16Array;
  ot: Uint8Array;
  played: Uint8Array[]; // per player, packed bits (numpy packbits order)
  stats: Record<string, Uint8Array>; // per stat, player-major P x n
}

export async function gunzip(data: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function parsePack(raw: Uint8Array): SimPack {
  if (raw.length < 4) throw new Error("Truncated simulation pack");
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const m = dv.getUint32(0, true);
  if (m > raw.length - 4) throw new Error("Truncated simulation manifest");
  const manifest = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + m)));
  if (manifest.v !== 2) throw new Error(`Unsupported sim pack version ${manifest.v}`);
  const n: number = manifest.n;
  const P: number = manifest.players.length;
  if (!Number.isInteger(n) || n <= 0 || n > 1_000_000 || !Array.isArray(manifest.players)
    || !Array.isArray(manifest.stats) || !manifest.home || !manifest.away
    || manifest.players.some((p: PackPlayer) => typeof p.id !== "string" || !p.id || ![0, 1].includes(p.team))
    || new Set(manifest.players.map((p: PackPlayer) => p.id)).size !== P
    || new Set(manifest.stats).size !== manifest.stats.length) throw new Error("Invalid simulation manifest");
  const expected = 4 + m + 5 * n + P * Math.ceil(n / 8) + manifest.stats.length * P * n;
  if (raw.length !== expected) throw new Error("Simulation pack length does not match its manifest");
  let off = 4 + m;
  const homePts = new Int16Array(n);
  const awayPts = new Int16Array(n);
  for (let i = 0; i < n; i++) homePts[i] = dv.getInt16(off + 2 * i, true);
  off += 2 * n;
  for (let i = 0; i < n; i++) awayPts[i] = dv.getInt16(off + 2 * i, true);
  off += 2 * n;
  const ot = raw.slice(off, off + n);
  off += n;
  const nb = Math.ceil(n / 8);
  const played: Uint8Array[] = [];
  for (let p = 0; p < P; p++) {
    played.push(raw.slice(off, off + nb));
    off += nb;
  }
  const stats: Record<string, Uint8Array> = {};
  for (const s of manifest.stats as string[]) {
    stats[s] = raw.slice(off, off + P * n);
    off += P * n;
  }
  if (off !== raw.length) throw new Error(`Sim pack has ${raw.length - off} unexpected trailing bytes`);
  return {
    gameId: String(manifest.game_id),
    run: typeof manifest.run === "string" ? manifest.run : null,
    n,
    home: manifest.home,
    away: manifest.away,
    players: manifest.players,
    homePts,
    awayPts,
    ot,
    played,
    stats,
  };
}

export async function decodePack(gz: ArrayBuffer | Uint8Array): Promise<SimPack> {
  return parsePack(await gunzip(gz));
}

const COMBOS: Record<string, string[]> = {
  pra: ["pts", "reb", "ast"],
  pr: ["pts", "reb"],
  pa: ["pts", "ast"],
  ra: ["reb", "ast"],
  sb: ["stl", "blk"],
};

/** One player's draws for a stat or combo (Float64Array of length n). */
export function playerStat(pack: SimPack, playerIndex: number, stat: string): Float64Array {
  const parts = COMBOS[stat] ?? [stat];
  const out = new Float64Array(pack.n);
  for (const s of parts) {
    const arr = pack.stats[s];
    if (!arr) throw new Error(`Stat ${s} is not in this sim pack`);
    const base = playerIndex * pack.n;
    for (let i = 0; i < pack.n; i++) out[i] += arr[base + i];
  }
  return out;
}

function didPlay(pack: SimPack, playerIndex: number, i: number): boolean {
  return ((pack.played[playerIndex][i >> 3] >> (7 - (i & 7))) & 1) === 1;
}

/** Per-draw outcome of a leg: 1 win, 0 push, -1 loss. Same rules as the pipeline. */
export function legOutcomes(pack: SimPack, leg: Leg): Int8Array {
  if (pack.gameId !== leg.game_id) throw new Error("Simulation belongs to a different game");
  const selections: Record<string, string[]> = { moneyline: ["home", "away"], total: ["over", "under"],
    team_total: ["home_over", "home_under", "away_over", "away_under"], player: ["over", "under"] };
  if (!selections[leg.market]?.includes(leg.selection)) throw new Error("Unsupported market or selection; spreads are excluded");
  const n = pack.n;
  const out = new Int8Array(n);
  const sign = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);
  if (leg.market !== "moneyline" && (leg.line == null || !Number.isFinite(leg.line))) {
    throw new Error("This leg has no line, so it can't be priced.");
  }
  const L = leg.line ?? 0;
  switch (leg.market) {
    case "spread":
      throw new Error("Point spreads are excluded");
    case "moneyline":
      for (let i = 0; i < n; i++) {
        const m = pack.homePts[i] - pack.awayPts[i];
        out[i] = sign(leg.selection === "home" ? m : -m);
      }
      return out;
    case "total":
      for (let i = 0; i < n; i++) {
        const t = pack.homePts[i] + pack.awayPts[i];
        out[i] = sign(leg.selection === "over" ? t - L : L - t);
      }
      return out;
    case "team_total": {
      const [side, ou] = leg.selection.split("_");
      const pts = side === "home" ? pack.homePts : pack.awayPts;
      for (let i = 0; i < n; i++) out[i] = sign(ou === "over" ? pts[i] - L : L - pts[i]);
      return out;
    }
    case "player": {
      const j = pack.players.findIndex((p) => p.id === leg.athlete_id);
      if (j < 0) throw new Error(`${leg.player ?? "That player"} isn't in this game's simulation`);
      const x = playerStat(pack, j, leg.stat ?? "pts");
      for (let i = 0; i < n; i++) {
        out[i] = didPlay(pack, j, i) ? sign(leg.selection === "over" ? x[i] - L : L - x[i]) : 0;
      }
      return out;
    }
  }
}

export interface LegPrice {
  /** model probability the leg wins, and that it pushes (player sits, line hit exactly) */
  pWin: number;
  pPush: number;
  /** after blending with the market when a market price is known */
  pFair: number;
  marketSource: "slate" | "your price" | null;
}

export interface ParlayPrice {
  legs: LegPrice[];
  /** model: every leg wins in the same simulated game */
  pJointModel: number;
  /** model: no leg loses but at least one pushes (treated as a push) */
  pPushModel: number;
  /** Any leg voids/pushes, even if another loses: for full-refund ticket rules. */
  pAnyPushModel: number;
  /** product of the legs' model win chances, as if the legs were unrelated */
  pIndependent: number;
  /** the same product using each leg's market-blended chance */
  pIndependentFair: number;
  /** joint / independent: above 1 the legs help each other */
  lift: number;
  /** blended marginals with the model's correlation kept (the pipeline's SGP rule) */
  pHit: number;
  pPush: number;
  /**
   * What void or pushed legs pay back, per unit of the ticket's decimal price:
   * the mean over draws where no leg loses and some leg pushes of
   * 1 / (product of the pushed legs' decimal prices). A pushed leg drops out of
   * the parlay and its price comes out of the payout, the way books and the
   * settlement code pay it. Expected payout = ticket decimal x (pHit + pushPay).
   */
  pushPay: number;
}

export interface MarketHint {
  /** p_fair from the slate for this exact leg, already blended with the consensus */
  slateFair?: number | null;
  /** the user's own price for this leg, if they typed one */
  price?: number | null;
}

/** Decimal price assumed for a leg with no known price when a push takes it out of a parlay (-110). */
export const DEFAULT_LEG_DECIMAL = 1 + 100 / 110;

export function priceParlay(
  pack: SimPack,
  legs: Leg[],
  hints: MarketHint[],
  weights: Record<string, number> | null | undefined,
  legDecimals?: (number | null | undefined)[],
): ParlayPrice {
  const n = pack.n;
  const outs = legs.map((l) => legOutcomes(pack, l));
  const dec = legs.map((_, k) => {
    const d = legDecimals?.[k];
    return d != null && Number.isFinite(d) && d > 1 ? d : DEFAULT_LEG_DECIMAL;
  });
  let all = 0;
  let pushOnly = 0;
  let pushPaySum = 0;
  let anyPush = 0;
  for (let i = 0; i < n; i++) {
    if (outs.some((o) => o[i] === 0)) anyPush++;
    let win = true;
    let lost = false;
    let pushedDec = 1;
    for (let k = 0; k < outs.length; k++) {
      const o = outs[k][i];
      if (o === -1) {
        lost = true;
        break;
      }
      if (o !== 1) {
        win = false;
        pushedDec *= dec[k];
      }
    }
    if (lost) continue;
    if (win) all++;
    else {
      pushOnly++;
      pushPaySum += 1 / pushedDec;
    }
  }
  const legPrices: LegPrice[] = outs.map((o, k) => {
    let w = 0;
    let p = 0;
    for (let i = 0; i < n; i++) {
      if (o[i] === 1) w++;
      else if (o[i] === 0) p++;
    }
    const pWin = w / n;
    const pPush = p / n;
    const h = hints[k] ?? {};
    let pFair = pWin;
    let marketSource: LegPrice["marketSource"] = null;
    if (h.slateFair != null && Number.isFinite(h.slateFair)) {
      if (h.slateFair < 0 || h.slateFair > 1) throw new Error("Invalid market probability");
      pFair = h.slateFair;
      marketSource = "slate";
    } else if (h.price != null && Number.isFinite(h.price)) {
      const cond = pWin / Math.max(1e-9, 1 - pPush);
      pFair = blend(cond, devigSingle(h.price), modelWeight(legs[k].market, weights, legs[k].stat)) * (1 - pPush);
      marketSource = "your price";
    }
    return { pWin, pPush, pFair, marketSource };
  });
  const pJointModel = all / n;
  const pIndependent = legPrices.reduce((a, l) => a * l.pWin, 1);
  const pIndependentFair = legPrices.reduce((a, l) => a * l.pFair, 1);
  const lift = pIndependent > 0 ? pJointModel / pIndependent : NaN;
  let pHit = pJointModel;
  if (legPrices.some((l) => l.marketSource) && Number.isFinite(lift)) {
    pHit = Math.min(pIndependentFair * lift, ...legPrices.map((l) => l.pFair));
  }
  pHit = Math.min(pHit, 1 - anyPush / n);
  return {
    legs: legPrices,
    pJointModel,
    pPushModel: pushOnly / n,
    pAnyPushModel: anyPush / n,
    pIndependent,
    pIndependentFair,
    lift,
    pHit,
    pPush: pushOnly / n,
    pushPay: pushPaySum / n,
  };
}

/** Distribution summary for one player's stat, for the line picker. */
export function statQuantiles(pack: SimPack, athleteId: string, stat: string): { mean: number; q: number[] } | null {
  const j = pack.players.findIndex((p) => p.id === athleteId);
  if (j < 0) return null;
  const x = Array.from(playerStat(pack, j, stat)).sort((a, b) => a - b);
  const at = (f: number) => x[Math.min(x.length - 1, Math.floor(f * x.length))];
  return { mean: x.reduce((a, b) => a + b, 0) / x.length, q: [0.1, 0.25, 0.5, 0.75, 0.9].map(at) };
}
