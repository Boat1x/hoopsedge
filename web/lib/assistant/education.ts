import { americanToDecimal, expectedValue } from "../odds";
import type { ResearchResult } from "./artifacts";

const answer = (reply: string): ResearchResult => ({
  reply, artifacts: [], proposals: [], tools: ["educational_calculation"], unverified: [],
});

/** No slate, model, price source or provider is read. Never produces slip actions. */
export function standaloneResearch(question: string): ResearchResult | null {
  const text = question.trim();
  if (/\bspreads?\b/i.test(text)) return null;
  if (/\b(hypothetical|example)\b/i.test(text) && /\b(probability|chance)\b/i.test(text) && /\b(odds|price)\b/i.test(text)) {
    const probabilities = [...text.matchAll(/([+-]?\d+(?:\.\d+)?)\s*%/g)];
    const prices = [...text.matchAll(/\b(?:odds|price)(?:\s+(?:of|at)|\s*[:=])?\s*([+-]\d+(?:\.\d+)?)/gi)];
    if (probabilities.length !== 1 || prices.length !== 1)
      return answer("For a hypothetical example, supply one win probability as a percentage and one American price, such as ‘probability 60%, odds +110’. These are your assumptions, not model estimates or sportsbook offers.");
    const p = Number(probabilities[0][1]) / 100, price = Number(prices[0][1]);
    const decimal = americanToDecimal(price);
    if (!(p >= 0 && p <= 1) || !Number.isInteger(price) || !Number.isFinite(decimal) || Math.abs(price) > 99999)
      return answer("Use a probability from 0% to 100% and American odds from +100 upward or -100 downward (maximum magnitude 99999). No calculation was made from invalid inputs.");
    if (!/\bbinary\b|\bno (?:pushes or voids|pushes\/voids)\b/i.test(text) || /\b(reprice|repricing|refund|push probability|void probability|not binary|non[- ]binary|with pushes|with voids)\b/i.test(text))
      return answer("Hypothetical EV needs a settlement assumption. For this simple example, explicitly specify a binary win/loss outcome with no pushes or voids. I cannot infer reduced-leg payouts or the sportsbook’s settlement rules.");
    const ev = expectedValue(p, decimal);
    return answer(`Hypothetical arithmetic only — using your assumed ${(p * 100).toFixed(2)}% win probability and ${price > 0 ? "+" : ""}${price} American odds.\n\nDecimal odds: ${decimal.toFixed(4)}. Binary break-even probability: ${(100 / decimal).toFixed(2)}%. Expected net return per unit: ${ev.toFixed(4)} (${(ev * 100).toFixed(2)}%). Formula: probability × decimal odds − 1.\n\nAssumption: binary win/loss, no pushes or voids. This is not a model forecast, verified price, executable ticket EV, stake suggestion or evidence of profitability. No slate, quote or simulation was used.`);
  }
  if (!/^(?:please\s+)?(?:explain|define|what (?:is|are)|how (?:does|do))\b/i.test(text)) return null;
  const explanations: [RegExp, string][] = [
    [/\b(no[- ]vig|vig|margin removal)\b/i, "Vig is the bookmaker’s margin embedded in its prices. A no-vig comparison needs compatible opposing prices for the same bookmaker, market and exact line. One quoted side gives an implied probability, not a supported no-vig probability. Ask excludes unsupported one-sided quotes from matched market-baseline evaluation."],
    [/\b(implied probability|fair odds|break[- ]?even)\b/i, "Market-implied probability is the reciprocal of decimal odds; it includes any bookmaker margin. Model fair odds translate a model probability into a binary break-even price. They are not a sportsbook offer. Pushes, voids and full-ticket settlement rules can change the break-even calculation."],
    [/\b(expected value|ev)\b/i, "Expected value is the probability-weighted net result under specified prices and settlement rules. It is an estimate, not a promised outcome. Without a compatible prediction and an exact fresh quote, current-price EV is withheld. A parlay also needs its full-ticket price and supported settlement rules; multiplying leg prices does not establish that price."],
    [/\b(correlation|joint probability|dependence)\b/i, "Related outcomes can move together, so multiplying their individual probabilities can misstate a ticket’s chance. Ask evaluates same-game legs on the same simulation draws. Across-game independence is an explicit modeling assumption. A joint probability alone does not establish a sportsbook payout or profitability."],
    [/\b(push|pushes|void|voids)\b/i, "A push or void is distinct from a loss. Treatment depends on the market and bookmaker’s rules. A parlay may be refunded or repriced after a leg is voided; without supported rules and reduced-leg payouts, Ask withholds executable ticket EV. Missing results remain unresolved, not losses."],
    [/\b(model|market|blended)\b/i, "Raw model probabilities come from the recorded simulations. Market probabilities come from prices, with margin removal only where supported. Blended estimates combine the two. A refreshed price must not silently rewrite the raw model forecast. Recorded projections can remain visible after verification expires, while current-price actions are withheld."],
  ];
  const match = explanations.find(([pattern]) => pattern.test(text));
  return match ? answer(`${match[1]}\n\nEducational explanation; no current forecast or wager recommendation.`) : null;
}
