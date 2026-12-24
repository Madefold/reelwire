// Tall videos out of wide ones: the frame stays on whoever talks, soft backgrounds, and shorts out of a long talk.
// The people in the film are drawn and the words are given, so nothing is downloaded. Usage: node e2e/shorts.mjs (makes its own media)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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

// --- shorts out of a talk ---------------------------------------------------------------------------------------------
/** A new project with the film and its words, on the Shorts tab. */
const talk = async () => { await fresh('interview.mp4'); await p.evaluate(({ words, duration }) => ed.learn(ed.project.media[0].id, { words, heard: [[0, duration]], language: 'en' }), film); await p.getByRole('tab', { name: 'Shorts' }).click(); };
const drawn = () => p.waitForFunction(() => { const c = [...document.querySelectorAll('.poster canvas')]; return c.length && c.every(x => x.height > 200); }, null, { timeout: 60000 }), card = name => p.getByRole('article', { name }), first = card(/^Why do most people/), idle = () => p.waitForFunction(() => [...ed.jobs.values()].every(j => j.state !== 'running'), null, { timeout: 100000 });
const probe = file => { const r = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,duration', '-show_entries', 'format=duration', '-of', 'json', file])), v = r.streams.find(s => s.width); return { size: [v.width, v.height], codec: v.codec_name, sound: r.streams.some(s => s.codec_name === 'aac'), seconds: Number(r.format.duration) }; }, clock = async c => { const [m, s] = (await c.locator('.poster > i').textContent()).split(':'); return m * 60 + +s; };
/** The colours of a picture in a file, in a small grid. */
const frameOf = (file, at, w = 9, h = 16) => { const d = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']); return Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => [...d.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)])); };

await test('finds the parts that stand on their own, and shows what they will look like', async () => {
  await talk(); assert.deepEqual((await p.locator('.short h4').allTextContents()).sort(), ['How much money does it really make?', 'Why do most people give up after their first ten videos?']); const t = Date.now(); await drawn(); const took = Date.now() - t;
  // The person who talks is in the middle: skin at the height of the face, and a caption with white and green letters below it.
  const [skin, letters] = await first.locator('canvas').evaluate(c => { const g = c.getContext('2d'), at = (x, y, w, h) => { const d = g.getImageData(x * c.width, y * c.height, w * c.width, h * c.height).data, out = []; for (let i = 0; i < d.length; i += 4) out.push([d[i], d[i + 1], d[i + 2]]); return out; }; return [at(0.42, 0.4, 0.16, 0.05), at(0, 0.6, 1, 0.3)]; });
  assert.ok(skin.filter(([r, , b]) => r > b + 40).length > skin.length * 0.7, 'a face in the middle'); assert.ok(letters.some(c => Math.min(...c) > 235), 'white letters'); assert.ok(letters.some(([r, g, b]) => g > 180 && r < 120 && b < 160), 'the spoken word is green'); return `${took} ms`;
});
await test('a click plays that part of the video and stops at its end', async () => {
  const from = await p.evaluate(() => { const w = ed.project.media[0].words; return w.find((x, i) => x.text === 'Why' && w[i + 1].text === 'do').start; }); await first.getByRole('button', { name: 'Play this part' }).click(); await wait(700); const a = await p.evaluate(() => [ed.playing, ed.time(ed.part.from), ed.time(ed.part.to), ed.time()]); assert.ok(a[0]); near(a[1], from, 0.2, 'begins at'); assert.ok(a[3] > a[1] + 0.2 && a[3] < a[1] + 2);
  await first.getByRole('button', { name: 'Pause this part' }).click(); assert.equal(await p.evaluate(() => ed.playing), false); assert.equal(await p.evaluate(() => ed.part), null);
  // The last second of it, and then silence.
  const end = Math.round(a[2] * 30); await p.evaluate(to => ed.playPart(to - 30, to), end); await p.waitForFunction(() => !ed.playing, null, { timeout: 5000 }); near(await p.evaluate(() => ed.frame), end - 1, 1, 'stops at'); await p.keyboard.press('Space'); await wait(400); assert.ok(await p.evaluate(e => ed.playing && ed.frame > e, end), 'playing on does not stop there again'); await p.keyboard.press('Space');
});
await test('Save makes a tall video file with captions, without its pauses', async () => {
  const shown = await clock(first), [d] = await Promise.all([p.waitForEvent('download', { timeout: 100000 }), first.getByRole('button', { name: 'Save' }).click()]); assert.equal(d.suggestedFilename(), 'Why do most people give up after their first ten videos.mp4'); const file = await d.path(), f = probe(file); assert.deepEqual([f.size, f.codec, f.sound], [[1080, 1920], 'h264', true]); near(f.seconds, shown, 0.6, 'length');
  const picture = frameOf(file, 1), face = picture[6][4]; assert.ok(face[0] > face[2] + 30, `a face in the middle ${face}`); await idle(); await wait(100); assert.deepEqual(await toasts(), ['Why do most people give up after their first ten videos.mp4 is in your downloads.']); assert.ok(await first.getByRole('button', { name: 'Saved' }).isVisible());
  await p.getByRole('button', { name: 'Watch', exact: true }).click(); await p.waitForFunction(() => document.querySelector('dialog video')?.videoHeight === 1920); await p.keyboard.press('Escape'); assert.equal(await p.evaluate(() => ed.history.past.length), 1, 'the long video did not change'); return `${f.seconds} s`;
});
await test('Edit opens it as a video of its own, and the way back keeps what was changed', async () => {
  const long = await p.evaluate(() => JSON.stringify(ed.project.tracks)); await first.getByRole('button', { name: 'Edit' }).click(); await p.waitForFunction(() => ed.project.short, null, { timeout: 60000 });
  const s = await p.evaluate(() => ({ size: [ed.project.width, ed.project.height], captions: ed.project.tracks.find(t => t.id === 'captions').clips.length, fits: [...new Set(ed.project.tracks[0].clips.map(c => c.fit))].sort(), files: ed.files.size, missing: ed.missing.size, strips: ed.strips.size })); assert.deepEqual(s.size, [1080, 1920]); assert.ok(s.captions > 8); assert.deepEqual(s.fits, ['blur', 'cover'], 'the landscape is shown whole'); assert.deepEqual([s.files, s.missing, s.strips], [1, 0, 1], 'the file was not read again');
  await p.getByLabel('Project name').fill('Ten bad videos'); await p.keyboard.press('Enter'); await p.getByRole('button', { name: 'Back to interview' }).click(); await p.waitForFunction(() => !ed.project.short); assert.equal(await p.evaluate(() => JSON.stringify(ed.project.tracks)), long, 'the long video stays as it was');
  await card('Ten bad videos').waitFor(); await drawn(); const [d] = await Promise.all([p.waitForEvent('download', { timeout: 100000 }), card('Ten bad videos').getByRole('button', { name: 'Save' }).click()]); assert.equal(d.suggestedFilename(), 'Ten bad videos.mp4'); await idle();
});
await test('other captions and pauses that stay change the pictures and the lengths', async () => {
  await talk(); await drawn(); const other = card(/^How much/), was = await clock(other); await p.getByRole('switch', { name: 'Cut pauses' }).click(); await wait(200); assert.ok((await clock(other)) >= was, 'longer with its pauses'); const long = await clock(other); await p.getByRole('switch', { name: 'Cut pauses' }).click(); assert.ok(long - was >= 1, `${long} and ${was}`);
  await choose(p, 'Captions', ''); await wait(300); await p.waitForFunction(() => { const c = document.querySelector('.poster canvas'), d = c.getContext('2d').getImageData(0, c.height * 0.6, c.width, c.height * 0.3).data; for (let i = 0; i < d.length; i += 4) if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) return false; return true; }, null, { timeout: 20000 }); await choose(p, 'Captions', 'caption-pop');
});
await test('Save all saves one after the other and can be stopped', async () => {
  await talk(); const files = []; p.on('download', d => files.push(d.suggestedFilename())); await p.getByRole('button', { name: 'Save all' }).click(); await wait(300); assert.equal(await p.getByText('Waiting').count(), 1); await p.getByRole('button', { name: 'Stop all' }).click(); await idle(); await wait(600); assert.deepEqual(files, []); assert.deepEqual(await toasts(), []);
  await p.getByRole('button', { name: 'Save all' }).click(); await idle(); await wait(300); assert.equal(files.length, 2); assert.deepEqual(await toasts(), ['2 shorts are in your downloads.']);
});
await test('saving goes on when another project is opened', async () => {
  await talk(); const [d] = await Promise.all([p.waitForEvent('download', { timeout: 100000 }), (async () => { await first.getByRole('button', { name: 'Save' }).click(); await wait(250); await p.evaluate(() => ed.create()); })()]); const f = probe(await d.path()); assert.deepEqual(f.size, [1080, 1920]); const [r, , b] = frameOf(await d.path(), 1)[6][4]; assert.ok(r > b + 30, 'the pictures are in it'); await idle(); await wait(200); assert.equal(await p.evaluate(() => ed.files.size), 0, 'its files are let go');
});
await test('words chosen in the script become a short', async () => {
  await talk(); await p.getByRole('tab', { name: 'Script' }).click(); await p.locator('.words').focus(); await p.keyboard.press('Home'); for (let i = 0; i < 14; i++) await p.keyboard.press('Shift+ArrowRight'); await p.getByRole('button', { name: 'Make a short of these words' }).click(); await p.waitForFunction(() => ed.project.short, null, { timeout: 60000 });
  const said = await p.evaluate(() => [ed.project.width, ed.project.name, ed.project.tracks.find(t => t.id === 'captions').clips.map(c => c.text.content).join(' ')]); assert.equal(said[0], 1080); assert.match(said[2], /^Welcome back to the show/); return said[1];
});
if (x.errors.length) { console.log('errors in the page', [...new Set(x.errors)].slice(0, 6)); process.exitCode = 1; }
await x.close(); done();
