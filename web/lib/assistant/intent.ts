import { decimalToAmerican } from "../odds";
import { teamsInText } from "../teams";

export interface PayoutTarget {
  stake: number;
  total_return: number;
  profit: number;
  decimal: number;
  american: number;
  interpretation: "total_return" | "profit";
}
export function payoutTarget(stake: number, amount: number, interpretation: PayoutTarget["interpretation"]): PayoutTarget {
  if (interpretation !== "profit" && interpretation !== "total_return") throw new Error("Specify total return or profit.");
  const total = interpretation === "profit" ? stake + amount : amount;
  if (![stake, amount, total].every(Number.isFinite) || stake <= 0 || amount <= 0 || total <= stake) {
    throw new Error("The stake must be positive and the total return must exceed it.");
  }
  const decimal = total / stake;
  const american = decimalToAmerican(decimal);
  if (![decimal, american].every(Number.isFinite)) throw new Error("The payout target is outside the supported numeric range.");
  return { stake, total_return: total, profit: total - stake, decimal, american, interpretation };
}
export interface ParlayIntent {
  requested: boolean;
  legs?: number;
  team?: string;
  opponent?: string;
  odds_min?: number;
  odds_max?: number;
  scope: "team_players" | "game";
  target?: PayoutTarget;
  error?: string;
}
/** Money is parsed before any model call. A user's target is never a quote. */
export function parseParlayIntent(text: string): ParlayIntent {
  const requested = /\bparlay\b|\bplayer props\b/i.test(text) && (/\b(make|build|give|find|want)\b|\d+[ -]*(?:legs?\b|[a-z ]*player props\b)/i.test(text) || teamsInText(text).length > 0);
  const excludesOpponents = /\b(?:no|without|exclude)\s+(?:any\s+)?(?:oppos(?:ing|ition)|opponents?|both teams)\b/i.test(text);
  const out: ParlayIntent = { requested, scope: !excludesOpponents && /\bgame\b|\bboth teams\b|\bwith opposing\b/i.test(text) ? "game" : "team_players" };
  if (!requested) return out;
  const teams = teamsInText(text);
  if (teams.length === 1) out.team = teams[0];
  if (teams.length > 1) {
    if (out.scope === "game" && teams.length === 2) { out.team = teams[0]; out.opponent = teams[1]; }
    else out.error = "Please choose one team's players, or name the game and explicitly request both teams.";
  }
  const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6 };
  const leg = text.match(/\b(\d+|two|three|four|five|six)[ -]*(?:legs?\b|(?:[a-z ]+ )?player props\b)/i);
  if (leg) out.legs = words[leg[1].toLowerCase()] ?? Number(leg[1]);
  if (out.legs != null && (!Number.isInteger(out.legs) || out.legs < 2 || out.legs > 6)) out.error = "Choose between two and six legs.";
  const range = text.match(/([+-]\d{3,})\s*(?:to|through|[-–])\s*([+-]\d{3,})/i);
  if (range) { out.odds_min = Number(range[1]); out.odds_max = Number(range[2]); }
  else {
    const upper = text.match(/(?:under|up to|below|at most)\s*([+-]\d{3,})/i);
    const lower = text.match(/(?:over|above|at least)\s*([+-]\d{3,})/i);
    if (upper) out.odds_max = Number(upper[1]);
    if (lower) out.odds_min = Number(lower[1]);
  }
  const dollars = [...text.matchAll(/\$\s*(\d[\d,]*(?:\.\d{1,2})?)/g)];
  if (dollars.length === 2) {
    const between = text.slice((dollars[0].index ?? 0) + dollars[0][0].length, dollars[1].index);
    const tail = text.slice((dollars[1].index ?? 0) + dollars[1][0].length);
    const profit = /\bwin\b|\bprofit\b/i.test(between) || /^\s*(?:in\s+)?profit\b/i.test(tail);
    try { out.target = payoutTarget(Number(dollars[0][1].replaceAll(",", "")), Number(dollars[1][1].replaceAll(",", "")), profit ? "profit" : "total_return"); }
    catch (e) { out.error = (e as Error).message; }
  } else if (dollars.length) out.error = "Specify the stake and either the total return or profit you want.";
  return out;
}
