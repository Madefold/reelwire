// Runs the Vite dev server and the local bridge side by side, so hot reload and agent calls both work.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { absent } from './stale.mjs';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
if (absent('.').length) { console.error('Run "npm install" first, then "npm run dev".'); process.exit(1); }
await import('./build-bridge.mjs'); // A fresh clone has no bridge yet, and an old one may not know the newest tools.
const env = { ...process.env, REELWIRE_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173', REELWIRE_NO_OPEN: '1' };
const children = [['node_modules/vite/bin/vite.js'], ['dist/bridge/cli.js', '--no-open']].map(args => spawn(process.execPath, args, { stdio: 'inherit', env }));
const stop = code => { for (const c of children) c.kill(); process.exit(code); };
process.on('SIGINT', () => stop(0)); process.on('SIGTERM', () => stop(0));
for (const c of children) c.on('exit', code => { if (code) stop(code); });
