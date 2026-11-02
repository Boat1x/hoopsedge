// The chat may only state betting numbers that came out of the app's own
// tools. This pulls the betting numbers out of a reply (American odds like +138
// or -110, and percentages like 42.3%) and checks each one against the numbers
// in that answer's tool results, the system prompt and the user's message,
// allowing for rounding. Anything left over was made up or worked out by hand.

const MINUS = /[−–]/g; // typographic minus signs count as "-"

/** Every number in the evidence: numeric values, and numbers written inside strings. */
function collect(x: unknown, out: number[]): void {
  if (typeof x === "number") {
    if (Number.isFinite(x)) out.push(x);
  } else if (typeof x === "string") {
    for (const m of x.replace(MINUS, "-").matchAll(/[+-]?\d[\d,]*(?:\.\d+)?/g)) {
      const v = Number(m[0].replace(/,/g, ""));
      if (Number.isFinite(v)) out.push(v);
    }
  } else if (Array.isArray(x)) {
    for (const v of x) collect(v, out);
  } else if (x && typeof x === "object") {
    for (const v of Object.values(x)) collect(v, out);
  }
}

interface Claim {
  text: string;
  kind: "odds" | "pct";
  value: number;
  decimals: number;
}

/** American odds (a sign and at least three digits) and percentages in a reply. */
export function claims(reply: string): Claim[] {
  const text = reply.replace(MINUS, "-");
  const out: Claim[] = [];
  for (const m of text.matchAll(/([+-]?\d+(?:\.(\d+))?)\s?%/g)) {
    out.push({ text: m[0].trim(), kind: "pct", value: Math.abs(Number(m[1])), decimals: m[2]?.length ?? 0 });
  }
  for (const m of text.matchAll(/(?<![\w.$,])([+-](?:\d{1,2},\d{3}|\d{3,5}))(?!\d|%|[.,]\d)/g)) {
    out.push({ text: m[1], kind: "odds", value: Number(m[1].replace(/,/g, "")), decimals: 0 });
  }
  return out;
}

/**
 * The reply's odds and percentages that appear in none of the evidence. A
 * percentage matches a chance or return in the results (0.423 is 42.3% or 42%)
 * or a percentage written in them; odds match an integer price within 1.
 */
export function unsupportedNumbers(reply: string, evidence: unknown[]): string[] {
  const nums: number[] = [];
  collect(evidence, nums);
  const pcts = new Set<number>();
  const odds: number[] = [];
  for (const v of nums) {
    pcts.add(Math.abs(v));
    if (Math.abs(v) <= 1.5) pcts.add(Math.abs(v) * 100);
    if (Math.abs(v) >= 100) odds.push(v);
  }
  const pctList = [...pcts];
  const bad = new Set<string>();
  for (const c of claims(reply)) {
    if (c.kind === "pct") {
      const tol = c.decimals === 0 ? 0.51 : c.decimals === 1 ? 0.051 : 0.0051;
      if (!pctList.some((p) => Math.abs(p - c.value) <= tol)) bad.add(c.text);
    } else if (!odds.some((o) => Math.sign(o) === Math.sign(c.value) && Math.abs(o - c.value) <= 1)) {
      bad.add(c.text);
    }
  }
  return [...bad];
}
