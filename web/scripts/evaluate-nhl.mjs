import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { evaluateNhlSnapshots } from '../lib/nhl/evaluation.ts';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('Usage (Node 22.18+): node scripts/evaluate-nhl.mjs <archived-forecasts.json> <report.json>');
  process.exitCode = 1;
} else {
  const bytes = await readFile(input);
  const report = evaluateNhlSnapshots(JSON.parse(bytes.toString('utf8')));
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify({ ...report, inputFileSha256: createHash('sha256').update(bytes).digest('hex') }, null, 2) + '\n');
  console.log(`Scored ${report.games} ${report.source} forecasts. Promotion remains ${report.promotion}. Report: ${output}`);
}
