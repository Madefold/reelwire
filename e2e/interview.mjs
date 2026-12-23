// A conversation between two drawn people with computer voices: two cameras, a wide shot and pictures of something else.
// What is said and shown when is written next to the film, so that checks can compare. Used by e2e/media.mjs.
import { spawn } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { blob, draw, paper } from '../test/person.ts';

const W = 640, H = 360, FPS = 15, RATE = 48000, LEVELS = 5;
const ANN = { skin: [224, 178, 150], hair: [96, 52, 30], shirt: [150, 62, 54], voice: 'slt' }, BEN = { skin: [150, 104, 78], hair: [24, 20, 20], shirt: [44, 74, 112], voice: 'rms' };
/** Where they are in each shot: the middle of the head and half its height. */
const SHOTS = { wide: { ann: [150, 152, 46], ben: [492, 160, 48], wall: [116, 128, 134] }, ann: { ann: [226, 150, 84], wall: [134, 128, 116] }, ben: { ben: [424, 156, 88], wall: [92, 108, 122] }, hills: { wall: [150, 186, 214] } };
const SAID = [
  ['wide', 'ann', 'Welcome back to the show. Today I am talking to somebody who makes a video every single day.', 0.5], ['ben', 'ben', 'Thank you. It is good to be here.', 0.7],
  ['wide', 'ann', 'Why do most people give up after their first ten videos?', 0.6], ['ben', 'ben', 'Here is the thing nobody tells you. The first ten videos are always bad. Mine were terrible. I had no light, no plan and a broken microphone.', 0.4], ['hills', 'ben', 'But I learned more from those ten videos than from two years of reading about it.', 0.4], ['ben', 'ben', 'So I made one rule. Every video has to be better in one single way.', 0.8],
  ['ann', 'ann', 'And what happened after that?', 0.6], ['ben', 'ben', 'After ninety days I had twelve thousand people watching. Not because I was talented. Because I did not stop.', 1.4],
  ['wide', 'ann', 'One more question. How much money does it really make?', 0.6], ['wide', 'ben', 'Nobody likes to answer that. In the first year I made forty dollars.', 0.4], ['ben', 'ben', 'In the second year it paid my rent. In the third year I left my job. The number of videos did not change at all, only the number of people who trusted me.', 0.9],
  ['ann', 'ann', 'Forty dollars in a whole year?', 0.5], ['ben', 'ben', 'Forty dollars. I still have the receipt on my wall. It reminds me that slow is not the same as wrong.', 1.2],
  ['wide', 'ann', 'What do you tell somebody who wants to start today?', 0.5], ['ben', 'ben', 'Take your phone, say one true thing, and put it online before you start to hate it.', 0.8], ['ann', 'ann', 'That is great advice. Thank you for coming, and see you next week.', 1],
];

const run = (args, input) => new Promise((ok, no) => { const p = spawn('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: ['pipe', 'pipe', 'inherit'] }), out = []; p.stdout.on('data', d => out.push(d)); p.on('error', no); p.on('close', c => c ? no(new Error(`ffmpeg failed on ${args.at(-1)}`)) : ok(Buffer.concat(out))); p.stdin.on('error', () => {}); if (input) input(p.stdin).catch(no); else p.stdin.end(); });
const speak = async (voice, text) => { const b = await run(['-f', 'lavfi', '-i', `flite=voice=${voice}:text='${text.replace(/[,']/g, m => '\\' + m)}'`, '-ar', String(RATE), '-ac', '1', '-f', 'f32le', '-']); return new Float32Array(b.buffer, b.byteOffset, b.length >> 2); };
const loud = (s, from, to) => { let v = 0; const a = Math.max(0, Math.floor(from)), b = Math.min(s.length, Math.floor(to)); for (let i = a; i < b; i++) v += s[i] * s[i]; return b > a ? Math.sqrt(v / (b - a)) : 0; };

function picture(shot, ann, ben) {
  const s = SHOTS[shot], p = paper(W, H, s.wall);
  if (shot === 'hills') { blob(p, 470, 80, 44, 44, [255, 236, 170], 0.3); blob(p, 180, 420, 380, 220, [70, 120, 84], 0.02); blob(p, 520, 430, 330, 190, [48, 96, 70], 0.02); for (let i = 0; i < 9; i++) blob(p, 60 + i * 66, 285 + (i % 3) * 14, 10, 26, [30, 70, 48], 0.1); return p.px; }
  blob(p, W / 2, -20, 420, 200, s.wall.map(v => Math.min(255, v + 34)), 0.9, 0.8); blob(p, W * 0.51, 330, 80, 26, [90, 66, 48], 0.1); blob(p, W * 0.5, 250, 9, 60, [54, 92, 60], 0.3); blob(p, W * 0.48, 210, 26, 14, [66, 116, 72], 0.4); blob(p, W * 0.53, 226, 24, 12, [66, 116, 72], 0.4);
  for (const [who, look, open] of [['ann', ANN, ann], ['ben', BEN, ben]]) if (s[who]) { const [x, y, size] = s[who]; draw(p, { ...look, x, y, s: size, open: open / LEVELS }); } return p.px;
}

export async function interview(file) {
  const voices = await Promise.all(SAID.map(([, who, text]) => speak(who === 'ann' ? ANN.voice : BEN.voice, text))), lines = []; let t = 0.4;
  // The voices begin and end with silence that would make the lines look longer than they are.
  for (const [i, [shot, who, text, rest]] of SAID.entries()) { const s = voices[i], step = RATE / 100; let a = 0, b = s.length; while (a < b && loud(s, a, a + step) < 0.01) a += step; while (b > a && loud(s, b - step, b) < 0.01) b -= step; const sound = s.subarray(a, b); lines.push({ shot, who, text, from: t, to: t + sound.length / RATE, sound }); t += sound.length / RATE + rest; }
  const end = Math.ceil(t * FPS) / FPS, all = new Float32Array(Math.round(end * RATE)); for (const l of lines) { let top = 0; for (const v of l.sound) top = Math.max(top, Math.abs(v)); const at = Math.round(l.from * RATE); l.sound.forEach((v, i) => { all[at + i] = (v / top) * 0.7; }); }
  // A camera changes a moment before somebody begins.
  const shots = []; for (const l of lines) { const from = shots.length ? Math.round((l.from - 0.2) * FPS) / FPS : 0; if (shots.at(-1)?.shot !== l.shot) { if (shots.length) shots.at(-1).to = from; const x = who => SHOTS[l.shot][who] && SHOTS[l.shot][who][0] / W; shots.push({ shot: l.shot, from, to: end, ann: x('ann'), ben: x('ben') }); } }
  const words = lines.flatMap(l => { const list = l.text.split(' '), size = w => w.length + (/[.?]$/.test(w) ? 6 : /,$/.test(w) ? 3 : 1.5), sum = list.reduce((n, w) => n + size(w), 0) - 5; let at = l.from; return list.map(w => { const long = ((l.to - l.from) * size(w)) / sum, start = at, stop = Math.min(l.to, at + ((l.to - l.from) * (w.length + 0.5)) / sum); at += long; return { text: w, start: +start.toFixed(3), end: +stop.toFixed(3) }; }); });
  const sound = `${file}.f32`; writeFileSync(sound, Buffer.from(all.buffer)); const drawn = new Map(), open = (who, at) => { const l = lines.find(x => x.who === who && at >= x.from && at < x.to); return l ? Math.min(LEVELS, Math.round(loud(all, at * RATE, (at + 1 / FPS) * RATE) * LEVELS * 5)) : 0; };
  try {
    await run(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-', '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', sound, '-vf', 'scale=1280:720:flags=bicubic', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '128k', file], async to => {
      for (let i = 0; i < end * FPS - 1e-6; i++) { const at = i / FPS, s = shots.findLast(x => x.from <= at + 1e-6).shot, key = [s, s === 'ben' ? 0 : open('ann', at), s === 'ann' ? 0 : open('ben', at)]; if (!drawn.has(key.join())) drawn.set(key.join(), Buffer.from(picture(...key).buffer)); if (!to.write(drawn.get(key.join()))) await new Promise(r => to.once('drain', r)); } to.end();
    });
  } finally { rmSync(sound, { force: true }); }
  writeFileSync(file.replace(/\.mp4$/, '.json'), JSON.stringify({ duration: end, words, shots, lines: lines.map(({ sound: _, ...l }) => l) }));
}
