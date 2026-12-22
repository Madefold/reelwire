// Checks a hosted copy the way a first visitor meets it. Usage: node e2e/hosted.mjs <video with speech> [https://address/]
// Without an address it serves dist/web from /reelwire/ with no special headers, as GitHub Pages does.
import assert from 'node:assert/strict';
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright'), [video, live] = process.argv.slice(2), OUT = process.env.OUT ?? tmpdir(), dir = mkdtempSync(join(tmpdir(), 'reelwire-hosted-'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = live ? null : createServer((q, r) => { const path = new URL(q.url, 'http://x').pathname, f = join('dist/web', path.replace(/^\/reelwire\//, '').replace(/^$/, 'index.html')); if (!path.startsWith('/reelwire/') || !existsSync(f) || statSync(f).isDirectory()) { r.writeHead(404).end(); return; } r.writeHead(200, { 'Content-Type': types[extname(f)] ?? 'application/octet-stream' }); createReadStream(f).pipe(r); }).listen(8791, '127.0.0.1');
const url = live ?? 'http://reelwire.test:8791/reelwire/', args = ['--enable-gpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', ...(live ? [] : ['--host-resolver-rules=MAP reelwire.test 127.0.0.1', '--unsafely-treat-insecure-origin-as-secure=http://reelwire.test:8791'])];
const ctx = await chromium.launchPersistentContext(dir, { channel: 'chrome', headless: true, args, ignoreDefaultArgs: ['--disable-gpu'], viewport: { width: 1440, height: 900 }, acceptDownloads: true });
try {
  const p = ctx.pages()[0], errors = [], bad = [], socks = []; p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text())); p.on('response', r => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`)); p.on('websocket', w => socks.push(w.url()));
  const t = Date.now(); await p.goto(`${url}?debug`); await p.waitForFunction(() => crossOriginIsolated && window.ed && !ed.loading, null, { timeout: 30000 }); await p.waitForTimeout(500); console.log(`ok  opens, several threads allowed (${Date.now() - t} ms)`);
  assert.equal(socks.length, 0, 'contacted the visitor\'s computer without being asked'); console.log('ok  leaves the visitor\'s computer alone until asked');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.drop').click()]); await fc.setFiles(video); await p.waitForFunction(() => ed.length > 0, null, { timeout: 60000 }); await p.waitForTimeout(1500); await p.keyboard.press('Space'); await p.waitForTimeout(1500); assert.ok(await p.evaluate(() => ed.frame) > 20); await p.keyboard.press('Space'); console.log('ok  imports and plays');
  const c = Date.now(); await p.getByRole('tab', { name: 'Captions', exact: true }).click(); await p.getByRole('combobox', { name: 'Language' }).selectOption('en'); await p.getByRole('button', { name: /Make captions from speech/ }).click(); await p.waitForFunction(() => { const j = [...ed.jobs.values()].findLast(j => j.kind === 'transcribe'); return j && j.state !== 'running'; }, null, { timeout: 400000 });
  const n = await p.evaluate(() => ed.project.tracks.find(t => t.id === 'captions')?.clips.length ?? 0); assert.ok(n > 3, `${n} captions`); console.log(`ok  makes ${n} captions (${((Date.now() - c) / 1000).toFixed(1)} s with the model download)`); await p.screenshot({ path: join(OUT, 'hosted-captions.png') });
  await p.reload(); await p.waitForFunction(() => window.ed && !ed.loading); assert.ok(await p.evaluate(() => ed.length > 0 && !ed.missing.size && crossOriginIsolated)); console.log('ok  keeps the project after a reload');
  await p.getByRole('button', { name: 'Export' }).first().click(); await p.waitForTimeout(400); const [d] = await Promise.all([p.waitForEvent('download', { timeout: 120000 }), p.locator('[role=dialog] button, dialog button').filter({ hasText: /^Export/ }).last().click()]), out = join(OUT, 'hosted-export.mp4'); await d.saveAs(out); assert.ok(statSync(out).size > 100000); console.log(`ok  exports ${d.suggestedFilename()} (${(statSync(out).size / 1e6).toFixed(1)} MB)`);
  assert.deepEqual([errors, bad], [[], []]); console.log('ok  no errors or missing files');
} finally { await ctx.close(); server?.close(); rmSync(dir, { recursive: true, force: true }); }
