// Checks a hosted copy the way a first visitor meets it. Usage: node e2e/hosted.mjs <video with speech> [https://address/]
// Without an address it serves dist/web from /reelwire/ with no special headers, as GitHub Pages does.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { choose } from './lib.mjs';
import { flags, serve } from './site.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright'), [video, live] = process.argv.slice(2), OUT = process.env.OUT ?? tmpdir(), dir = mkdtempSync(join(tmpdir(), 'reelwire-hosted-'));
const site = live ? null : await serve(8791), url = live ?? site.url, args = ['--enable-gpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', ...(live ? [] : flags(8791))];
const ctx = await chromium.launchPersistentContext(dir, { channel: 'chrome', headless: true, args, ignoreDefaultArgs: ['--disable-gpu'], viewport: { width: 1440, height: 900 }, acceptDownloads: true });
try {
  const p = ctx.pages()[0], errors = [], bad = [], socks = []; p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text())); p.on('response', r => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`)); p.on('websocket', w => socks.push(w.url()));
  const t = Date.now(); await p.goto(`${url}?debug`); await p.waitForFunction(() => crossOriginIsolated && window.ed && !ed.loading, null, { timeout: 30000 }); await p.waitForTimeout(500); console.log(`ok  opens, several threads allowed (${Date.now() - t} ms)`);
  assert.equal(socks.length, 0, 'contacted the visitor\'s computer without being asked'); console.log('ok  leaves the visitor\'s computer alone until asked');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.drop').click()]); await fc.setFiles(video); await p.waitForFunction(() => ed.length > 0, null, { timeout: 60000 }); await p.waitForTimeout(1500); await p.keyboard.press('Space'); await p.waitForTimeout(1500); assert.ok(await p.evaluate(() => ed.frame) > 20); await p.keyboard.press('Space'); console.log('ok  imports and plays');
  if (site) {
    // Someone quick on a slow network opens a project before the fonts are there. The picture and exports must still use them.
    const look = async ms => {
      // Fonts that are already stored in this browser would not be late.
      site.hold = f => (f.endsWith('.woff2') ? ms : 0); await p.evaluate(async () => { for (const k of await caches.keys()) if (k.startsWith('reelwire /')) await caches.delete(k); }); const q = await ctx.newPage(); await q.goto(`${url}?debug`, { waitUntil: 'commit' }); // the load event waits for fonts, a person does not
      // A new tab goes on with the last project, which is the one of the tab before.
      await q.waitForFunction(() => window.ed && !ed.loading); await q.evaluate(() => (ed.length ? ed.create() : null)); await q.getByRole('button', { name: 'Open the sample' }).click(); await q.waitForFunction(() => ed.length > 0);
      const small = (q, src) => q.evaluate(async src => { const b = src ? await (await fetch('data:image/png;base64,' + src)).blob() : await ed.work.call('still', 48), i = await createImageBitmap(b, { resizeWidth: 320, resizeHeight: 180 }), g = new OffscreenCanvas(320, 180).getContext('2d'); g.drawImage(i, 0, 0); return [...g.getImageData(0, 0, 320, 180).data]; }, src);
      await q.addStyleTag({ content: '[class*=toast] { display: none !important }' }); const out = await small(q); for (let quiet = 0; quiet < 10; quiet = site.held ? 0 : quiet + 1) await q.waitForTimeout(100); const screen = await small(q, (await q.locator('.canvas-wrap').screenshot()).toString('base64')); site.hold = () => 0; await q.close(); return { out, screen };
    };
    const a = await look(2500), b = await look(0), off = (m, n) => +(m.filter((v, i) => Math.abs(v - n[i]) > 60).length / m.length).toFixed(4), r = { screen: off(a.screen, b.screen), export: off(a.out, b.out) };
    assert.ok(r.screen < 0.005 && r.export < 0.005, `late fonts leave wrong text: ${JSON.stringify(r)}`); console.log('ok  titles use their own font even when fonts arrive late');
  }
  const c = Date.now(); await p.getByRole('tab', { name: 'Captions', exact: true }).click(); await choose(p, 'Language', 'en'); await p.getByRole('button', { name: /^Make captions/ }).click(); await p.waitForFunction(() => { const j = [...ed.jobs.values()].findLast(j => j.kind === 'transcribe'); return j && j.state !== 'running'; }, null, { timeout: 400000 });
  const n = await p.evaluate(() => ed.project.tracks.find(t => t.id === 'captions')?.clips.length ?? 0); assert.ok(n > 3, `${n} captions`); console.log(`ok  makes ${n} captions (${((Date.now() - c) / 1000).toFixed(1)} s with the model download)`); await p.screenshot({ path: join(OUT, 'hosted-captions.png') });
  const name = await p.evaluate(() => ed.project.name); await p.reload(); await p.waitForFunction(() => window.ed && !ed.loading); assert.equal(await p.evaluate(() => ed.project.name), name); assert.ok(await p.evaluate(() => ed.length > 0 && !ed.missing.size && crossOriginIsolated)); console.log('ok  keeps the project after a reload');
  await p.getByRole('button', { name: 'Export' }).first().click(); await p.waitForTimeout(400); const [d] = await Promise.all([p.waitForEvent('download', { timeout: 120000 }), p.locator('[role=dialog] button, dialog button').filter({ hasText: /^Export/ }).last().click()]), out = join(OUT, 'hosted-export.mp4'); await d.saveAs(out); assert.ok(statSync(out).size > 100000); console.log(`ok  exports ${d.suggestedFilename()} (${(statSync(out).size / 1e6).toFixed(1)} MB)`);
  assert.deepEqual([errors, bad], [[], []]); console.log('ok  no errors or missing files');
  if (site) {
    await p.keyboard.press('Escape'); for (let i = 0; i < 300 && !(await p.evaluate(async () => { for (const k of await caches.keys()) if (k.startsWith('reelwire /') && (await (await caches.open(k)).match(new URL('./', location.href).href))) return true; return false; })); i++) await p.waitForTimeout(100);
    await site.stop(); await ctx.setOffline(true); await p.reload(); await p.waitForFunction(() => window.ed && !ed.loading && ed.length > 0); assert.equal(await p.evaluate(() => fetch('https://huggingface.co/robots.txt', { mode: 'no-cors' }).then(() => 'online', () => 'offline')), 'offline');
    await p.getByRole('tab', { name: 'Captions', exact: true }).click(); await p.getByRole('button', { name: 'More for captions' }).click(); await p.getByRole('menuitem', { name: /^Listen again/ }).click();
    const j = await p.waitForFunction(() => { const j = [...ed.jobs.values()].findLast(j => j.kind === 'transcribe'); return j && j.state !== 'running' && { state: j.state, note: j.result ?? j.note }; }, null, { timeout: 120000 }).then(h => h.jsonValue()); assert.equal(j.state, 'done', j.note); console.log('ok  listens again without a connection');
  }
} finally { await ctx.close(); await site?.stop(); rmSync(dir, { recursive: true, force: true }); }
