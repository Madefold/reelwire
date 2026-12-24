import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Every file below a folder that passes the test, in a fixed order. @type {(dir: string, test?: (path: string) => boolean) => string[]} */
export const inside = (dir, test = () => true) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => join(f.parentPath, f.name)).filter(test).sort();
const read = f => readFileSync(f, 'utf8').replaceAll('\r', '').trim();
/** Packages that arrive inside another one, where no bundler can see them. */
const WITHIN = { '@huggingface/transformers': ['@huggingface/jinja', '@huggingface/tokenizers'], '@mediabunny/prores': ['turbores'] };

/** Writes down which parts of other projects are in something we built, and on which terms. @param {string} file @param {Iterable<string>} modules the paths of all files that went in @param {string[]} [notes] texts that lie next to the parts they are about */
export function notices(file, modules, notes = []) {
  const packages = new Map(), texts = new Map(), rows = [], say = (text, name) => texts.set(text, [...(texts.get(text) ?? []), name]);
  const add = (dir, holder) => { const p = JSON.parse(read(join(dir, 'package.json'))); if (packages.has(p.name)) return; packages.set(p.name, { dir, p, holder }); for (const n of WITHIN[p.name] ?? []) if (existsSync(join('node_modules', n))) add(join('node_modules', n), p.name); };
  for (const m of modules) { const dir = m.replaceAll('\\', '/').match(/^\0?((?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]; if (dir) add(dir); }
  for (const [name, { dir, p, holder }] of [...packages].sort(([a], [b]) => a < b ? -1 : 1)) {
    const repo = typeof p.repository === 'string' ? p.repository : p.repository?.url, link = (repo ?? p.homepage ?? '').replace(/^git\+/, '').replace(/^git:/, 'https:').replace(/^github:|^(?=[\w-]+\/[\w-]+$)/, 'https://github.com/').replace(/\.git$/, '');
    rows.push([holder ? `${name}, inside ${holder}` : `${name} ${p.version}`, p.license ?? 'see below', link].filter(Boolean).join(', '));
    for (const f of inside(dir, f => { const path = relative(dir, f); return !path.includes('node_modules') && (/^(licen[sc]e|copying|notice)[^/\\]*$/i.test(path) || /^licenses[/\\]/.test(path)); })) { const path = relative(dir, f).split(sep); say(read(f), path[0] === 'licenses' ? `${name}, ${path.slice(1).join('/')}` : name); }
  }
  for (const f of notes) say(read(f), f.split(sep).at(-1).replace('.LICENSE.txt', ''));
  writeFileSync(file, [`Reelwire ${JSON.parse(read('package.json')).version}\n\n${read('LICENSE')}`, `Reelwire contains these parts of other projects. Their terms follow.\n\n${rows.join('\n')}`, ...[...texts].map(([text, names]) => `${names.join('\n')}\n\n${text}`)].join(`\n\n${'-'.repeat(80)}\n\n`) + '\n');
}
