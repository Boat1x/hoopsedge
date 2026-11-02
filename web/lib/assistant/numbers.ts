/** Data answers come from typed renderers. Free model prose may not contain
 * numerical claims. User text, IDs, tool strings and unrelated prices are never evidence. */
export function claims(reply: string): { text: string }[] {
  const numeric = [...reply.matchAll(/[$+−–-]?\d+(?:,\d{3})*(?:\.\d+)?\s*%?/g)].map((m) => ({ text: m[0].trim() }));
  const spelled = [...reply.matchAll(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|half|quarter|even money|coin flip)\b/gi)].map((m) => ({ text: m[0] }));
  return [...numeric, ...spelled];
}
export function unsupportedNumbers(reply: string, _untrustedEvidence: unknown[] = []): string[] {
  return [...new Set(claims(reply).map((c) => c.text))];
}
