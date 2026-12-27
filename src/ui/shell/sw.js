// Started by offline.ts in every built copy of the editor. scripts/build-plugins.ts fills in the version and the list of its files.
// It keeps those files in this browser, so that the editor also opens without a connection, or when Reelwire is not running on this computer.
// It also adds the headers that allow several threads. Some hosts, such as GitHub Pages, cannot send them, and captions are several times faster with them.
const VERSION = '__VERSION__', FILES = __FILES__;
const HOME = registration.scope, MINE = `reelwire ${new URL(HOME).pathname} `, NAME = MINE + VERSION;

addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('message', e => { if (e.data?.keep) e.waitUntil(keep(e.data.keep).then(() => e.source?.postMessage({ kept: VERSION }), err => console.warn('Offline use:', err.message))); });
addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET' || !r.url.startsWith(HOME)) return;
  const path = new URL(r.url).pathname.slice(new URL(HOME).pathname.length);
  if (r.mode === 'navigate' && (!path || path === 'index.html')) e.respondWith(page(r));
  else if (path.startsWith('assets/') || FILES.includes(path)) e.respondWith(file(r));
});

/** The page itself is the newest one from the server. The one that is kept here is for times without a connection, or with a very slow one. */
async function page(r) {
  const old = await kept(HOME); if (!old) return open(await fetch(r));
  return Promise.race([fetch(r).then(res => (res.status < 500 ? open(res) : old)), new Promise(ok => setTimeout(ok, 4000, old))]).catch(() => old);
}
/** All other files have a name of their own in every version, so a kept one is always right. */
const file = async r => (await kept(r.url)) ?? open(await fetch(r));
async function kept(url) {
  const old = (await caches.keys()).filter(k => k.startsWith(MINE) && k !== NAME).reverse();
  for (const k of [NAME, ...old]) { const hit = (await caches.has(k)) && (await (await caches.open(k)).match(url, { ignoreVary: true })); if (hit) return hit; }
}
/** The same answer with the headers that allow several threads. */
function open(res, body = res.body) {
  if (!res.status) return res; const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(body, { status: res.status, statusText: res.statusText, headers: h });
}

/** Stores what is still missing. The page comes last, so only a complete version ever opens without a connection. */
async function keep(from) {
  const box = await caches.open(NAME);
  if (!(await box.match(HOME))) {
    // Cache the runtime first. Chrome can abort a large streamed Wasm response
    // during Cache.put. Keep only this one file in memory while installing.
    for (const f of [...FILES].sort((a, b) => Number(b.endsWith('.wasm')) - Number(a.endsWith('.wasm')))) {
      const url = new URL(f, HOME).href; if (await box.match(url)) continue; const res = await fetch(url);
      // Some hosts answer with the page when a file is missing.
      if (!res.ok || (/html/.test(res.headers.get('Content-Type')) && !f.endsWith('.html'))) throw new Error(`${f} is not there`);
      await box.put(url, open(res, f.endsWith('.wasm') ? await res.arrayBuffer() : res.body));
    }
    const res = await fetch(HOME, { cache: 'reload' }), html = await res.clone().text(), parts = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)];
    if (!res.ok || !parts.length || !parts.every(m => FILES.includes(m[1]))) throw new Error('the page belongs to another version'); await box.put(HOME, open(res));
  }
  // A tab that still shows the version before needs its files until it is closed.
  const tabs = await clients.matchAll({ type: 'window' });
  if (tabs.length < 2 && FILES.some(f => from.endsWith(f))) for (const k of await caches.keys()) if (k.startsWith(MINE) && k !== NAME) await caches.delete(k);
}
