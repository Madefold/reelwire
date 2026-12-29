// The editor without a connection, and after a new version was published.  node e2e/offline.mjs
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checks, choose, chrome, start } from './lib.mjs';
import { flags, serve } from './site.mjs';

const { test, done } = checks(), dir = mkdtempSync(join(tmpdir(), 'reelwire-offline-'));
/** The same editor under other file names, as after a change. The old files are gone from the server. */
function another(to, title) {
  cpSync('dist/web', to, { recursive: true }); const names = readdirSync(join(to, 'assets')), next = n => n.replace(/-[\w-]{2}([\w-]{6}\.\w+)$/, `-${title.slice(0, 2)}$1`), swap = f => { let s = readFileSync(f, 'utf8'); for (const n of names) s = s.replaceAll(n, next(n)); writeFileSync(f, s); };
  assert.equal(new Set(names.map(next)).size, names.length); for (const n of names) if (/\.(js|mjs|css)$/.test(n)) swap(join(to, 'assets', n)); for (const n of names) renameSync(join(to, 'assets', n), join(to, 'assets', next(n)));
  swap(join(to, 'index.html')); swap(join(to, 'sw.js')); writeFileSync(join(to, 'index.html'), readFileSync(join(to, 'index.html'), 'utf8').replace(/<title>.*<\/title>/, `<title>${title}</title>`)); writeFileSync(join(to, 'sw.js'), readFileSync(join(to, 'sw.js'), 'utf8').replace(/VERSION = '\w+'/, `VERSION = '${title}'`));
}
another(join(dir, 'two'), 'two'); another(join(dir, 'three'), 'three');

const site = await serve(8792), ctx = await chrome(join(dir, 'profile'), { args: flags(8792), viewport: { width: 1280, height: 800 } });
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && !/ERR_|WebSocket|download failed/.test(m.text()) && errors.push(m.text())); return p; }, p = watch(ctx.pages()[0]);
const ready = (p, o) => p.waitForFunction(() => crossOriginIsolated && window.ed && !ed.loading, null, { timeout: 30000, ...o }), open = async (p, how = p => p.goto(`${site.url}?debug`)) => { const t = Date.now(); await how(p); await ready(p); return Date.now() - t; }, again = p => open(p, p => p.reload());
/** The versions this browser has completely, the oldest first. */
const kept = p => p.evaluate(async () => { const out = []; for (const k of await caches.keys()) if (k.startsWith('reelwire /') && (await (await caches.open(k)).match(new URL('./', location.href).href))) out.push(k.split(' ').at(-1)); return out; });
/** Makes a file without the dialog, and says how large it is. */
const make = (p, o) => p.evaluate(async o => (await ed.work.call('export', 900 + Math.round(performance.now()), o)).bytes, o);
const stored = async (p, n) => { for (let i = 0; i < 300; i++) { const k = await kept(p); if (n(k)) return k; await p.waitForTimeout(100); } throw new Error(`kept: ${await kept(p)}`); };
const version = f => readFileSync(join(f, 'sw.js'), 'utf8').match(/VERSION = '(\w+)'/)[1], one = version('dist/web');

try {
  await test('the host receives the isolation headers and the offline cache omits them', async () => {
    assert.equal(readFileSync('dist/web/_headers', 'utf8'), readFileSync('public/_headers', 'utf8'));
    assert.doesNotMatch(readFileSync('dist/web/sw.js', 'utf8'), /"_headers"/);
  });
  await test('a first visit gets several threads, and stores every file of the app', async () => {
    const ms = await open(p); await stored(p, k => k.length === 1); const has = await p.evaluate(async () => (await (await caches.open((await caches.keys()).find(k => k.startsWith('reelwire /')))).keys()).map(r => new URL(r.url).pathname.replace('/reelwire/', '')).sort());
    const all = readdirSync('dist/web', { recursive: true, withFileTypes: true }).filter(f => f.isFile() && !['sw.js', '_headers'].includes(f.name)).map(f => join(f.parentPath, f.name).replace(/^dist\/web\//, '').replace(/^index\.html$/, '')).sort(); assert.deepEqual(has, all); return { ms, files: all.length };
  });
  await test('help says that it is ready', async () => { await p.evaluate(() => ed.set({ dialog: 'help' })); await p.getByRole('button', { name: 'Use it without a connection' }).click(); await p.getByText('This device has everything it needs.').waitFor({ timeout: 10000 }); await p.keyboard.press('Escape'); });
  await test('Help opens the local privacy policy without replacing the editor', async () => {
    await p.getByRole('button', { name: 'Help', exact: true }).click();
    const [policy] = await Promise.all([ctx.waitForEvent('page'), p.getByRole('link', { name: 'Privacy policy' }).click()]);
    try {
      await policy.getByRole('heading', { name: 'Privacy policy' }).waitFor();
      assert.equal(policy.url(), new URL('privacy.html', site.url).href);
      assert.equal(await policy.getByRole('link', { name: 'Open editor' }).getAttribute('href'), './');
      for (const width of [320, 768, 1280]) {
        await policy.setViewportSize({ width, height: 640 });
        assert.ok(await policy.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      assert.ok(await p.locator('dialog.help').isVisible());
    } finally { await policy.close(); await p.keyboard.press('Escape'); }
  });
  await test('the browser accepts it as an app', async () => { const c = await ctx.newCDPSession(p), { errors, data } = await c.send('Page.getAppManifest'); assert.deepEqual(errors, []); const { installabilityErrors } = await c.send('Page.getInstallabilityErrors'); assert.deepEqual(installabilityErrors, []); return { name: JSON.parse(data).name }; }, { only: 'chrome' });
  await test('without a connection it opens, plays and exports', async () => {
    await p.getByRole('button', { name: 'Open the sample' }).click(); await p.waitForFunction(() => ed.length > 0); await p.evaluate(() => ed.run([{ op: 'cutRanges', ranges: [[3, ed.length / ed.project.fps]] }], 'Shorter')); await p.evaluate(() => ed.save()); await site.stop(); const ms = await again(p); assert.ok(await p.evaluate(() => ed.length > 0), 'the project is there');
    await p.keyboard.press('Space'); await p.waitForFunction(() => ed.playing && ed.frame > 5, null, { timeout: 20000 }); await p.keyboard.press('Space');
    await p.getByRole('button', { name: 'Export', exact: true }).click(); await choose(p.locator('dialog'), 'Size', '480'); const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.locator('dialog button').filter({ hasText: /^Export/ }).last().click()]), f = join(dir, 'a.mp4'); await d.saveAs(f); await p.keyboard.press('Escape'); return { opens: ms, mb: +(statSync(f).size / 1e6).toFixed(1) };
  });
  await test('parts that were never used before are there too', async () => {
    const r = { mp3: await make(p, { format: 'mp3', from: 0, to: 2 }), gif: await make(p, { format: 'gif', height: 240, from: 0, to: 1 }) }; assert.ok(r.mp3 > 5000 && r.mp3 < 100000 && r.gif > 5000, JSON.stringify(r)); return r;
  });
  await test('a new version is there at the next visit, and the old files go', async () => {
    site.root = join(dir, 'two'); await site.start(); await again(p); assert.equal(await p.title(), 'two'); await stored(p, k => k.join() === 'two'); assert.equal((await p.evaluate(async () => (await caches.keys()).filter(k => k.startsWith('reelwire /')))).length, 1);
    await site.stop(); await again(p); assert.equal(await p.title(), 'two'); await site.start();
  });
  await test('a tab that was open before keeps working until it is closed', async () => {
    const q = watch(await ctx.newPage()); site.root = join(dir, 'three'); await open(q); assert.equal(await q.title(), 'three'); await stored(q, k => k.includes('three')); assert.deepEqual(await kept(q), ['two', 'three']);
    const r = await make(p, { format: 'mp3', from: 0, to: 2 }); assert.ok(r > 5000 && r < 100000, `${r} bytes`); await q.close(); await again(p); assert.equal(await p.title(), 'three'); await stored(p, k => k.join() === 'three');
  });
  await test('a server that does not answer is not waited for', async () => { site.hold = () => 20000; const ms = await again(p); site.hold = () => 0; assert.ok(ms > 3500 && ms < 8000, `${ms} ms`); return { ms }; });
  await test('nothing went wrong on the way', async () => assert.deepEqual([...new Set(errors)], []));
} finally { await ctx.close(); await site.stop(); rmSync(dir, { recursive: true, force: true }); }

const x = await start({ port: 4778, keep: true });
await test('help offers the app when the browser does', async () => {
  const { p } = x, go = p.getByRole('button', { name: 'Install the app' }); await p.evaluate(() => ed.set({ dialog: 'help' })); await p.getByRole('button', { name: 'Use it without a connection' }).click(); await go.waitFor({ timeout: 10000 }); // Chrome offers it by itself
  await p.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = async () => { window.asked = e.defaultPrevented; }; dispatchEvent(e); }); await go.click(); assert.equal(await p.evaluate(() => window.asked), true); assert.equal(await p.locator('dialog[open]').count(), 0);
}, { only: 'chrome' });
await test('a file that is opened with the app is imported', async () => {
  const q = await x.ctx.newPage(); await q.addInitScript(() => Object.defineProperty(window, 'launchQueue', { value: { setConsumer: f => { window.launch = f; } } })); await q.goto(`${x.url}/?debug`); await q.waitForFunction(() => window.launch); const wav = readFileSync('e2e/media/low.wav').toString('base64');
  await q.evaluate(async b => { const file = new File([await (await fetch(`data:audio/wav;base64,${b}`)).blob()], 'low.wav', { type: 'audio/wav' }); await window.launch({ files: [{ getFile: async () => file }] }); }, wav); await q.waitForFunction(() => ed.project.media.length === 1 && ed.length > 0); await q.evaluate(() => ed.save()); await q.close();
});
await test('the copy on this computer opens although Reelwire is not running', async () => {
  await stored(x.p, k => k.length === 1); x.bridge.kill(); await new Promise(ok => x.bridge.on('close', ok)); await x.p.reload(); await x.p.waitForFunction(() => crossOriginIsolated && window.ed && !ed.loading); assert.equal(await x.p.evaluate(() => ed.project.media[0]?.name), 'low.wav', 'the project saved last is there'); await x.p.evaluate(() => ed.create()); await x.p.getByRole('button', { name: 'Open the sample' }).click(); await x.p.waitForFunction(() => ed.length > 0);
});
await x.close();

const y = await start({ port: 4778 });
await test('when the files could not be stored, the message says what to do', async () => {
  await y.p.getByRole('button', { name: 'Open the sample' }).click(); await y.p.waitForFunction(() => ed.length > 0); y.bridge.kill(); await new Promise(ok => y.bridge.on('close', ok));
  await assert.rejects(make(y.p, { format: 'mp3' }), /could not be loaded\. Check the connection and reload the page/);
});
await y.close(); done();
