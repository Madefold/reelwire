// How things sound: cuts without clicks, music that makes room for voices, equal loudness, voices without noise, and nothing that is cut off.
// The noise model (9 MB) is downloaded once and kept in e2e/models. Usage: node e2e/sound.mjs (makes its own media)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { add, checks, start } from './lib.mjs';
import { media } from './media.mjs';

const M = await media(), x = await start({ port: Number(process.env.PORT ?? 4781), models: true }), { p } = x, { test, done } = checks(), near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what ?? ''} ${a}, not ${b}`);
const fresh = async (...files) => { await p.evaluate(() => { ed.toasts = []; return ed.create(); }); if (files.length) await add(p, ...files.map(f => join(M, f))); await p.evaluate(() => ed.measured()); };
const toggle = name => p.getByRole('switch', { name }), pick = (...names) => p.evaluate(names => ed.select(ed.project.tracks.flatMap(t => t.clips).filter(c => names.includes(c.name)).map(c => c.id), true), names);
await p.evaluate(() => {
  const rate = 48000;
  window.snd = {
    clip: name => ed.project.tracks.flatMap(t => t.clips).find(c => c.name === name),
    /** The finished mix, as the export has it. */
    mix: (from, to, q = ed.project) => ed.work.call('audition', ed.lean(q), Math.round(from * rate), Math.round((to - from) * rate)),
    /** The project without one of its sounds. */
    without: name => ({ ...ed.project, tracks: ed.project.tracks.map(t => ({ ...t, clips: t.clips.filter(c => c.name !== name) })) }),
    rms: (s, from, to) => { let e = 0; const a = Math.round(from * rate), b = Math.round(to * rate); for (let i = a; i < b; i++) e += s[i] * s[i]; return Math.sqrt(e / (b - a)); }, db: v => 20 * Math.log10(Math.max(1e-9, v)),
    file: async (o = { format: 'wav' }) => { let out; await ed.export(o, async f => { out = f; return 'ok'; }).promise; return out; },
    /** Both sides of an exported WAV file. */
    wav: async () => { const b = await (await snd.file()).arrayBuffer(), v = new DataView(b); let at = 12; while (v.getUint32(at) !== 0x64617461) at += 8 + v.getUint32(at + 4, true); const n = v.getUint32(at + 4, true) / 4; return [0, 1].map(c => Float32Array.from({ length: n }, (_, i) => v.getInt16(at + 8 + i * 4 + c * 2, true) / 32768)); },
    /** What the preview plays, in the pieces in which it asks for it. */
    live: async (from, to) => { const out = [new Float32Array(Math.round((to - from) * rate)), new Float32Array(Math.round((to - from) * rate))]; for (let at = 0, n = 12000; at < out[0].length; at += n, n = 24000) (await ed.view.call('mix', Math.round(from * rate) + at, Math.min(n, out[0].length - at))).forEach((s, c) => out[c].set(s, at)); return out; },
    apart: (a, b) => { let d = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) d = Math.max(d, Math.abs(a[i] - b[i])); return d; },
  };
});
/** What ffmpeg says about the loudness of a file. A file with one channel is played on both sides. */
const loudness = file => Number(spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=framelog=quiet:dualmono=true', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/Integrated loudness:\s+I:\s+(-?[\d.]+)/)[1]);
const exported = async () => { const b = await p.evaluate(async () => { const f = await snd.file(); return new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(f); }); }), out = join(tmpdir(), `reelwire-${process.pid}.wav`); writeFileSync(out, Buffer.from(b, 'base64')); try { return loudness(out); } finally { rmSync(out, { force: true }); } };

await test('a cut makes no click, and a split changes nothing', async () => {
  await fresh('low.wav'); const r = await p.evaluate(async () => {
    const steepest = s => { let d = 0; for (let i = 1; i < s.length; i++) d = Math.max(d, Math.abs(s[i] - s[i - 1])); return +d.toFixed(4); }, [whole] = await snd.mix(0, 9.9); ed.run([{ op: 'split', at: 3.1 }, { op: 'split', at: 6.7 }], 'x'); const [split] = await snd.mix(0, 9.9), [live] = await snd.live(0, 9.9);
    ed.run([{ op: 'cutRanges', ranges: [[1, 1.4], [2, 2.1], [3.5, 3.8], [5, 5.7], [7, 7.2]] }], 'x'); const [cut] = await snd.mix(0, 8.2); return { split: snd.apart(whole, split), live: snd.apart(whole, live), whole: steepest(whole.subarray(4800)), cut: steepest(cut), clips: ed.project.tracks.flatMap(t => t.clips).length, loud: snd.rms(cut, 0, 8.1) / snd.rms(whole, 0, 8.1) };
  });
  assert.ok(r.split < 1e-4 && r.live < 1e-4, `a split changed the sound by ${r.split}`); assert.ok(r.clips >= 7); assert.ok(r.cut < r.whole * 3, `steps of ${r.cut}, the tone itself has ${r.whole}`); near(r.loud, 1, 0.02, 'level'); return r;
});

await test('music added to a talk is offered to step back, and does so while somebody speaks', async () => {
  await fresh('talk.mp4', 'pad.wav'); await p.getByRole('button', { name: 'Turn on' }).click(); assert.equal(await p.evaluate(() => snd.clip('pad.wav').duck), 12);
  const r = await p.evaluate(async () => {
    ed.run([{ op: 'updateClips', clips: [snd.clip('talk.mp4').id], set: { volume: 0.4 } }], 'x'); const [all] = await snd.mix(0, 31), [voice] = await snd.mix(0, 31, snd.without('pad.wav')), music = all.map((v, i) => v - voice[i]), own = snd.rms(music, 28, 31), out = { under: [], after: [], jump: 0 }; let last = NaN;
    for (let t = 0; t < 31; t += 0.05) { const m = snd.db(snd.rms(music, t, t + 0.05) / own); if (snd.db(snd.rms(voice, t, t + 0.05)) > -38) out.under.push(m); if (t > 23.5) out.after.push(m); if (Number.isFinite(last)) out.jump = Math.max(out.jump, Math.abs(m - last)); last = m; }
    return { most: Math.max(...out.under), least: Math.min(...out.under), n: out.under.length, end: out.after.at(-1), jump: out.jump };
  }); near(r.most, -12, 0.6, 'while somebody speaks'); near(r.least, -12, 0.6); near(r.end, 0, 0.1); assert.ok(r.n > 150, `${r.n}`); assert.ok(r.jump < 2.6, `a jump of ${r.jump} dB`); return r;
});
await test('the preview plays what the export writes', async () => { const r = await p.evaluate(async () => { const [l, r] = await snd.wav(), [a, b] = await snd.live(0, l.length / 48000); return [snd.apart(l, a), snd.apart(r, b), l.length]; }); assert.ok(r[0] < 1e-4 && r[1] < 1e-4, `${r}`); });
await test('the switch is only there when somebody speaks in another clip, and says how far down', async () => {
  await pick('talk.mp4'); await toggle('Remove noise').waitFor(); assert.equal(await toggle('Quieter under voices').count(), 0); await pick('pad.wav'); assert.equal(await toggle('Quieter under voices').getAttribute('aria-checked'), 'true'); assert.equal(await p.getByRole('textbox', { name: 'Down to value' }).inputValue(), '25');
  await p.getByRole('textbox', { name: 'Down to value' }).fill('50'); await p.keyboard.press('Enter'); near(await p.evaluate(() => snd.clip('pad.wav').duck), 6, 0.1); await toggle('Quieter under voices').click(); assert.equal(await p.evaluate(() => snd.clip('pad.wav').duck), undefined); assert.equal(await p.getByRole('slider', { name: 'Down to' }).count(), 0);
  await p.keyboard.press('Control+z'); near(await p.evaluate(() => snd.clip('pad.wav').duck), 6, 0.1);
});

await test('"Match volume" brings a soft recording to the loudness of finished videos', async () => {
  await fresh('soft.wav'); const ours = await p.evaluate(() => ed.work.call('loud', snd.clip('soft.wav').mediaId, [[0, 30]])); near(ours, loudness(join(M, 'soft.wav')), 0.2, 'measured');
  await pick('soft.wav'); await p.getByRole('button', { name: 'Match volume', exact: true }).click(); await p.waitForFunction(() => snd.clip('soft.wav').volume !== 1); const after = await exported(); near(after, -16, 0.7, 'exported'); await p.getByRole('button', { name: 'Match volume', exact: true }).click(); await p.getByText('The volume is right already.').waitFor(); return { ours: +ours.toFixed(1), after, volume: await p.evaluate(() => snd.clip('soft.wav').volume) };
});
await test('it makes several clips equally loud, and measures only what is used', async () => {
  await fresh('talk.mp4', 'soft.wav'); await p.evaluate(() => ed.run([{ op: 'split', at: 9, clips: [snd.clip('soft.wav').id] }], 'x')); await pick('talk.mp4', 'soft.wav'); await p.getByRole('button', { name: 'Match volume', exact: true }).click(); await p.waitForFunction(() => snd.clip('soft.wav').volume !== 1);
  const r = await p.evaluate(() => ed.project.tracks.flatMap(t => t.clips).map(c => [c.name, c.volume])); assert.equal(r.length, 3); const of = n => r.filter(q => q[0] === n).map(q => q[1]), [a, b] = of('soft.wav'); assert.equal(a, b, 'both parts of a file stay in step'); near(20 * Math.log10(a / of('talk.mp4')[0]), 18, 1.2, 'difference in dB'); assert.ok(a > 3 && of('talk.mp4')[0] < 1); await p.keyboard.press('Control+z'); assert.deepEqual(await p.evaluate(() => ed.project.tracks.flatMap(t => t.clips).map(c => c.volume)), [1, 1, 1]);
});
await test('sound that is too loud is turned down, not cut off', async () => {
  await fresh('low.wav'); const r = await p.evaluate(async () => { const c = ed.project.tracks.flatMap(t => t.clips)[0]; ed.run([{ op: 'addTrack', kind: 'audio', id: 'two' }, { op: 'addClip', media: c.mediaId, track: 'two', at: 0, volume: 1.5 }, { op: 'updateClips', clips: [c.id], set: { volume: 1.5 } }], 'x'); const [l] = await snd.wav(), part = l.subarray(96000, 144000); let top = 0, a = 0, b = 0, rest = 0; for (const v of l) top = Math.max(top, Math.abs(v)); part.forEach((v, i) => { a += (v * Math.sin((2 * Math.PI * 97 * i) / 48000)) / 24000; b += (v * Math.cos((2 * Math.PI * 97 * i) / 48000)) / 24000; }); part.forEach((v, i) => { rest += (v - a * Math.sin((2 * Math.PI * 97 * i) / 48000) - b * Math.cos((2 * Math.PI * 97 * i) / 48000)) ** 2; }); return { top: +snd.db(top).toFixed(2), other: +(Math.sqrt(rest / 48000) / snd.rms(part, 0, 1)).toFixed(4) }; });
  assert.ok(r.top <= -0.95 && r.top > -2.5, `peaks at ${r.top} dB`); assert.ok(r.other < 0.02, `${r.other} of it is distortion`); return r;
});

const KEY = 'reelwire-models', state = s => p.waitForFunction(s => ed.remover.state === s, s, { timeout: 60000 });
await test('without internet it says why noise cannot be removed, and tries again', async () => {
  // The model that was downloaded another time goes away and comes back, so this does not cost 9 MB every time.
  await p.evaluate(async key => { const c = await caches.open(key); window.kept = []; for (const q of await c.keys()) if (/DeepFilterNet/.test(q.url)) { kept.push([q.url, await (await c.match(q)).arrayBuffer()]); await c.delete(q); } }, KEY); await x.ctx.setOffline(true); await fresh(); await x.ctx.setOffline(false); let asked = 0; await x.ctx.route(/huggingface\.co/, r => { asked++; return r.abort(); });
  await add(p, join(M, 'noisy.wav')); await p.evaluate(() => ed.measured()); await pick('noisy.wav'); await toggle('Remove noise').click(); await p.getByText('The noise remover could not be downloaded.').waitFor({ timeout: 20000 }); assert.ok(asked > 1, `${asked} addresses were tried`); assert.ok(await p.evaluate(async () => (await snd.live(0, 1))[0].some(v => v)), 'the sound still plays');
  await x.ctx.unroute(/huggingface\.co/); await p.evaluate(async key => { const c = await caches.open(key); for (const [u, b] of kept) await c.put(u, new Response(b)); }, KEY); await p.getByRole('button', { name: 'Try again' }).click(); await state('ready'); assert.equal(await p.getByText('could not be downloaded').count(), 0);
  x.errors.splice(0); // Chrome reports the refused downloads.
});
await test('noise goes, the voice stays', async () => {
  const r = await p.evaluate(async () => {
    const c = snd.clip('noisy.wav'), t0 = performance.now(), [clean] = await snd.mix(0, 21), took = performance.now() - t0, [raw] = await snd.mix(0, 21, { ...ed.project, tracks: ed.project.tracks.map(t => ({ ...t, clips: t.clips.map(q => (q.id === c.id ? { ...q, clean: undefined } : q)) })) }), quiet = [], loud = [];
    for (let t = 0.5; t < 20.5; t += 0.1) { const a = snd.db(snd.rms(raw, t, t + 0.1)), b = snd.db(snd.rms(clean, t, t + 0.1)); if (a < -29) quiet.push(a - b); if (a > -17) loud.push(a - b); } const mid = l => l.sort((a, b) => a - b)[l.length >> 1]; return { noise: +mid(quiet).toFixed(1), voice: +mid(loud).toFixed(2), n: [quiet.length, loud.length], took: Math.round(took) };
  }); assert.ok(r.n[0] > 20 && r.n[1] > 20, `${r.n}`); assert.ok(r.noise > 25, `noise is only ${r.noise} dB softer`); assert.ok(r.voice > -0.5 && r.voice < 3, `the voice is ${r.voice} dB softer`); return r;
});
await test('it sounds the same wherever playing starts, and in the export', async () => {
  const r = await p.evaluate(async () => { const [l] = await snd.wav(), t0 = performance.now(), late = (await snd.live(9.3, 14.1))[0], first = performance.now() - t0; await ed.view.call('stop'); const early = (await snd.live(0, 5))[0]; return { late: snd.apart(l.subarray(Math.round(9.3 * 48000)), late), early: snd.apart(l, early), first: Math.round(first) }; }); assert.ok(r.late < 1e-4 && r.early < 1e-4, JSON.stringify(r)); return r;
});
await test('playing starts soon after a jump', async () => { const ms = await p.evaluate(async () => { ed.seek(Math.round(16.2 * 30)); const t = performance.now(); await new Promise(ok => ed.play(true, ok)); const took = performance.now() - t; await new Promise(r => setTimeout(r, 1500)); ed.pause(); return [Math.round(took), ed.frame - Math.round(16.2 * 30)]; }); assert.ok(ms[0] < 1200, `after ${ms[0]} ms`); assert.ok(ms[1] > 25, `only ${ms[1]} pictures in 1.5 s`); return ms; });
await test('half the strength leaves half the noise, and a faster clip is clean too', async () => {
  const r = await p.evaluate(async () => { const id = snd.clip('noisy.wav').id, at = async set => { ed.run([{ op: 'updateClips', clips: [id], set }], 'x'); const [s] = await snd.mix(0, 8); let least = 1; for (let t = 0.3; t < 7; t += 0.1) least = Math.min(least, snd.rms(s, t, t + 0.1)); return snd.db(least); }; return { none: await at({ clean: null }), half: await at({ clean: 0.5 }), all: await at({ clean: 1 }), fast: await at({ speed: 1.5 }) }; });
  near(r.half - r.none, -6, 1.2, 'half'); assert.ok(r.all < r.none - 25, JSON.stringify(r)); assert.ok(r.fast < r.none - 20, JSON.stringify(r)); return r;
});
await test('after a reload the sound is clean again without a click', async () => {
  await p.evaluate(() => ed.save()); await p.reload(); await p.waitForFunction(() => window.ed && !ed.loading); await state('ready'); const r = await p.evaluate(async () => { await ed.measured(); const c = ed.project.tracks.flatMap(t => t.clips)[0]; const s = (await ed.view.call('mix', 48000, 96000))[0]; let least = 1; for (let i = 0; i + 4800 <= s.length; i += 2400) { let e = 0; for (let k = i; k < i + 4800; k++) e += s[k] * s[k]; least = Math.min(least, Math.sqrt(e / 4800)); } return [c.clean, 20 * Math.log10(Math.max(1e-9, least))]; }); assert.equal(r[0], 1); assert.ok(r[1] < -50, `${r[1]} dB`);
});
await test('no errors in the console', async () => assert.deepEqual(x.errors, []));
await x.close(); done();
