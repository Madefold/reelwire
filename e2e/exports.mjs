// Exports whole videos and checks each result. Real films find faults that test patterns do not. Usage: node e2e/exports.mjs <video> [more videos]
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';
import { start } from './lib.mjs';

const x = await start({ port: 4783 }), { p } = x, probe = (f, what) => execFileSync('ffprobe', ['-v', 'error', ...what, '-of', 'csv=p=0', f]).toString().trim();
try {
  for (const [i, film] of process.argv.slice(2).entries()) {
    await p.evaluate(() => ed.create()); const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.drop').click()]); await fc.setFiles(film); await p.waitForFunction(() => ed.length > 0, null, { timeout: 60000 });
    const t = Date.now(); await p.getByRole('button', { name: 'Export' }).first().click(); const [d] = await Promise.all([p.waitForEvent('download', { timeout: 600000 }), p.locator('[role=dialog] button, dialog button').filter({ hasText: /^Export/ }).last().click()]), took = (Date.now() - t) / 1000, out = join(x.dir, `${i}.mp4`); await d.saveAs(out); await p.keyboard.press('Escape');
    const want = await p.evaluate(() => ({ s: ed.length / ed.project.fps, n: ed.length, sound: ed.project.media[0].hasAudio })), frames = +probe(out, ['-select_streams', 'v', '-count_packets', '-show_entries', 'stream=nb_read_packets']), sound = +probe(out, ['-select_streams', 'a', '-show_entries', 'stream=duration']) || 0;
    assert.equal(frames, want.n, 'pictures'); if (want.sound) assert.ok(Math.abs(sound - want.s) < 0.1, `sound ${sound} s, video ${want.s} s`);
    const broken = spawnSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'null', '-']).stderr.toString(); assert.equal(broken, ''); console.log(`ok  ${basename(film)}  ${want.s.toFixed(1)} s, ${frames} pictures, exported in ${took.toFixed(1)} s`);
  }
  assert.deepEqual(x.errors, []); console.log('ALL EXPORTS COMPLETE');
} finally { await x.close(); }
