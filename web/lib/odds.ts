// Odds arithmetic, mirroring hoopsedge.pricing (Python) so the app and the
// pipeline agree to the cent.

export function americanToDecimal(a: number): number {
  if (a >= 100) return 1 + a / 100;
  if (a <= -100) return 1 + 100 / -a;
  return NaN;
}

export function decimalToAmerican(d: number): number {
  if (!(d > 1)) return NaN;
  return d >= 2 ? (d - 1) * 100 : -100 / (d - 1);
}

/** Break-even American price for a bet that wins with p_win and pushes with p_push. */
export function fairAmerican(pWin: number, pPush = 0): number {
  if (!(pWin > 0)) return NaN;
  return decimalToAmerican(1 + (1 - pWin - pPush) / pWin);
}

/** EV per unit staked; a push returns the stake. */
export function expectedValue(pWin: number, decimal: number, pPush = 0): number {
  return pWin * (decimal - 1) - (1 - pWin - pPush);
}

/** Full-Kelly fraction for a bet that can win, lose or push (clipped to [0, 1]). */
export function kellyFraction(pWin: number, decimal: number, pPush = 0): number {
  const b = decimal - 1;
  const pLoss = 1 - pWin - pPush;
  const f = (pWin * b - pLoss) / (b * (pWin + pLoss));
  return Number.isFinite(f) ? Math.min(1, Math.max(0, f)) : 0;
}

export const STAKE_CAPS = { straight: 0.02, parlay: 0.005 } as const;

/** Fraction of bankroll to stake: fractional Kelly, capped like the pipeline's StakePolicy. */
export function stakeFraction(pWin: number, decimal: number, pPush: number, kellyMult: number, parlay: boolean): number {
  if (expectedValue(pWin, decimal, pPush) <= 0) return 0;
  const f = kellyFraction(pWin, decimal, pPush) * kellyMult;
  return Math.min(f, parlay ? STAKE_CAPS.parlay : STAKE_CAPS.straight);
}

const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Logit-space blend of model and market, weight learned in the backtest. */
export function blend(pModel: number, pMarket: number | null | undefined, wModel: number): number {
  if (pMarket == null || !Number.isFinite(pMarket)) return pModel;
  const pm = Math.min(1 - 1e-6, Math.max(1e-6, pModel));
  const pk = Math.min(1 - 1e-6, Math.max(1e-6, pMarket));
  return sigmoid(wModel * logit(pm) + (1 - wModel) * logit(pk));
}

/** Typical two-way overround for a single quoted side when the other side is unknown. */
export const SINGLE_SIDE_OVERROUND = 1.045;

/** Rough no-vig probability from one side's price (the other side unseen). */
export function devigSingle(american: number): number {
  return Math.min(0.99, 1 / americanToDecimal(american) / SINGLE_SIDE_OVERROUND);
}

/** Parse what people type for odds: "+150", "-110", "150", "1.91" (decimal). */
export function parseOdds(input: string): number | null {
  const s = input.trim().replace(/\s/g, "");
  if (!s) return null;
  if (/^[+-]?\d{3,5}$/.test(s)) {
    const a = Number(s);
    return a >= 100 || a <= -100 ? a : null;
  }
  if (/^\d+\.\d+$/.test(s)) {
    // decimal odds need a decimal point ("2.50"): a bare "50" is a typo, not 49-to-1
    const d = Number(s);
    if (d > 1 && d < 1001) return Math.round(decimalToAmerican(d));
  }
  return null;
}
