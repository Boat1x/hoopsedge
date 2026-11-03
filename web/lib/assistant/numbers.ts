/** Data answers come from typed renderers. Free model prose may not contain
 * numerical claims. User text, IDs, tool strings and unrelated prices are never evidence. */
export function claims(reply: string): { text: string }[] {
  const numeric = [
    ...reply.matchAll(/[$+−–-]?\d+(?:,\d{3})*(?:\.\d+)?\s*%?/g),
  ].map((m) => ({ text: m[0].trim() }));
  const spelled = [
    ...reply.matchAll(
      /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|half|quarter|even money|coin flip)\b/gi,
    ),
  ].map((m) => ({ text: m[0] }));
  return [...numeric, ...spelled];
}
export function unsupportedNumbers(
  reply: string,
  _untrustedEvidence: unknown[] = [],
): string[] {
  return [...new Set(claims(reply).map((c) => c.text))];
}

/** Permit typed conversation metadata in its labeled context, never as a price or probability. */
export function unsupportedChatNumbers(
  reply: string,
  context: { date: string; legs?: number; stake?: number },
): string[] {
  let checked = reply.replace(/\b20\d{2}-\d{2}-\d{2}\b/g, (value) =>
    value === context.date ? "the saved date" : value,
  );
  const words = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
  ];
  checked = checked.replace(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)[ -]+legs?\b/gi,
    (value, count: string) => {
      const n = /^\d+$/.test(count)
        ? Number(count)
        : words.indexOf(count.toLowerCase());
      return n === context.legs ? "requested legs" : value;
    },
  );
  checked = checked.replace(
    /\byour\s+\$(\d+(?:\.\d{1,2})?)\s+stake\b/gi,
    (value, stake: string) =>
      Number(stake) === context.stake ? "your stated stake" : value,
  );
  checked = checked.replace(
    /\bone\s+(?:clarification|question)\b/gi,
    "a clarification",
  );
  return unsupportedNumbers(checked);
}
