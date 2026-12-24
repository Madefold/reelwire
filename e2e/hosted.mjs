// Checks a hosted copy the way a first visitor meets it. Usage: node e2e/hosted.mjs <video with speech> [https://address/]
// Without an address it serves dist/web from /reelwire/ with no special headers, as GitHub Pages does.
import assert from 'node:assert/strict';
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { choose } from './lib.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright'), [video, live] = process.argv.slice(2), OUT = process.env.OUT ?? tmpdir(), dir = mkdtempSync(join(tmpdir(), 'reelwire-hosted-'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
let slow = 0, held = 0; // milliseconds that fonts are held back, and how many are on their way
const server = live ? null : createServer((q, r) => { const path = new URL(q.url, 'http://x').pathname, f = join('dist/web', path.replace(/^\/reelwire\//, '').replace(/^$/, 'index.html')); if (!path.startsWith('/reelwire/') || !existsSync(f) || statSync(f).isDirectory()) { r.writeHead(404).end(); return; } r.writeHead(200, { 'Content-Type': types[extname(f)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }); const font = f.endsWith('.woff2'); if (font) { held++; r.on('close', () => held--); } setTimeout(() => createReadStream(f).pipe(r), font ? slow : 0); }).listen(8791, '127.0.0.1');
const url = live ?? 'http://reelwire.test:8791/reelwire/', args = ['--enable-gpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', ...(live ? [] : ['--host-resolver-rules=MAP reelwire.test 127.0.0.1', '--unsafely-treat-insecure-origin-as-secure=http://reelwire.test:8791'])];
const ctx = await chromium.launchPersistentContext(dir, { channel: 'chrome', headless: true, args, ignoreDefaultArgs: ['--disable-gpu'], viewport: { width: 1440, height: 900 }, acceptDownloads: true });
try {
  const p = ctx.pages()[0], errors = [], bad = [], socks = []; p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text())); p.on('response', r => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`)); p.on('websocket', w => socks.push(w.url()));
  const t = Date.now(); await p.goto(`${url}?debug`); await p.waitForFunction(() => crossOriginIsolated && window.ed && !ed.loading, null, { timeout: 30000 }); await p.waitForTimeout(500); console.log(`ok  opens, several threads allowed (${Date.now() - t} ms)`);
  assert.equal(socks.length, 0, 'contacted the visitor\'s computer without being asked'); console.log('ok  leaves the visitor\'s computer alone until asked');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.drop').click()]); await fc.setFiles(video); await p.waitForFunction(() => ed.length > 0, null, { timeout: 60000 }); await p.waitForTimeout(1500); await p.keyboard.press('Space'); await p.waitForTimeout(1500); assert.ok(await p.evaluate(() => ed.frame) > 20); await p.keyboard.press('Space'); console.log('ok  imports and plays');
  if (server) {
    // Someone quick on a slow network opens a project before the fonts are there. The picture and exports must still use them.
    const look = async ms => {
      slow = ms; const q = await ctx.newPage(); await q.goto(`${url}?debug`, { waitUntil: 'commit' }); // the load event waits for fonts, a person does not
      // A new tab goes on with the last project, which is the one of the tab before.
      await q.waitForFunction(() => window.ed && !ed.loading); await q.evaluate(() => (ed.length ? ed.create() : null)); await q.getByRole('button', { name: 'Open the sample' }).click(); await q.waitForFunction(() => ed.length > 0);
      const small = (q, src) => q.evaluate(async src => { const b = src ? await (await fetch('data:image/png;base64,' + src)).blob() : await ed.work.call('still', 48), i = await createImageBitmap(b, { resizeWidth: 320, resizeHeight: 180 }), g = new OffscreenCanvas(320, 180).getContext('2d'); g.drawImage(i, 0, 0); return [...g.getImageData(0, 0, 320, 180).data]; }, src);
      await q.addStyleTag({ content: '[class*=toast] { display: none !important }' }); const out = await small(q); for (let quiet = 0; quiet < 10; quiet = held ? 0 : quiet + 1) await q.waitForTimeout(100); const screen = await small(q, (await q.locator('.canvas-wrap').screenshot()).toString('base64')); slow = 0; await q.close(); return { out, screen };
    };
    const a = await look(2500), b = await look(0), off = (m, n) => +(m.filter((v, i) => Math.abs(v - n[i]) > 60).length / m.length).toFixed(4), r = { screen: off(a.screen, b.screen), export: off(a.out, b.out) };
    assert.ok(r.screen < 0.005 && r.export < 0.005, `late fonts leave wrong text: ${JSON.stringify(r)}`); console.log('ok  titles use their own font even when fonts arrive late');
  }
  const c = Date.now(); await p.getByRole('tab', { name: 'Captions', exact: true }).click(); await choose(p, 'Language', 'en'); await p.getByRole('button', { name: /^Make captions/ }).click(); await p.waitForFunction(() => { const j = [...ed.jobs.values()].findLast(j => j.kind === 'transcribe'); return j && j.state !== 'running'; }, null, { timeout: 400000 });
  const n = await p.evaluate(() => ed.project.tracks.find(t => t.id === 'captions')?.clips.length ?? 0); assert.ok(n > 3, `${n} captions`); console.log(`ok  makes ${n} captions (${((Date.now() - c) / 1000).toFixed(1)} s with the model download)`); await p.screenshot({ path: join(OUT, 'hosted-captions.png') });
  const name = await p.evaluate(() => ed.project.name); await p.reload(); await p.waitForFunction(() => window.ed && !ed.loading); assert.equal(await p.evaluate(() => ed.project.name), name); assert.ok(await p.evaluate(() => ed.length > 0 && !ed.missing.size && crossOriginIsolated)); console.log('ok  keeps the project after a reload');
  await p.getByRole('button', { name: 'Export' }).first().click(); await p.waitForTimeout(400); const [d] = await Promise.all([p.waitForEvent('download', { timeout: 120000 }), p.locator('[role=dialog] button, dialog button').filter({ hasText: /^Export/ }).last().click()]), out = join(OUT, 'hosted-export.mp4'); await d.saveAs(out); assert.ok(statSync(out).size > 100000); console.log(`ok  exports ${d.suggestedFilename()} (${(statSync(out).size / 1e6).toFixed(1)} MB)`);
  assert.deepEqual([errors, bad], [[], []]); console.log('ok  no errors or missing files');
} finally { await ctx.close(); server?.close(); rmSync(dir, { recursive: true, force: true }); }
