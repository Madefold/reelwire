import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const { stale, absent } = (await import('../scripts/stale.mjs' as string)) as { stale: (root: string) => boolean; absent: (root: string) => string[] };
let dir = ''; const files = (...list: [string, number, string?][]) => { dir = mkdtempSync(join(tmpdir(), 'reelwire-stale-')); for (const [path, time, text] of list) { const f = join(dir, path); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text ?? ''); utimesSync(f, time, time); } for (const d of ['src/ui', 'src']) { try { utimesSync(join(dir, d), 1, 1); } catch { /* not in this test */ } } return dir; };
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('the editor is built when there is no build or only half of one', () => { expect(stale(files(['src/a.ts', 10]))).toBe(true); expect(stale(files(['src/a.ts', 10], ['dist/bridge/cli.js', 20]))).toBe(true); });
it('a build that is newer than all of the code is used as it is', () => expect(stale(files(['src/ui/a.ts', 10], ['package.json', 15], ['dist/bridge/cli.js', 20], ['dist/web/index.html', 19]))).toBe(false));
it('code that changed later is built again', () => { expect(stale(files(['src/ui/a.ts', 30], ['dist/bridge/cli.js', 20], ['dist/web/index.html', 40]))).toBe(true); expect(stale(files(['src/a.ts', 10], ['vite.config.ts', 41], ['dist/bridge/cli.js', 40], ['dist/web/index.html', 40]))).toBe(true); });
it('a file that was deleted counts as a change', () => { const d = files(['src/ui/a.ts', 10], ['dist/bridge/cli.js', 20], ['dist/web/index.html', 20]); utimesSync(join(d, 'src/ui'), 30, 30); expect(stale(d)).toBe(true); });
it('packages that are not installed are named', () => expect(absent(files(['package.json', 1, '{"devDependencies":{"here":"1","@org/gone":"1"}}'], ['node_modules/here/package.json', 1]))).toEqual(['@org/gone']));
