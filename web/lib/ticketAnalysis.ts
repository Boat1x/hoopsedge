import { americanToDecimal } from "./odds";
import type { SlipPrice } from "./slip";

export type TicketMode = "explore" | "hypothetical" | "verified";
export const TICKET_MODES: { key: TicketMode; label: string }[] = [
  { key: "explore", label: "Explore" },
  { key: "hypothetical", label: "Hypothetical evaluation" },
  { key: "verified", label: "Verified quote" },
];
export type SettlementAssumption = "unknown" | "any_void_refund" | "loss_overrides_void" | "binary" | "reprice";

/** Scenario arithmetic only. A user-supplied price never becomes execution evidence. */
export function evaluateHypothetical(v: Pick<SlipPrice, "pModel" | "pAnyPush" | "pPush">,
  price: number, stake: number, book: string, rule: SettlementAssumption) {
  const decimal = americanToDecimal(price);
  if (!book.trim() || !Number.isFinite(stake) || stake <= 0 || !Number.isFinite(decimal)) {
    throw new Error("Enter a bookmaker, a positive stake, and valid full-ticket odds.");
  }
  const payout = stake * decimal;
  if (!Number.isFinite(payout)) throw new Error("The payout is outside the supported numeric range.");
  const { pModel: win, pAnyPush: anyVoid, pPush: noLossVoid } = v;
  const valid = [win, anyVoid, noLossVoid].every(p => Number.isFinite(p) && p >= 0 && p <= 1)
    && win + anyVoid <= 1 + 1e-9 && noLossVoid <= anyVoid + 1e-9;
  let refund: number | null = null;
  let reason = "EV withheld until the payout for pushes and voids is specified.";
  if (!valid) reason = "EV withheld: a coherent model outcome distribution is unavailable.";
  else if (rule === "any_void_refund") refund = anyVoid;
  else if (rule === "loss_overrides_void") refund = noLossVoid;
  else if (rule === "binary" && anyVoid === 0) refund = 0;
  else if (rule === "binary") reason = "EV withheld: the simulations include pushes or voids, so binary settlement is unsupported.";
  else if (rule === "reprice") reason = "EV withheld: reduced-leg payouts require exact remaining-ticket prices and rules for every payout state.";
  const ev = refund == null ? null : win * decimal + refund - 1;
  const expectedProfit = ev == null ? null : ev * stake;
  if (expectedProfit != null && !Number.isFinite(expectedProfit)) throw new Error("The expected return is outside the supported numeric range.");
  return { payout, profitIfAllWin: payout - stake, evPerDollar: ev, expectedProfit,
    expectedReturn: expectedProfit == null ? null : stake + expectedProfit,
    reason: ev == null ? reason : "Hypothetical model estimate under the selected settlement assumption. Model validation remains unestablished." };
}
