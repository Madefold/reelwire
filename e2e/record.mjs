import { add, checks, start } from './lib.mjs';
// Records with a made-up camera, microphone and screen, so it needs no devices and no display.
const FAKE = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], PORT = 4789, is = (ok, why) => { if (!ok) throw new Error(why); };
const { bad, test, done } = checks(); let x = await start({ port: PORT, args: FAKE }), { p } = x;
const button = name => p.getByRole('button', { name, exact: true }), title = () => p.locator('dialog h2').first().textContent(), wait = ms => p.waitForTimeout(ms);
const open = async kind => { await p.evaluate(() => { document.activeElement?.blur(); }); await p.keyboard.press('r'); await p.getByRole('radio', { name: kind }).click(); };
const flip = async (name, on) => { const t = p.getByRole('switch', { name }); if ((await t.getAttribute('aria-checked') === 'true') !== on) await t.click(); };
const begin = async () => { await button('Start').click(); await p.waitForFunction(() => document.querySelector('dialog h2')?.textContent === 'Recording', null, { timeout: 15000 }); };
const stop = async () => { await button('Stop').click(); await p.waitForFunction(() => !document.querySelector('dialog'), null, { timeout: 15000 }); };
const state = () => p.evaluate(() => ({ size: [ed.project.width, ed.project.height, ed.project.fps], media: ed.project.media.map(({ name, kind, duration, width, height, fps, hasAudio }) => ({ name, kind, duration, width, height, fps, hasAudio })), clips: ed.project.tracks.flatMap(t => t.clips.map(c => ({ name: c.name, track: t.id, kind: t.kind, start: c.start, end: c.start + c.duration, effects: c.effects.map(e => e.type) }))), open: localStorage.getItem('reelwire.recording'), toasts: ed.toasts.map(t => t.text) }));
const files = () => p.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('media', { create: true }), n = []; for await (const k of d.keys()) n.push(k); return n.length; });
const fresh = () => p.evaluate(() => ed.create());
const near = (a, b, d) => Math.abs(a - b) <= d;
/** When it is loud, in seconds: the first moment of every beep. */
const beeps = name => p.evaluate(async n => { const m = ed.project.media.find(x => x.name === n); await ed.measured(); const l = ed.levels.get(m.id), out = []; for (let i = 0; i < l.length / 2; i++) if (l[i * 2] > 0.1 && (!out.length || i / 100 - out.at(-1) > 0.3)) out.push(i / 100); return out; }, name);

await test('camera and microphone become one clip', async () => {
  await fresh(); await open('Camera'); await begin(); await wait(3000); is((await p.title()).startsWith('Recording 0:0'), await p.title()); await stop(); const s = await state(), [m] = s.media, [c] = s.clips;
  is(s.media.length === 1 && s.clips.length === 1 && c.kind === 'visual' && c.start === 0, JSON.stringify(s)); is(m.kind === 'video' && m.hasAudio && m.fps === 30 && m.width === 1920 && near(m.duration, 3.1, 0.35), JSON.stringify(m)); is(!s.open && !s.toasts.length, JSON.stringify(s)); is(!(await p.title()).startsWith('Recording'), 'the title of the tab stayed'); return m.duration;
});
await test('its sound has no holes', async () => { const b = await beeps('Camera 1'), gaps = b.slice(1).map((t, i) => t - b[i]); is(b.length >= 5 && gaps.every(g => near(g, 0.5, 0.03)), JSON.stringify(b)); });
await test('one undo takes all of it back', async () => { await p.keyboard.press('Control+z'); const s = await state(); is(!s.media.length && !s.clips.length, JSON.stringify(s)); });
await test('screen, camera, computer sound and voice begin together', async () => {
  await fresh(); await open('Both'); await flip('Computer sound', true); await begin(); await wait(2500); await stop(); const s = await state(), [a, b] = s.clips; is(s.clips.length === 2 && a.name === 'Screen 1' && b.name === 'Camera 1' && a.track !== b.track && a.start === b.start && a.end === b.end && b.effects[0] === 'crop', JSON.stringify(s.clips)); is(s.media.every(m => m.hasAudio) && s.size.join() === '1920,1080,30', JSON.stringify(s)); return s.media.map(m => m.duration);
});
await test('a voice beside the sound of the computer gets its own track', async () => { await fresh(); await open('Screen'); await flip('Computer sound', true); await begin(); await wait(1500); await stop(); const s = await state(); is(s.clips.map(c => `${c.name} ${c.kind} ${c.start}`).join() === 'Screen 1 visual 0,Voice 1 audio 0', JSON.stringify(s.clips)); });
await test('without it the voice is part of the screen, and the next one goes behind', async () => { const was = await state(); await open('Screen'); await flip('Computer sound', false); await begin(); await wait(1200); await stop(); const s = await state(), c = s.clips.find(c => c.name === 'Screen 2'); is(s.media.length === 3 && s.media[2].hasAudio && c.start === was.clips[0].end, JSON.stringify(s)); });
await test('a pause is not in the recording', async () => {
  await fresh(); await open('Camera'); await begin(); await wait(1500); await button('Pause').click(); is(await title() === 'Paused', await title()); const t = await p.getByRole('timer').textContent(); await wait(2500); is(await p.getByRole('timer').textContent() === t, 'the time went on'); await button('Go on').click(); await wait(1500); await stop(); const m = (await state()).media[0]; is(near(m.duration, 3.2, 0.4), `${m.duration}`); return m.duration;
});
await test('a voice over the video starts at the orange line while the video plays', async () => {
  await fresh(); await add(p, 'e2e/media/talk.mp4'); await p.evaluate(() => ed.seek(60)); await open('Voice'); await flip('Play the video while you talk', true); await begin(); await wait(2000); const at = await p.evaluate(() => [ed.playing, ed.frame]); is(at[0] && near(at[1], 120, 24), JSON.stringify(at)); await p.keyboard.press('Space'); await p.waitForFunction(() => !document.querySelector('dialog'));
  const s = await state(), c = s.clips.find(c => c.name === 'Voice 1'); is(c.kind === 'audio' && c.start === 60 && near(c.end, 126, 14), JSON.stringify(s.clips)); is(await p.evaluate(() => !ed.playing && ed.frame === 60), 'the orange line is not back'); return at[1];
});
await test('Escape stops the countdown and leaves nothing behind', async () => { await fresh(); const n = await files(); await open('Camera'); await button('Start').click(); await wait(1200); is(await title() === 'Get ready', await title()); await p.keyboard.press('Escape'); await wait(400); is(await title() === 'Record', await title()); is(await files() === n && !(await state()).open, `${await files()} files`); await p.keyboard.press('Escape'); await wait(200); is(!(await p.locator('dialog').count()), 'the dialog is still open'); });
await test('a recording is only thrown away after a question', async () => {
  const n = await files(); await open('Camera'); await begin(); await wait(800); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await wait(200); is(await title() === 'Recording', 'Escape ended the recording'); await button('Throw away').click(); await button('Cancel').click(); await wait(300); is(await title() === 'Recording', await title());
  await button('Throw away').first().click(); await p.getByRole('dialog', { name: 'Throw this recording away?' }).getByRole('button', { name: 'Throw away' }).click(); await wait(500); const s = await state(); is(!s.media.length && !s.open && await files() === n && !(await p.locator('dialog').count()), JSON.stringify(s));
});

/** A screen that is an odd size, flashes together with a beep, changes its size, and then stands still. */
const paint = () => p.evaluate(() => {
  navigator.mediaDevices.getDisplayMedia = async () => {
    const c = document.createElement('canvas'), g = c.getContext('2d'), ctx = new AudioContext({ sampleRate: 48000 }), out = ctx.createMediaStreamDestination(), osc = ctx.createOscillator(), gain = ctx.createGain(); c.width = 1283; c.height = 721; gain.gain.value = 0; osc.connect(gain).connect(out); osc.start(); window.flashes = 0;
    const draw = on => { g.fillStyle = on ? '#fff' : '#000'; g.fillRect(0, 0, c.width, c.height); }; draw(false);
    window.beat = setInterval(() => { if (window.still) return; gain.gain.setValueAtTime(0.5, ctx.currentTime); gain.gain.setValueAtTime(0, ctx.currentTime + 0.1); if (++window.flashes === 7) { c.width = 800; c.height = 900; } draw(true); setTimeout(() => draw(false), 150); }, 700);
    const s = new MediaStream([...c.captureStream(60).getVideoTracks(), ...out.stream.getAudioTracks()]); window.shared = s; return s;
  };
});
await test('picture and sound are together, whatever the window does', async () => {
  await p.reload(); await p.waitForFunction(() => window.ed && !ed.loading); await fresh(); await paint(); await open('Screen'); await flip('Computer sound', true); await begin(); await wait(5000); await p.evaluate(() => { window.still = true; }); await wait(3000);
  // The button of the browser that ends the sharing.
  await p.evaluate(() => { const t = shared.getVideoTracks()[0]; t.stop(); t.dispatchEvent(new Event('ended')); }); await p.waitForFunction(() => !document.querySelector('dialog'), null, { timeout: 15000 }); const s = await state(), m = s.media.find(m => m.name === 'Screen 1'); is([m.width, m.height].join() === '1284,722' && near(m.duration, 8.2, 0.5), JSON.stringify(s));
  const light = await p.evaluate(async () => { const n = ed.length, out = [], g = new OffscreenCanvas(8, 8).getContext('2d', { willReadFrequently: true }); for (let i = 0; i < n; i += 60) for (const b of await ed.work.call('thumbs', Array.from({ length: Math.min(60, n - i) }, (_, k) => ({ project: ed.project, frame: i + k })), 8, 8)) { g.drawImage(b, 0, 0); out.push(g.getImageData(4, 4, 1, 1).data[1]); } return out; });
  const flashes = light.flatMap((v, i) => (v > 128 && (light[i - 1] ?? 0) <= 128 ? [i / 30] : [])), b = await beeps('Screen 1'), off = flashes.map(t => b.reduce((n, q) => (Math.abs(q - t) < Math.abs(n) ? q - t : n), 9)); is(flashes.length >= 7 && flashes.length === b.length && off.every(o => Math.abs(o) < 0.09), JSON.stringify({ flashes, b })); return off.map(o => Math.round(o * 1000));
});
await test('a recording that was cut off can be brought back', async () => {
  await p.reload(); await p.waitForFunction(() => window.ed && !ed.loading); await fresh(); await open('Both'); await begin(); await wait(5000); await p.goto('about:blank'); await p.goto(`${x.url}/?debug`); await p.waitForFunction(() => window.ed && !ed.loading); await p.getByRole('dialog', { name: 'Bring back your recording?' }).waitFor({ timeout: 5000 }); await button('Bring back').click(); await p.waitForFunction(() => ed.project.media.length === 2, null, { timeout: 10000 });
  await wait(300); const s = await state(); is(s.clips.length === 2 && s.media.every(m => m.duration > 2.5 && m.hasAudio) && !s.open, JSON.stringify(s)); const bytes = await p.evaluate(async () => (await ed.work.call('still', 45)).size); is(bytes > 5000, `${bytes} bytes`); return s.media.map(m => m.duration);
});
await p.screenshot({ path: `${process.env.OUT ?? '.'}/record-back.png` }).catch(() => {});
if (x.errors.length) { bad.push('console'); console.log('  FAIL  console:', [...new Set(x.errors)].slice(0, 5)); } await x.close();

x = await start({ port: PORT, args: ['--use-fake-device-for-media-stream', '--deny-permission-prompts'] }); p = x.p;
await test('a blocked camera says what to do', async () => { await open('Camera'); const box = p.getByRole('alert'); await box.waitFor({ timeout: 5000 }); const t = await box.textContent(); is(/blocked for this page/.test(t) && await button('Start').isDisabled(), t); await p.getByRole('radio', { name: 'Screen' }).click(); await wait(300); return t; });
await x.close(); done();
