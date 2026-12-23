// Puts the built editor online at https://mohitrai6236.github.io/reelwire/ while this repository stays private.
// GitHub's free plan serves public repositories only, so a second one holds the finished website and no source code.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = process.env.REELWIRE_SITE_REPO ?? 'https://github.com/mohitrai6236/mohitrai6236.github.io.git';
const root = fileURLToPath(new URL('..', import.meta.url)), web = join(root, 'dist/web');
if (!existsSync(join(web, 'index.html'))) { console.error('Run "npm run build" first.'); process.exit(1); }

const read = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const copy = mkdtempSync(join(tmpdir(), 'reelwire-site-'));
try {
  read(root, 'clone', '--quiet', '--depth', '1', SITE, copy);
  for (const key of ['user.name', 'user.email']) read(copy, 'config', key, read(root, 'config', key));
  // Only this folder is replaced. Anything else on the site is left alone.
  rmSync(join(copy, 'reelwire'), { recursive: true, force: true });
  cpSync(web, join(copy, 'reelwire'), { recursive: true });
  read(copy, 'add', '--all');
  if (!read(copy, 'status', '--porcelain')) console.log('The website is already up to date.');
  else {
    read(copy, 'commit', '--quiet', '-m', 'feat(reelwire): publish the latest editor');
    read(copy, 'push', '--quiet', 'origin', 'HEAD');
    console.log('Published. GitHub shows the new version in a minute or two.');
  }
} finally { rmSync(copy, { recursive: true, force: true }); }
