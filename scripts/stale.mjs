import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SOURCES = ['src', 'public', 'index.html', 'package.json', 'vite.config.ts', 'scripts/build-bridge.mjs', 'scripts/build-plugins.ts', 'scripts/notices.mjs'], BUILT = ['dist/bridge/cli.js', 'dist/web/index.html'];
/** When something in here changed last. A folder counts too, because it changes when a file is deleted. */
const changed = path => { if (!existsSync(path)) return 0; const s = statSync(path); return Math.max(s.mtimeMs, ...(s.isDirectory() ? readdirSync(path).map(n => changed(join(path, n))) : [])); };
/** Whether the editor has to be built: for the first time, or because its code is newer, for example after "git pull". */
export const stale = root => { const built = BUILT.map(p => join(root, p)); return !built.every(p => existsSync(p)) || Math.max(...SOURCES.map(p => changed(join(root, p)))) > Math.min(...built.map(p => statSync(p).mtimeMs)); };
/** Packages the code asks for that are not installed. */
export const absent = root => Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies ?? {}).filter(n => !existsSync(join(root, 'node_modules', n)));
