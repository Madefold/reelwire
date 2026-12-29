// Runs the browser checks, a few at a time, and says which ones failed. What they printed is in e2e/out.
// Usage: npm run e2e                 all of them, about four minutes
//        npm run e2e -- --quick      the ones that also run on GitHub
//        npm run e2e -- text mcp     only these
//        npm run e2e -- --lanes 1    one after the other, for a computer with little memory
// With REELWIRE_TEST_BROWSER=firefox they run in Firefox, all but two: it cannot record, and tests cannot turn it into a phone.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, freemem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stale } from '../scripts/stale.mjs';
import { FIREFOX } from './lib.mjs';
import { media } from './media.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), OUT = join(root, 'e2e/out'), LIMIT = 8 * 60000; process.chdir(root);
const M = f => join('e2e/media', f), FILMS = [M('talk.mp4'), M('uhd.mp4'), M('rot90.mp4')];
/** What each one needs to be told, and about how many seconds it takes, so that the long ones begin first. */
const ALL = {
  android: { s: 5, quick: true }, hosted: { s: 145, args: [M('talk.mp4')] }, shorts: { s: 85 }, record: { s: 65 }, features: { s: 60, args: [FILMS[0], FILMS.slice(1).join()] }, offline: { s: 50, quick: true }, timeline: { s: 30 }, mcp: { s: 25, quick: true },
  engine: { s: 20 }, script: { s: 20 }, small: { s: 20, quick: true }, sound: { s: 15 }, exports: { s: 15, args: FILMS }, extend: { s: 10, args: [M('clip60.mp4')] }, review: { s: 10, quick: true },
  projects: { s: 7 }, verify: { s: 6, quick: true }, 'effect-animation': { s: 5 }, 'real-workflow': { s: 5 }, 'add-video': { s: 2 }, text: { s: 2, quick: true },
};
/** Not part of a normal run: one measures, one takes pictures, one needs an agent that is signed in. */
const APART = ['bench', 'audit', 'live-agents'];
if (FIREFOX) for (const n of ['record', 'small']) delete ALL[n];

const words = process.argv.slice(2), at = words.indexOf('--lanes'), wish = at < 0 ? 0 : Number(words.splice(at, 2)[1]), quick = words.includes('--quick'), named = words.filter(w => !w.startsWith('--')), wrong = named.filter(n => !ALL[n] && !APART.includes(n)), odd = words.find(w => w.startsWith('--') && w !== '--quick');
if (odd || (at >= 0 && !(wish > 0))) { console.error(odd ? `There is no option ${odd}. There are --quick and --lanes <number>.` : 'Say how many checks may run at a time: --lanes 2'); process.exit(1); }
if (wrong.length) { console.error(`There is no check called ${wrong.join(' or ')}. Choose from: ${[...Object.keys(ALL), ...APART].join(', ')}`); process.exit(1); }
if (stale(root)) { console.log('Building the editor'); if (spawnSync('npm', ['run', 'build', '--silent'], { stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' }).status) process.exit(1); }
await media(); mkdirSync(OUT, { recursive: true });

const todo = (named.length ? named : Object.keys(ALL).filter(n => !quick || ALL[n].quick)).sort((a, b) => (ALL[b]?.s ?? 0) - (ALL[a]?.s ?? 0)), lanes = wish || Math.max(1, Math.min(3, Math.floor(freemem() / 2.5e9), Math.floor(cpus().length / 4))), failed = [], began = Date.now();
console.log(`${todo.length} ${todo.length === 1 ? 'check' : 'checks'}, ${lanes === 1 ? 'one after the other' : `${lanes} at a time`}`);
const run = name => new Promise(ok => {
  const t = Date.now(), said = [], p = spawn(process.execPath, [`e2e/${name}.mjs`, ...(ALL[name]?.args ?? [])], { env: { ...process.env, OUT }, stdio: ['ignore', 'pipe', 'pipe'] }), timer = setTimeout(() => { said.push(`\nStopped after ${LIMIT / 60000} minutes\n`); p.kill('SIGKILL'); }, LIMIT);
  for (const s of [p.stdout, p.stderr]) s.on('data', d => said.push(d));
  p.on('close', code => {
    clearTimeout(timer); const text = said.join(''); writeFileSync(join(OUT, `${name}.log`), text); if (code !== 0) failed.push(name);
    console.log(`${code === 0 ? 'ok   ' : 'FAIL '} ${name.padEnd(17)}${Math.round((Date.now() - t) / 1000)} s`); if (code !== 0) console.log(text.trimEnd().split('\n').slice(-25).map(l => `      ${l.slice(0, 400)}`).join('\n')); ok();
  });
});
await Promise.all(Array.from({ length: lanes }, async () => { for (let n; (n = todo.shift());) await run(n); }));
console.log(failed.length ? `\n${failed.length} failed: ${failed.join(', ')}. The whole output is in e2e/out.` : `\nEverything passed in ${Math.round((Date.now() - began) / 1000)} s`); process.exit(failed.length ? 1 : 0);
