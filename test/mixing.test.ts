import { describe, expect, it } from 'vitest';
import { HOP, SIZE, Spectrum, WIDTHS, fourier } from '../src/engine/clean/spectrum.ts';
import { Limiter } from '../src/engine/limiter.ts';
import { noise } from './helpers.ts';

const db = (v: number) => 20 * Math.log10(v), top = (x: ArrayLike<number>) => Array.from(x).reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('the limiter', () => {
  const play = async (x: Float32Array<ArrayBuffer>, sizes: number[], from = 0) => { const y = x.map(v => v * 0.5), l = new Limiter(async (a, n) => [x, y].map(s => { const o = new Float32Array(n); o.set(s.subarray(Math.max(0, a), Math.max(0, a + n))); return o; }) as [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]), out = [new Float32Array(x.length), new Float32Array(x.length)]; for (let at = from, i = 0; at < x.length; i++) { const n = Math.min(sizes[i % sizes.length], x.length - at), got = await l.read(at, n); got.forEach((g, c) => out[c].set(g, at)); at += n; } return out; };
  const quiet = noise(20000).map(v => v * 0.8), loud = noise(20000, 7).map((v, i) => v * (i > 9000 && i < 11000 ? 2.5 : 0.4));
  it('leaves everything alone that is not too loud', async () => { const [l, r] = await play(quiet, [777]); expect(l).toEqual(quiet); expect(r).toEqual(quiet.map(v => v * 0.5)); });
  it('never lets anything over -1 dB, and turns both sides down together', async () => { const [l, r] = await play(loud, [4096]); expect(db(top(l))).toBeLessThanOrEqual(-0.999); expect(top(l.subarray(9000, 11000))).toBeGreaterThan(0.6); for (let i = 0; i < l.length; i += 97) expect(r[i]).toBeCloseTo(l[i] * 0.5, 5); expect(l.subarray(0, 8000)).toEqual(loud.subarray(0, 8000)); });
  it('sounds the same whatever the size of the pieces', async () => { const [a] = await play(loud, [20000]), [b] = await play(loud, [100, 3000, 64, 999]); for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-6) expect([i, b[i]]).toEqual([i, a[i]]); });
  it('starts afresh after a jump', async () => { const [l] = await play(loud, [1000], 12800); expect(l.subarray(12800)).toEqual(loud.subarray(12800)); });
});

describe('sound as frequencies', () => {
  it('is what the plain sum gives', () => {
    const re = noise(SIZE), im = noise(SIZE, 5), [a, b] = fourier(re, im); for (const k of [0, 1, 7, 100, 479, 480, 481, 959]) { let x = 0, y = 0; for (let i = 0; i < SIZE; i++) { const w = (2 * Math.PI * ((i * k) % SIZE)) / SIZE; x += re[i] * Math.cos(w) + im[i] * Math.sin(w); y += im[i] * Math.cos(w) - re[i] * Math.sin(w); } expect(a[k]).toBeCloseTo(x, 6); expect(b[k]).toBeCloseTo(y, 6); }
    const [c, d] = fourier(a, b, -1); for (let i = 0; i < SIZE; i += 13) { expect(c[i] / SIZE).toBeCloseTo(re[i], 6); expect(d[i] / SIZE).toBeCloseTo(im[i], 6); }
  });
  it('comes back as it was when everything is kept', () => {
    const l = noise(HOP * 40), r = noise(HOP * 40, 3), s = new Spectrum(l, r), n = s.count, mix = new Float32Array(5 * n * 96 * 2); for (let t = 0; t < n; t++) for (let k = 0; k < 96; k++) mix[2 * ((2 * n + t) * 96 + k)] = 1; // Only the piece itself, none of its neighbours.
    s.keep(new Float32Array(n * 32).fill(1), mix); const [a, b] = s.sound(); for (let i = 0; i < l.length; i += 7) { expect(a[i]).toBeCloseTo(l[i], 4); expect(b[i]).toBeCloseTo(r[i], 4); }
  });
  it('is silent when nothing is kept, and has the bands the model was trained with', () => {
    const s = new Spectrum(noise(HOP * 4), noise(HOP * 4, 3)); s.keep(new Float32Array(s.count * 32), new Float32Array(5 * s.count * 96 * 2)); expect(top(s.sound()[0])).toBe(0); expect(WIDTHS.length).toBe(32); expect(WIDTHS.reduce((a, b) => a + b, 0)).toBe(HOP + 1); expect(WIDTHS.slice(0, 5)).toEqual([2, 2, 2, 2, 2]); expect(new Spectrum(new Float32Array(HOP), new Float32Array(HOP)).features().bands.length).toBe(2 * 32);
  });
});
