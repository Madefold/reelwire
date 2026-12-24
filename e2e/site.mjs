import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };
/** Chrome options that make the address below work, and count as a safe one. */
export const flags = port => ['--host-resolver-rules=MAP reelwire.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=http://reelwire.test:${port}`];
/**
 * A hosted copy: serves a built editor from /reelwire/ with no special headers, as GitHub Pages does.
 * `root` is the folder and can change, `hold(file)` says how many milliseconds an answer takes, `held` counts the answers on their way.
 */
export async function serve(port, root = 'dist/web') {
  let server; const site = {
    url: `http://reelwire.test:${port}/reelwire/`, root, held: 0, hold: () => 0,
    start: () => new Promise(ok => {
      server = createServer((q, r) => {
        const path = new URL(q.url, 'http://x').pathname, f = join(site.root, path.replace(/^\/reelwire\//, '').replace(/^$/, 'index.html')); if (!path.startsWith('/reelwire/') || !existsSync(f) || statSync(f).isDirectory()) { r.writeHead(404).end(); return; }
        const send = () => { r.writeHead(200, { 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }); createReadStream(f).pipe(r); }, ms = site.hold(f);
        if (!ms) return send(); site.held++; r.on('close', () => site.held--); setTimeout(() => { if (!r.destroyed) send(); }, ms);
      }).listen(port, '127.0.0.1', ok);
    }),
    stop: () => new Promise(ok => { server.close(ok); server.closeAllConnections(); }),
  };
  await site.start(); return site;
}
