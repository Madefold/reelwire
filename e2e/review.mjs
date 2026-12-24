// The Review panel: what it finds, what Fix does, and how pauses make a video shorter.
// Usage: node e2e/review.mjs (makes its own media)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { add, checks, start } from './lib.mjs';
import { media } from './media.mjs';

const M = await media(), x = await start({ port: Number(process.env.PORT ?? 4794) }), { p } = x, { test, done } = checks(), button = (name, exact = true) => p.getByRole('button', { name, exact });
const fresh = async (...files) => { await p.evaluate(() => { ed.toasts = []; ed.set({ side: 'review', dialog: null }); return ed.create(); }); if (files.length) await add(p, ...files.map(f => (f.startsWith('/') ? f : join(M, f)))); await p.evaluate(() => ed.measured()); };
const found = () => p.locator('.finds li > p').allTextContents(), finds = async (...list) => { try { await p.waitForFunction(list => [...document.querySelectorAll('.finds li > p')].map(n => n.textContent).join('|') === list.join('|'), list, { timeout: 5000 }); } catch { assert.deepEqual(await found(), list); } };
const length = () => p.evaluate(() => ed.length), heading = text => p.getByRole('heading', { name: text, exact: true }).waitFor({ timeout: 5000 });

await test('a good video has nothing to fix, and an empty one says what this is for', async () => {
  await fresh(); await p.getByText('Shows what is easily missed').waitFor(); await fresh('talk.mp4'); await p.evaluate(() => ed.run([{ op: 'matchVolume' }], 'x')).catch(() => {}); await finds('The voice is too loud'); await button('Fix: Match volume').click(); await finds(); await p.getByText('Nothing to fix').first().waitFor();
});

/** A tall video with everything that can go wrong. */
const mess = () => p.evaluate(() => {
  const m = n => ed.project.media.find(x => x.name.startsWith(n)).id; ed.run([{ op: 'deleteClips', clips: ed.project.tracks.flatMap(t => t.clips.map(c => c.id)) }, { op: 'setProject', width: 1080, height: 1920 }], 'Start over');
  ed.run([{ op: 'addClip', track: 'main', media: m('talk'), at: 0, in: 0, out: 8, id: 'a' }, { op: 'addClip', track: 'main', media: m('talk'), at: 8, in: 8.4, out: 8.5, id: 'left' }, { op: 'addClip', track: 'main', media: m('talk'), at: 10, in: 10, out: 20, id: 'b' }, { op: 'addClip', track: 'audio1', media: m('pad'), at: 0, id: 'song' }], 'Place');
  ed.run([{ op: 'addClip', type: 'text', id: 'title', at: 1, duration: 3, text: { content: 'Three days in Goa', size: 12 }, y: 0.4 }, { op: 'addCaptions', cues: [{ start: 0.5, end: 0.9, text: 'Hello and welcome back to the channel' }, { start: 3, end: 5.4, text: 'This is where it all began for us' }, { start: 11, end: 13.6, text: 'This is where it all began for us' }] }], 'Write'); ed.seek(200);
});
const ALL = ['Nothing to see for 1.9 s', 'Only sound for the last 12 s', 'A clip is shown for only 3 frames', '3 clips leave empty bars', 'Text is where TikTok, Reels and Shorts show their buttons', 'A caption goes by too fast', 'Captions say the same line twice', 'The voice is too loud', 'The music is too loud under the voice'];

await test('it finds everything that is wrong, and a time leads there', async () => {
  await fresh('talk.mp4', 'pad.wav'); await mess(); await finds(...ALL); await heading('9 things to look at');
  const row = p.locator('.finds li', { hasText: 'the same line twice' }); assert.deepEqual(await row.locator('.places button').allTextContents(), ['0:03', '0:11']); assert.equal(await row.getByRole('button', { name: /^Fix/ }).count(), 0, 'somebody has to decide which one goes');
  await row.getByRole('button', { name: 'Go to 0:11' }).click(); const now = await p.evaluate(() => ({ frame: ed.frame, text: ed.selection.map(id => ed.project.tracks.flatMap(t => t.clips).find(c => c.id === id).text.content) })); assert.deepEqual(now, { frame: 330, text: ['This is where it all began for us'] });
});
await test('Fix repairs one thing, shows the place, and undo takes it back', async () => {
  await p.locator('.finds li', { hasText: 'Nothing to see' }).getByRole('button', { name: 'Fix: Close the gap' }).press('Enter'); await finds(...ALL.slice(1));
  assert.deepEqual(await p.evaluate(() => [ed.frame, ed.history.past.at(-1).label]), [243, 'Close the gap']); assert.match(await p.evaluate(() => document.activeElement.getAttribute('aria-label')), /^Fix: /, 'the keyboard goes on with the next one'); await p.keyboard.press('Control+z'); await finds(...ALL);
});
await test('Fix all repairs the rest in one step', async () => {
  const steps = await p.evaluate(() => ed.history.past.length); await button('Fix all').click(); await finds('Captions say the same line twice'); await heading('One thing to look at'); await p.waitForFunction(() => ![...ed.jobs.values()].some(j => j.state === 'running'));
  const after = await p.evaluate(() => { const c = Object.fromEntries(ed.project.tracks.flatMap(t => t.clips).map(c => [c.id, c])); return { steps: ed.history.past.length, label: ed.history.past.at(-1).label, left: !!c.left, fit: [c.a.fit, c.b.fit], b: c.b.start, song: c.song.duration, duck: c.song.duck > 5, end: ed.length, y: c.title.y }; });
  assert.deepEqual({ ...after, y: 0 }, { steps: steps + 1, label: 'Fix 8 things', left: false, fit: ['cover', 'cover'], b: 240, song: 540, duck: true, end: 540, y: 0 }); assert.ok(after.y < 0.25);
  // The title really is above the buttons: nothing white is left in the lowest fifth of the picture.
  const white = await p.evaluate(async () => { ed.do([{ op: 'updateTrack', track: 'main', hidden: true }], 'x'); const b = await createImageBitmap(await ed.work.call('still', 45)), c = new OffscreenCanvas(b.width, b.height).getContext('2d'); c.drawImage(b, 0, 0); ed.undo(); const d = c.getImageData(0, 0, b.width, b.height).data; let low = 0; for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x += 3) if (d[(y * b.width + x) * 4] > 200) low = Math.max(low, y / b.height); return low; }); assert.ok(white > 0.4 && white < 0.81, `text down to ${white.toFixed(2)}`); return { text: white.toFixed(2) };
});
await test('the export dialog says when something is left to look at', async () => {
  await p.locator('.top').getByRole('button', { name: 'Export' }).click(); await p.evaluate(() => ed.set({ side: 'adjust' })); const d = p.getByRole('dialog', { name: 'Export' }); await d.getByText('One thing to look at first.').waitFor({ timeout: 5000 }); await d.getByRole('button', { name: 'Open Review' }).click(); await d.waitFor({ state: 'detached' }); await finds('Captions say the same line twice');
});
await test('a soft voice, and a file that has gone', async () => {
  await fresh('soft.wav'); await finds('The voice is too quiet'); await button('Fix: Match volume').click(); await finds(); assert.ok(await p.evaluate(() => ed.project.tracks.flatMap(t => t.clips)[0].volume) > 3);
  await p.evaluate(() => { const [m] = ed.project.media; ed.files.delete(m.id); ed.missing.add(m.id); ed.emit(); }); await finds('"soft.wav" is missing'); const [fc] = await Promise.all([p.waitForEvent('filechooser'), button('Find').click()]); await fc.setFiles(join(M, 'soft.wav')); await finds(); assert.deepEqual(await p.evaluate(() => [ed.project.media.length, ed.missing.size]), [1, 0]);
});

const film = join(x.dir, 'pauses.mp4'); execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-af', "volume=0:enable='between(t,1,2.5)+between(t,3,5)'", '-c:v', 'libx264', '-c:a', 'aac', film]);
const rows = p.locator('.pauses li'), wished = p.getByLabel('New length value'), box = i => rows.nth(i).getByRole('checkbox');
await test('pauses can be heard, kept, and shortened to an exact length', async () => {
  await fresh(film); await button('Shorten 2 pauses').waitFor({ timeout: 5000 }); await p.getByText('Choose the pauses').click(); assert.equal(await rows.count(), 2); const least = Number(await wished.inputValue()); assert.ok(least > 3 && least < 3.5, `${least} s`);
  await rows.first().getByRole('button', { name: 'Hear the cut at 0:01' }).click(); await rows.first().getByRole('button', { name: 'Stop' }).waitFor(); await rows.first().getByRole('button', { name: 'Hear the cut at 0:01' }).waitFor({ timeout: 5000 }); assert.equal(await length(), 180, 'hearing it changes nothing');
  await box(0).uncheck(); await rows.first().getByText('Stays').waitFor(); await button('Shorten one pause').waitFor(); await wished.fill('5'); await wished.press('Enter'); await button('Shorten one pause').click(); assert.equal(await length(), 150);
  assert.equal(await box(0).isChecked(), false, 'what was kept is remembered'); await p.keyboard.press('Control+z'); assert.equal(await length(), 180); await box(0).check(); await button('Shorten 2 pauses').click(); await p.getByText('There are no long pauses to shorten.').waitFor(); return { shortest: (await length()) / 30 };
});
await test('the shorter video exports, with picture and sound of the right length', async () => {
  const [frames, seconds, bytes] = await p.evaluate(async () => { let f; await ed.export({ format: 'mp4', height: 360, quality: 'draft' }, async b => { f = b; return 'ok'; }).promise; const v = document.createElement('video'); v.src = URL.createObjectURL(f); await new Promise(ok => { v.onloadedmetadata = ok; }); return [ed.length, v.duration, f.size]; }); assert.ok(Math.abs(seconds - frames / 30) < 0.1, `${seconds} s for ${frames} frames`); assert.ok(bytes > 10000);
});
await test('no error on the page', async () => assert.deepEqual(x.errors, []));
await x.close(); done();
