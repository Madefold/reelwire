import { spawn } from 'node:child_process';

// Runs the Vite dev server and the local bridge side by side so hot reload and agent calls both work.
const env = { ...process.env, REELWIRE_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173', REELWIRE_NO_OPEN: '1' };
const children = [
  spawn('npx', ['vite'], { stdio: 'inherit', env }),
  spawn(process.execPath, ['dist/bridge/cli.js', '--no-open'], { stdio: 'inherit', env }),
];

const bye = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', bye);
process.on('SIGTERM', bye);
for (const c of children) c.on('exit', code => { if (code && code !== 0) { for (const o of children) o.kill(); process.exit(code); } });
