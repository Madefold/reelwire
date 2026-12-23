// Tall videos out of wide ones: the frame stays on whoever talks, soft backgrounds, and shorts out of a long talk.
// The people in the film are drawn and the words are given, so nothing is downloaded. Usage: node e2e/shorts.mjs (makes its own media)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { add, checks, choose, start } from './lib.mjs';
import { media } from './media.mjs';

const M = await media(), film = JSON.parse(readFileSync(join(M, 'interview.json'), 'utf8')), x = await start({ port: Number(process.env.PORT ?? 4790) }), { p } = x, { test, done } = checks(), wait = ms => p.waitForTimeout(ms);
const TALL = 81 / 256, near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what ?? ''} ${a}, not ${b}`);
/** A new project with these files on the main track. */
const fresh = async (...files) => { await p.evaluate(() => { ed.toasts = []; return ed.create(); }); await add(p, ...files.map(f => join(M, f))); };
const shape = id => choose(p, 'Canvas shape', id), job = kind => p.waitForFunction(k => { const j = [...ed.jobs.values()].findLast(j => j.kind === k); return j && j.state !== 'running'; }, kind, { timeout: 90000 }), toasts = () => p.evaluate(() => ed.toasts.map(t => t.text)), wide = () => p.evaluate(() => ed.select([ed.project.tracks[0].clips[0].id], true));
/** Which part of the picture is in the middle of the frame at these moments, by the numbers of the clip that is shown. */
const middle = times => p.evaluate(([times, view]) => times.map(t => {
  const c = ed.project.tracks[0].clips.find(c => t >= c.start / ed.project.fps - 1e-6 && t < (c.start + c.duration) / ed.project.fps), k = c.keyframes.x ?? [], at = t - c.start / ed.project.fps; if (!k.length) return 0.5 - c.x * view;
  const i = k.findLastIndex(q => q.t <= at + 1e-6); return 0.5 - (i < 0 ? k[0] : k[i]).v * view;
}), [times, TALL]);
/** The colours of a frame in a small grid. */
const small = (seconds, w = 9, h = 16) => p.evaluate(async ([s, w, h]) => { const b = await createImageBitmap(await ed.work.call('still', Math.round(s * ed.project.fps))), g = new OffscreenCanvas(w, h).getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data; return Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => [...d.slice((y * w + x) * 4, (y * w + x) * 4 + 3)])); }, [seconds, w, h]);

await test('"Fill the frame" keeps whoever talks in the picture, from the first frame of every shot', async () => {
  await fresh('interview.mp4'); await shape('9:16'); await p.getByRole('button', { name: 'Fill the frame' }).click(); await wait(300); await wide(); assert.ok(await p.getByText(/^(Looking for faces, \d+%|Almost done)$/).isVisible(), 'it shows how far it is'); const t = Date.now(); await job('faces');
  assert.equal(await p.evaluate(() => ed.project.tracks[0].clips[0].fit), 'cover'); const talk = film.lines.filter(l => l.shot !== 'hills'), shot = t => film.shots.findLast(s => s.from <= t + 1e-6), at = l => shot(l.from + 0.5)[l.who], seen = await middle(talk.flatMap(l => [l.from + 0.6, l.to - 0.3])); talk.forEach((l, i) => { near(seen[i * 2], at(l), 0.03, `"${l.text}" begins at`); near(seen[i * 2 + 1], at(l), 0.03, `"${l.text}" ends at`); });
  // One person alone in a shot is in the middle from its first picture to its last.
  const alone = film.shots.filter(s => (s.ann === undefined) !== (s.ben === undefined)), edges = await middle(alone.flatMap(s => [Math.ceil(s.from * 30 - 0.01) / 30, Math.ceil(s.to * 30 - 0.01) / 30 - 1 / 30])); alone.forEach((s, i) => { near(edges[i * 2], s.ann ?? s.ben, 0.03, `first picture at ${s.from}`); near(edges[i * 2 + 1], s.ann ?? s.ben, 0.03, `last picture before ${s.to}`); });
  assert.deepEqual((await toasts()).filter(t => /face/.test(t)), ['The picture stays on the face now.']); return `${Date.now() - t} ms for ${film.duration} s`;
});
await test('one undo takes the moves back, another one the filled frame', async () => { await p.keyboard.press('Control+z'); assert.deepEqual(await p.evaluate(() => [ed.project.tracks[0].clips[0].fit, ed.project.tracks[0].clips[0].keyframes.x?.length ?? 0]), ['cover', 0]); await p.keyboard.press('Control+z'); assert.equal(await p.evaluate(() => ed.project.tracks[0].clips[0].fit), 'contain'); });
await test('what was seen once is known, so the second time takes no time', async () => { await wide(); await p.getByRole('button', { name: 'Follow the face' }).click(); const t = Date.now(); await job('faces'); assert.ok(Date.now() - t < 1500); assert.ok(await p.evaluate(() => ed.project.tracks[0].clips[0].keyframes.x.length > 10)); });
await test('cancelling changes nothing', async () => {
  await fresh('interview.mp4'); await p.evaluate(() => ed.run([{ op: 'setProject', width: 1080, height: 1920 }], 'x')); await wide(); const was = await p.evaluate(() => JSON.stringify(ed.project.tracks)); await p.getByRole('button', { name: 'Follow the face' }).click(); await wait(700); await p.getByRole('button', { name: 'Cancel' }).click(); await job('faces'); await wait(200);
  assert.equal(await p.evaluate(() => JSON.stringify(ed.project.tracks)), was); assert.deepEqual(await toasts(), []); assert.ok(await p.getByRole('button', { name: 'Follow the face' }).isVisible());
});
await test('says so when nobody is in the picture, and offers nothing when all of it is in view', async () => {
  await fresh('rot90.mp4'); assert.equal(await p.getByRole('button', { name: 'Follow the face' }).count(), 0); await p.evaluate(() => ed.run([{ op: 'setProject', width: 1080, height: 1080 }], 'x')); await wide(); await p.getByRole('button', { name: 'Follow the face' }).click(); await job('faces'); await wait(100); assert.deepEqual(await toasts(), ['No face was found.']); assert.equal(await p.evaluate(() => ed.project.tracks[0].clips[0].fit), 'contain');
});
await test('a blurred background fills what the picture leaves empty', async () => {
  await fresh('interview.mp4'); await p.evaluate(() => ed.run([{ op: 'setProject', width: 1080, height: 1920 }], 'x')); await wide(); const bars = await small(10); assert.ok(bars[1].every(c => Math.max(...c) < 4), 'empty bars at first'); await choose(p, 'Fit', 'blur');
  const soft = await small(10), sum = c => c[0] + c[1] + c[2]; for (const y of [0, 2, 13, 15]) assert.ok(soft[y].every(c => sum(c) > 60), `row ${y} ${soft[y].map(sum)}`); for (const y of [7, 8]) for (let q = 0; q < 9; q++) near(sum(soft[y][q]), sum(bars[y][q]), 12, 'the picture itself is as before');
  // Soft: neighbours in the background are close, while the picture has edges.
  const fine = await small(10, 54, 96), step = rows => Math.max(...rows.flatMap(r => fine[r].slice(1).map((c, i) => Math.abs(sum(c) - sum(fine[r][i]))))); assert.ok(step([4, 10, 16, 80, 90]) < 40, `${step([4, 10, 16, 80, 90])}`); assert.ok(step([44, 48, 52]) > 90);
});
if (x.errors.length) { console.log('errors in the page', [...new Set(x.errors)].slice(0, 6)); process.exitCode = 1; }
await x.close(); done();
