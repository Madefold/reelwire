// The video engine under difficult conditions: odd files, a crashing graphics driver, switching projects during an export, fast scrubbing.
// Usage: node e2e/engine.mjs (makes its own media)
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { add, checks, start } from './lib.mjs';
import { media } from './media.mjs';

const M = await media(), dir = mkdtempSync(join(tmpdir(), 'reelwire-engine-')), f = n => join(M, n), x = await start({ port: Number(process.env.PORT ?? 4799) }), { p } = x, { test, done } = checks(), wait = ms => p.waitForTimeout(ms), SHOT = process.env.OUT;
const fresh = () => p.evaluate(() => ed.create()), toasts = () => p.evaluate(() => ed.toasts.map(t => t.text)), clear = () => p.evaluate(() => { ed.toasts = []; ed.emit(); });
/** The average colour of a part of the preview, straight from the engine. */
const colour = (frame, box = [0.45, 0.45, 0.1, 0.1]) => p.evaluate(async ([frame, [x, y, w, h]]) => { const b = await createImageBitmap(await ed.work.call('still', frame)), c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0); const d = g.getImageData(b.width * x, b.height * y, b.width * w, b.height * h).data, s = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (const k of [0, 1, 2]) s[k] += d[i + k]; return s.map(v => Math.round(v / (d.length / 4))); }, [frame, box]);
const pitch = (from, seconds) => p.evaluate(async ([from, n]) => { const [l] = await ed.view.call('audition', ed.project, from * 48000, n * 48000); let k = 0, e = 0; for (let i = 1; i < l.length; i++) { if (l[i - 1] < 0 && l[i] >= 0) k++; e += l[i] * l[i]; } return { hz: Math.round(k / n), rms: +Math.sqrt(e / l.length).toFixed(3) }; }, [from, seconds]);

await test('a picture of 9000 by 5000 pixels shows at its own size', async () => {
  await fresh(); await add(p, f('wide.png')); const m = await p.evaluate(() => ({ media: ed.project.media[0], size: [ed.project.width, ed.project.height] })); assert.equal(m.media.width, 9000); assert.deepEqual(m.size, [1920, 1066]);
  const c = await colour(5); assert.ok(Math.max(...c) > 40, `the picture is black: ${c}`); await p.evaluate(() => ed.run([{ op: 'updateClips', clips: [ed.project.tracks[0].clips[0].id], set: { fit: 'none' } }], 'x')); await wait(300);
  assert.ok(Math.abs((await p.evaluate(() => ed.boxes[0].w)) - 9000 / 1920) < 0.02, 'original size counts the pixels of the file');
});
await test('an SVG drawing becomes a sharp picture', async () => {
  await fresh(); const s = join(dir, 'mark.svg'); writeFileSync(s, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20" fill="#00c040"/></svg>'); await add(p, s);
  const m = await p.evaluate(() => ed.project.media[0]); assert.equal(m.width, 2048); assert.equal(m.height, 1024); const c = await colour(5); assert.ok(c[1] > 170 && c[0] < 30, `${c}`);
});
await test('a picture with the shape of the video reaches the edges at every size', async () => {
  await fresh(); const s = join(dir, 'white.svg'); writeFileSync(s, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="#fff"/></svg>'); await add(p, s);
  const dark = await p.evaluate(async sizes => { const out = {}; for (const fit of ['contain', 'cover']) { ed.run([{ op: 'setProject', width: 1920, height: 1080 }, { op: 'updateClips', clips: [ed.project.tracks[0].clips[0].id], set: { fit } }], 'x'); for (const [w, h] of sizes) { const [b] = await ed.work.call('thumbs', [{ project: ed.project, frame: 5 }], w, h), g = new OffscreenCanvas(w, h).getContext('2d'); g.drawImage(b, 0, 0); const d = g.getImageData(0, 0, w, h).data; let least = 255; for (let i = 0; i < d.length; i += 4) least = Math.min(least, d[i]); if (least < 254) out[`${fit} ${w}x${h}`] = least; } } return out; }, [[1332, 748], [854, 480], [642, 362], [428, 240], [1920, 1080]]);
  assert.deepEqual(dark, {});
});
await test('a GIF or PNG that moves plays in a round, also in an export and after a cut', async () => {
  const is = (c, want, what) => c.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 14, `${what}: ${c}, not ${want}`)), red = [255, 0, 0], green = [0, 255, 0], blue = [0, 0, 255], round = [[2, red], [14, red], [15, green], [29, green], [30, blue], [44, blue], [45, red], [62, green], [89, blue]];
  await fresh(); await add(p, f('signal.gif')); const s = await p.evaluate(() => ({ round: ed.project.media[0].duration, clip: ed.length / ed.project.fps, fps: ed.project.fps })); assert.deepEqual({ ...s, round: +s.round.toFixed(2) }, { round: 1.5, clip: 3, fps: 30 });
  for (const [at, want] of [...round, ...round.toReversed()]) is(await colour(at), want, `frame ${at}`);
  await p.evaluate(() => { ed.seek(20); ed.split(); }); is(await colour(21), green, 'after a cut'); is(await colour(31), blue, 'after a cut'); await p.evaluate(() => ed.undo());
  await p.evaluate(() => ed.run([{ op: 'updateClips', clips: [ed.project.tracks[0].clips[0].id], set: { speed: 0.5 } }], 'x')); assert.equal(await p.evaluate(() => ed.length), 180); is(await colour(29), red, 'at half the speed'); is(await colour(31), green, 'at half the speed'); await p.evaluate(() => ed.undo());
  const seen = await p.evaluate(async () => { let file; await ed.export({ format: 'mp4', height: 360, quality: 'good' }, async f => { file = f; return 'saved'; }).promise; const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(file); await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; }); const out = []; for (const t of [0.25, 0.75, 1.25, 1.75]) { v.currentTime = t; await new Promise(r => { v.onseeked = r; }); const g = new OffscreenCanvas(8, 8).getContext('2d'); g.drawImage(v, 0, 0, 8, 8); const d = g.getImageData(4, 4, 1, 1).data; out.push(['red', 'green', 'blue'][[0, 1, 2].reduce((a, b) => (d[b] > d[a] ? b : a))]); } return out; }); assert.deepEqual(seen, ['red', 'green', 'blue', 'red']);
  await fresh(); await add(p, f('glass.png')); await p.evaluate(() => ed.run([{ op: 'setProject', background: '#ffffff' }], 'x')); for (const [at, want] of [[2, [255, 127, 127]], [20, [127, 255, 127]], [40, [127, 127, 255]], [50, [255, 127, 127]]]) is(await colour(at), want, `glass at ${at}`);
});
await test('files the browser cannot read say what to do', async () => {
  await fresh(); await clear(); const h = join(dir, 'IMG_1.heic'), b = join(dir, 'broken.png'); writeFileSync(h, 'not a photo'); writeFileSync(b, 'not a picture'); await add(p, h, b, f('dts.mka')); const t = (await toasts()).join(' ');
  assert.match(t, /IMG_1\.heic.*Save it as JPG/); assert.match(t, /broken\.png.*damaged/); assert.match(t, /dts\.mka.*DTS.*MP3 or WAV/i); assert.equal(await p.evaluate(() => ed.project.media.length), 0);
});
await test('a video whose sound cannot be played says so', async () => { await fresh(); await clear(); await add(p, f('dts.mkv')); assert.match((await toasts()).join(' '), /no sound here/); assert.equal(await p.evaluate(() => ed.project.media[0].hasAudio), false); });
await test('ProRes video and Dolby sound can be used', async () => {
  await fresh(); await add(p, f('prores.mov'), f('dolby.mkv')); const m = await p.evaluate(() => ed.project.media.map(q => [q.kind, q.hasAudio])); assert.deepEqual(m, [['video', true], ['video', true]]);
  const c = await colour(20, [0, 0, 1, 1]); assert.ok(Math.max(...c) > 60, `ProRes picture is black: ${c}`); const a = await pitch(0.5, 1), b = await pitch(2.5, 1); assert.ok(Math.abs(a.hz - 600) < 12, `${a.hz}`); assert.ok(Math.abs(b.hz - 700) < 12, `${b.hz}`);
});
await test('sound that is only on the right channel has a waveform', async () => { await fresh(); await add(p, f('right.wav')); await p.waitForFunction(() => ed.levels.size, null, { timeout: 10000 }); const top = await p.evaluate(() => Math.max(...[...ed.levels.values()][0])); assert.ok(top > 0.4, `${top}`); return +top.toFixed(2); });
await test('a clip at double speed keeps its pitch, unless told otherwise', async () => {
  await fresh(); await add(p, f('tone441.mp3')); const id = await p.evaluate(() => ed.project.tracks.flatMap(t => t.clips)[0].id), set = s => p.evaluate(([id, s]) => { ed.run([{ op: 'updateClips', clips: [id], set: s }], 'x'); }, [id, s]);
  const one = await pitch(1, 1); await set({ speed: 2 }); const two = await pitch(1, 1); await set({ keepPitch: false }); const three = await pitch(1, 1); assert.ok(Math.abs(two.hz - one.hz) <= 4, `${one.hz} became ${two.hz}`); assert.ok(Math.abs(three.hz - one.hz * 2) <= 6, `${three.hz}`); assert.ok(Math.abs(two.rms - one.rms) < 0.02, `${one.rms} became ${two.rms}`); return [one.hz, two.hz, three.hz];
});
await test('sound dropped on the picture track is imported and heard', async () => {
  await fresh(); await add(p, f('logo.png')); await p.evaluate(() => { ed.toasts = []; }); const buf = [...(await (await import('node:fs/promises')).readFile(f('tone441.mp3')))];
  const r = await p.evaluate(async b => { await ed.addFiles([{ name: 'song.mp3', file: new File([new Uint8Array(b)], 'song.mp3', { type: 'audio/mpeg' }) }], { place: true, at: 1, track: ed.mainId }); return { kinds: ed.project.tracks.filter(t => t.clips.length).map(t => t.kind), bad: ed.toasts.filter(t => t.bad).map(t => t.text) }; }, buf); assert.deepEqual(r, { kinds: ['visual', 'audio'], bad: [] });
});
await test('several files land in the order they were given', async () => {
  await fresh(); await add(p, f('logo.png')); const names = ['a.png', 'b.png', 'c.png'], buf = [...(await (await import('node:fs/promises')).readFile(f('logo.png')))];
  const got = await p.evaluate(async ([b, names]) => { await ed.addFiles(names.map(name => ({ name, file: new File([new Uint8Array(b)], name, { type: 'image/png' }) })), { place: true, at: 4, track: ed.mainId }); return ed.project.tracks[0].clips.map(c => c.name); }, [buf, names]); assert.deepEqual(got, ['logo.png', ...names]);
});
await test('subtitles in the Windows alphabet keep their letters', async () => {
  await fresh(); await add(p, f('clip60.mp4')); const s = join(dir, 'old.srt'); writeFileSync(s, Buffer.from('1\r\n00:00:01,000 --> 00:00:03,000\r\nD\xe9j\xe0 vu, se\xf1or\r\n', 'latin1')); await add(p, s); assert.equal(await p.evaluate(() => ed.project.tracks.find(t => t.id === 'captions').clips[0].text.content), 'Déjà vu, señor');
});
await test('the orange line stays at the same moment when the frame rate changes', async () => { const r = await p.evaluate(() => { ed.seek(ed.project.fps * 10); const a = ed.time(); ed.run([{ op: 'setProject', fps: 60 }], 'x'); const b = ed.time(); ed.undo(); return [a, b, ed.time()]; }); assert.deepEqual(r, [10, 10, 10]); });
await test('dragging the playhead shows pictures quickly, and the exact one at rest', async () => {
  const r = await p.evaluate(async () => {
    const seen = [], old = ed.view.onevent; ed.view.onevent = e => { if (e.ev === 'frame') seen.push([e.frame, e.exact, performance.now()]); old(e); }; const end = ed.length, t0 = performance.now(), at = i => Math.round(end * (0.5 + 0.48 * Math.sin(i / 14)));
    for (let i = 0; i < 160; i++) { ed.seek(at(i)); await new Promise(r => setTimeout(r, 33)); } const moving = seen.length, s = (performance.now() - t0) / 1000; await new Promise(r => setTimeout(r, 1500)); ed.view.onevent = old; return { perSecond: +(moving / s).toFixed(1), last: seen.at(-1).slice(0, 2), want: at(159) };
  }); assert.deepEqual(r.last, [r.want, true], 'the last picture must be exact'); assert.ok(r.perSecond >= 10, `only ${r.perSecond} pictures per second`); return r.perSecond;
});
await test('a click far away shows the exact picture within a second', async () => {
  const r = await p.evaluate(async () => { ed.seek(30); await new Promise(r => setTimeout(r, 1500)); const seen = [], old = ed.view.onevent; ed.view.onevent = e => { if (e.ev === 'frame') seen.push([e.frame, e.exact]); old(e); }; const t = performance.now(); ed.seek(1234); while (!seen.some(s => s[1])) await new Promise(r => setTimeout(r, 10)); const ms = performance.now() - t; ed.view.onevent = old; return { seen, ms: Math.round(ms) }; }); assert.deepEqual(r.seen.at(-1), [1234, true]); assert.ok(r.ms < 1000 && r.seen.length <= 2, JSON.stringify(r)); return r.ms;
});
await test('the preview comes back after the graphics driver restarts', async () => {
  const shot = () => p.evaluate(async () => { const c = document.querySelector('.canvas-wrap canvas'), o = new OffscreenCanvas(64, 36), g = o.getContext('2d'); g.drawImage(c, 0, 0, 64, 36); return [...g.getImageData(0, 0, 64, 36).data].reduce((a, b) => a + b, 0) / (64 * 36 * 4); });
  await p.evaluate(() => ed.seek(300)); await wait(900); const before = await shot(); await p.evaluate(() => ed.view.call('crash', 400)); await wait(1500); const after = await shot(); assert.ok(before > 40 && Math.abs(before - after) < 3, `${before} then ${after}`); assert.deepEqual((await toasts()).filter(t => /graphics/i.test(t)), []);
});
await test('custom effects go out of the picture when the graphics stop again, or for good', async () => {
  const on = () => p.evaluate(() => ed.project.tracks.flatMap(t => t.clips).flatMap(c => c.effects).find(f => f.id === 'own')?.enabled), said = async () => (await toasts()).filter(t => /graphics/i.test(t)).at(-1) ?? '', stop = async (ms, rest) => { await p.evaluate(ms => void ed.view.call('crash', ms), ms); await wait(rest); };
  await p.evaluate(() => { ed.fell = -Infinity; ed.toasts = []; ed.run([{ op: 'defineShader', def: { id: 'own', kind: 'effect', name: 'Own', description: '', params: [], glsl: 'vec4 effect(vec2 uv){return src(uv).brga;}' } }, { op: 'addEffect', clips: [ed.project.tracks.flatMap(t => t.clips).find(c => c.type === 'video').id], type: 'own', id: 'own' }], 'x'); });
  await stop(200, 700); assert.equal(await on(), true, 'one restart can have any reason'); assert.equal(await said(), ''); await stop(200, 700); assert.equal(await on(), false, 'the second one is a sign'); assert.match(await said(), /Custom effects are off now\. Undo turns them on again/);
  await p.evaluate(() => { ed.undo(); ed.fell = -Infinity; }); assert.equal(await on(), true); await stop(6500, 5600); assert.equal(await on(), false, 'and so is one that does not end'); assert.match(await said(), /Custom effects are off now\. Reload the page/); await wait(1500); await p.evaluate(() => { ed.undo(); ed.undo(); ed.fell = -Infinity; ed.toasts = []; });
});
await test('an export goes on when another project is opened', async () => {
  const r = await p.evaluate(async () => {
    let out; const j = ed.export({ format: 'mp4', height: 360, quality: 'draft', from: 0, to: 30 }, async f => { out = f; return 'saved'; }); await new Promise(r => setTimeout(r, 700)); await ed.create(); await j.promise;
    const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(out); await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; }); const light = async t => { v.currentTime = t; await new Promise(r => { v.onseeked = r; }); const c = new OffscreenCanvas(64, 36), g = c.getContext('2d'); g.drawImage(v, 0, 0, 64, 36); return Math.round([...g.getImageData(0, 0, 64, 36).data].reduce((a, b) => a + b, 0) / (64 * 36 * 4)); };
    const ctx = new OfflineAudioContext(2, 48000, 48000), a = await ctx.decodeAudioData(await out.arrayBuffer()), d = a.getChannelData(0).subarray(48000 * 25, 48000 * 27); return { length: Math.round(v.duration), start: await light(1), end: await light(28), loud: +Math.sqrt(d.reduce((s, q) => s + q * q, 0) / d.length).toFixed(2) };
  }); assert.equal(r.length, 30); assert.ok(r.end > 70 && Math.abs(r.start - r.end) < 40, `picture: ${r.start} then ${r.end}`); assert.ok(r.loud > 0.05, `sound: ${r.loud}`); return r;
});
await test('a browser that lacks something says what', async () => {
  const blind = [[() => { navigator.storage.getDirectory = () => Promise.reject(new DOMException('private window', 'SecurityError')); }, 'open Reelwire in a normal window'], [() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('cookies are blocked', 'SecurityError'); } }), 'Allow cookies for this address']];
  for (const [take, says] of blind) { const q = await x.ctx.newPage(); await q.addInitScript(take); await q.goto(x.url); await q.getByRole('heading', { name: 'Reelwire cannot run here' }).waitFor({ timeout: 5000 }); await q.getByText(says).waitFor({ timeout: 1000 }); await q.close(); }
  const c = await x.ctx.newPage(); await c.addInitScript(() => { delete window.VideoEncoder; }); await c.goto(x.url); await c.getByRole('heading', { name: 'Reelwire cannot run here' }).waitFor(); assert.match(await c.locator('main').innerText(), /WebCodecs/); if (SHOT) await c.screenshot({ path: `${SHOT}/unsupported.png` }); await c.getByRole('button', { name: 'Try anyway' }).click(); await c.locator('.library').waitFor(); await c.close();
});
await test('two tabs never share a project', async () => {
  await p.evaluate(async () => { ed.run([{ op: 'addClip', type: 'text', text: 'First tab' }], 'x'); await ed.save(); }); const id = await p.evaluate(() => ed.project.id), c = await x.ctx.newPage(); await c.goto(`${x.url}/?debug`); await c.waitForFunction(() => window.ed && !ed.loading);
  const r = await c.evaluate(() => ({ id: ed.project.id, said: ed.toasts.map(t => t.text) })); assert.notEqual(r.id, id); assert.match(r.said.join(), /open in another tab/); await c.close();
});
await test('no errors in the console', async () => assert.deepEqual(x.errors.filter(e => !/CONTEXT_LOST|context lost/i.test(e)), []));
await x.close(); rmSync(dir, { recursive: true, force: true }); done();
