import { expect, test } from 'vitest';
import { Stretch } from '../src/engine/stretch.ts';

const RATE = 48000;
/** A source without an end, made from a formula. */
const source = (f: (i: number) => number) => async (l: Float32Array, r: Float32Array, from: number, n: number) => { for (let i = 0; i < n; i++) l[i] = r[i] = f(from + i); return true; };
async function play(f: (i: number) => number, speed: number, seconds: number, o: { start?: number; piece?: number } = {}) {
  const s = new Stretch(source(f), speed), n = Math.round(seconds * RATE), piece = o.piece ?? n, L = new Float32Array(n);
  for (let a = 0; a < n; a += piece) { const m = Math.min(piece, n - a), l = new Float32Array(m); await s.read(l, new Float32Array(m), (o.start ?? 0) + a, m, 0); L.set(l, a); } return L;
}
const pitch = (b: Float32Array) => { let n = 0; for (let i = 1; i < b.length; i++) if (b[i - 1] < 0 && b[i] >= 0) n++; return (n * RATE) / b.length; };
const rms = (b: Float32Array) => Math.sqrt(b.reduce((s, v) => s + v * v, 0) / b.length);
const tone = (hz: number) => (i: number) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE);

for (const speed of [0.5, 0.8, 1.25, 1.5, 2, 3.7]) test(`a note keeps its pitch and loudness at ${speed}x`, async () => {
  const b = await play(tone(220), speed, 2); expect(Math.abs(pitch(b) - 220)).toBeLessThan(3); expect(rms(b)).toBeGreaterThan(0.33); expect(rms(b)).toBeLessThan(0.37);
  for (let a = 0; a + 2400 < b.length; a += 2400) expect(rms(b.subarray(a, a + 2400)), `a hole at ${(a / RATE).toFixed(2)} s`).toBeGreaterThan(0.25);
});
test('sound stays in step with the picture', async () => {
  // A short beep every second of the source.
  const beeps = (i: number) => (((i % RATE) + RATE) % RATE < 2400 ? tone(880)(i) : 0);
  for (const speed of [0.5, 1.5, 2]) { const b = await play(beeps, speed, 4); for (let k = 1; k * RATE / speed < 3.8 * RATE; k++) { const want = (k * RATE + 1200) / speed; let sum = 0, at = 0; for (let i = Math.round(want - RATE / speed / 2); i < want + RATE / speed / 2; i++) { const e = (b[i] ?? 0) ** 2; sum += e; at += e * i; } expect(Math.abs(at / sum - want) / RATE, `${speed}x, beep ${k}`).toBeLessThan(0.025); } }
});
test('the size of the pieces makes no difference', async () => {
  const f = (i: number) => tone(180)(i) * 0.6 + tone(413)(i) * 0.4, whole = await play(f, 1.4, 1), parts = await play(f, 1.4, 1, { piece: 777 }); expect(parts).toEqual(whole);
});
test('it can start anywhere, also before the clip', async () => {
  const b = await play(tone(220), 1.5, 1, { start: 123456 }); expect(Math.abs(pitch(b) - 220)).toBeLessThan(3);
  const c = await play(i => (i < 0 ? 0 : tone(220)(i)), 1.5, 0.5, { start: -12000 }); expect(rms(c.subarray(0, 8000))).toBeLessThan(0.05); expect(rms(c.subarray(14000))).toBeGreaterThan(0.3);
});
test('silence stays silent', async () => { expect(rms(await play(() => 0, 1.7, 1))).toBe(0); });
