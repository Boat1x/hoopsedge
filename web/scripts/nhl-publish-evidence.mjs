import { readFile, writeFile, copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { archiveDir } from './nhl-archive.mjs';
const seasons = process.argv.slice(2).length ? process.argv.slice(2) : ['20252026', '20262027'];
const evidence = resolve('../docs/evidence'); await mkdir(evidence, { recursive: true });
const summaries = [];
for (const season of seasons) {
  const report = JSON.parse(await readFile(resolve(archiveDir, 'reports', `${season}-report.json`), 'utf8'));
  for (const suffix of ['report', 'manifest', 'predictions']) await copyFile(resolve(archiveDir, 'reports', `${season}-${suffix}.json`), resolve(evidence, `nhl-${season}-${suffix}.json`));
  await copyFile(resolve(archiveDir, 'reports', `${season}-inputs.json.gz`), resolve(evidence, `nhl-${season}-inputs.json.gz`));
  summaries.push({ season, games: report.gamesEvaluated, reconstructedAt: report.reconstructedAt,
    period: report.evaluationPeriod ?? report.period, winLogLoss: report.game.winLogLoss, benchmarkLogLoss: report.game.baselineWinLogLoss,
    rollingHomeLogLoss: report.game.rollingHomeWinLogLoss, rollingHomeBrier: report.game.rollingHomeWinBrier,
    rollingHomeDifference95: report.rollingHomeComparison.pairedLogLossDifference95,
    winBrier: report.game.winBrier, benchmarkBrier: report.game.baselineWinBrier,
    winnerAccuracy: report.game.winnerAccuracy, pairedLogLossDifference95: report.game.pairedLogLossDifference95,
    totalMae: report.totals.candidate.mae, totalCrps: report.totals.candidate.crps, benchmarkTotalCrps: report.totals.baseline.crps,
    shotsMae: report.players.shots_on_goal.candidate.mae, savesMae: report.players.saves.candidate.mae,
    goalie80Coverage: report.players.saves.candidate.central80Coverage, coverage: report.coverage, inputManifestSha256: report.inputManifestSha256 });
}
await writeFile('lib/nhl/validation-summary.json', JSON.stringify({ mode: 'retrospective_reconstruction', modelVersion: 'nhl-poisson-baseline-v1', reports: summaries }, null, 2) + '\n');
console.log(`Published ${summaries.length} retrospective summaries. No model promotion.`);
