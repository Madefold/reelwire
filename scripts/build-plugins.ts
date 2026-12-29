import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { inside, notices } from './notices.mjs';

type Files = Record<string, { moduleIds?: string[] }>;
/** The files the app was made from, and the folder it is written to. */
const modules = new Set<string>(); let out = '';
const configResolved = (c: { build: { outDir: string } }) => { out = c.build.outDir; }, collect = (files: Files) => { for (const f of Object.values(files)) for (const id of f.moduleIds ?? []) modules.add(id); };

/** For everything that runs beside the page. The speech library points at a 27 MB engine that is never loaded, because speech.worker.ts picks the smaller one. */
export const lean = { name: 'lean', generateBundle(_: unknown, files: Files) { collect(files); for (const f of Object.keys(files)) if (/\.asyncify-[\w-]+\.wasm$/.test(f)) delete files[f]; } };

/** Writes licences.txt: what other people made that is part of the app. A file called *.LICENSE.txt in src belongs to the part it lies next to. */
export const licences = { name: 'licences', apply: 'build' as const, configResolved, generateBundle(_: unknown, files: Files) { collect(files); }, closeBundle() { notices(join(out, 'licences.txt'), modules, inside('src', f => f.endsWith('.LICENSE.txt'))); } };

/** Tells the helper for times without a connection (src/ui/shell/sw.js) which files make up this version, the small ones first. Has to come last. */
export const offline = {
  name: 'offline', apply: 'build' as const, configResolved,
  closeBundle() {
    // Cloudflare consumes _headers during deployment. A browser cannot fetch it.
    const helper = join(out, 'sw.js'), headers = join(out, '_headers');
    const files = inside(out, f => f !== helper && f !== headers), sum = createHash('sha256'), name = (f: string) => relative(out, f).split(sep).join('/'), size = (f: string) => statSync(f).size;
    for (const f of files) sum.update(name(f)).update(readFileSync(f));
    writeFileSync(helper, readFileSync('src/ui/shell/sw.js', 'utf8').replace('__VERSION__', sum.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(files.filter(f => name(f) !== 'index.html').sort((a, b) => size(a) - size(b)).map(name))));
  },
};
