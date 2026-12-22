// Builds on the first run, then starts Reelwire. Published packages arrive built and use dist/bridge/cli.js directly.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const at = p => fileURLToPath(new URL(`../${p}`, import.meta.url)), cli = at('dist/bridge/cli.js');
if (!existsSync(at('node_modules'))) { console.error('Run "npm install" first, then "npm start".'); process.exit(1); }
if (!existsSync(cli) || !existsSync(at('dist/web/index.html'))) {
  console.log('First run: building the editor. This takes a few seconds.');
  const r = spawnSync('npm', ['run', 'build', '--silent'], { cwd: at('.'), stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
process.argv[1] = cli; await import(pathToFileURL(cli).href);
