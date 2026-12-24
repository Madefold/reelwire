// Scrubbing speed, and importing, removing and saving a pack of effects through the interface.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { start } from './lib.mjs';
const [video] = process.argv.slice(2), OUT = process.env.OUT ?? '/tmp', x = await start({ port: 4777 }), { p } = x;
try {
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.drop').click()]); await fc.setFiles(video); await p.waitForFunction(() => ed.length > 0); await p.waitForTimeout(3000);
  const r = await p.locator('[data-testid=ruler]').boundingBox(); await p.evaluate(() => { window.seen = []; const old = ed.view.onevent; ed.view.onevent = e => { if (e.ev === 'frame') window.seen.push(e.frame); old(e); }; });
  await p.mouse.move(r.x + 20, r.y + 12); await p.mouse.down(); const t = Date.now(); for (let i = 0; i < 90; i++) { await p.mouse.move(r.x + 20 + ((i * 37) % 900), r.y + 12); await p.waitForTimeout(45); } const s = (Date.now() - t) / 1000; await p.mouse.up();
  const n = await p.evaluate(() => window.seen.filter((f, i, a) => f !== a[i - 1]).length); console.log(`scrub: ${n} new pictures in ${s.toFixed(1)} s = ${(n / s).toFixed(1)} per second`);

  await p.evaluate(() => { ed.seek(Math.round(ed.length / 2)); ed.split(); }); await p.getByRole('tab', { name: 'Effects', exact: true }).click();
  const [pc] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: 'Import pack' }).click()]); await pc.setFiles('examples/packs/print-shop.json'); await p.waitForFunction(() => ed.project.extensions.length === 3, null, { timeout: 15000 });
  await p.locator('.tiles button', { hasText: 'Two-ink print' }).click(); await p.getByRole('tab', { name: 'Transitions' }).click(); await p.locator('.tiles button', { hasText: 'Blinds' }).click(); await p.waitForTimeout(2000);
  const g = await p.evaluate(() => { const c = ed.project.tracks[0].clips; return { fx: c.map(q => q.effects.map(e => e.type)), tr: c.map(q => q.transition?.type), at: c[1].start }; }); assert.ok(g.fx.flat().includes('two-ink')); assert.ok(g.tr.includes('blinds')); await p.getByRole('tab', { name: 'Media' }).click(); await p.locator('.tiles button', { hasText: 'Graph paper' }).click(); await p.evaluate(at => { ed.select([]); ed.seek(at); }, g.at); await p.waitForTimeout(1200); await p.screenshot({ path: `${OUT}/extend.png` });
  await p.getByRole('tab', { name: 'Effects', exact: true }).click(); await p.locator('.tiles .media', { hasText: 'Two-ink print' }).hover(); await p.getByRole('button', { name: 'Remove Two-ink print' }).click();
  const left = () => p.evaluate(() => [ed.project.extensions.length, ed.project.tracks[0].clips.flatMap(q => q.effects.map(e => e.type)).includes('two-ink')]); assert.deepEqual(await left(), [2, false], 'a custom effect can be removed'); await p.evaluate(() => ed.undo()); assert.deepEqual(await left(), [3, true], 'and comes back with undo');
  const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Save pack' }).click()]), out = join(x.dir, 'pack.json'), bring = async file => { const [c] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: 'Import pack', exact: true }).click()]); await c.setFiles(file); };
  await d.saveAs(out); assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).map(s => s.kind).sort(), ['effect', 'generator', 'transition'], 'a pack has everything the project brought itself'); await p.evaluate(() => { ed.toasts = []; return ed.create(); }); await bring(out); await p.getByText('Added 3 effects').waitFor({ timeout: 15000 });
  await bring('package.json'); await p.getByText('There are no effects in this file. Choose one that was made with "Save pack".').waitFor(); assert.equal(await p.evaluate(() => ed.project.extensions.length), 3);
  assert.deepEqual(x.errors, []); console.log('ok: the example pack imports, compiles and works for effect, transition and background, and can be removed and saved');
} finally { await x.close(); }
