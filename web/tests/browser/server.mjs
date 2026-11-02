import { spawn, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
const generated = spawnSync(process.execPath, ['tests/fixtures/comparison.mjs', '--write'], { stdio: 'inherit' });
if (generated.status !== 0) process.exit(generated.status ?? 1);
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', '3100'], {
  stdio: 'inherit', env: { ...process.env, HOOPSEDGE_DEMO: '1', HOOPSEDGE_UI_FIXTURE: '1',
    NODE_OPTIONS: `--require="${resolve('tests/fixtures/fixed-clock.cjs').replaceAll('\\', '/')}"` },
});
server.on('exit', code => process.exit(code ?? 0));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.kill(signal));
