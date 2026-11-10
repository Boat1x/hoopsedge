import { spawnSync } from 'node:child_process';
import { writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export async function compileNhl(extra = []) {
  const out = resolve(web, 'tests/generated/nhl-runtime'); await mkdir(out, { recursive: true });
  const result = spawnSync(process.execPath, [resolve(web, 'node_modules/typescript/bin/tsc'),
    'lib/nhl/provider.ts', 'lib/nhl/evaluation.ts', ...extra,
    '--resolveJsonModule', '--outDir', out, '--module', 'commonjs', '--target', 'ES2022', '--skipLibCheck', '--esModuleInterop', '--strict'], { cwd: web, stdio: 'inherit' });
  if (result.status !== 0) throw new Error('NHL runtime compilation failed');
  await writeFile(resolve(out, 'package.json'), '{"type":"commonjs"}\n');
  const require = createRequire(import.meta.url);
  return name => require(resolve(out, `${name}.js`));
}
