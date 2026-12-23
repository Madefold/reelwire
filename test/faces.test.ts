import { readFileSync } from 'node:fs';
import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { apart, coarse, newShot, stir } from '../src/ui/faces/pictures.ts';
import { modelSize, overlap, planes, readFaces, type Answer } from '../src/ui/faces/yunet.ts';
import { blob, draw, paper, type Paper, type Person } from './person.ts';

const W = 480, H = 256, ROOM: [number, number, number] = [120, 132, 138];
const room = (...who: Person[]) => { const p = paper(W, H, ROOM); for (const q of who) draw(p, q); return p; };

describe('the face model', () => {
  let model: InferenceSession; beforeAll(async () => { env.wasm.numThreads = 1; model = await InferenceSession.create(new Uint8Array(readFileSync('src/ui/faces/yunet.onnx')), { executionProviders: ['wasm'] }); }, 20000);
  const faces = async (p: Paper) => { const a = await model.run({ input: new Tensor('float32', planes(p.px, new Float32Array(p.w * p.h * 3)), [1, 3, p.h, p.w]) }); return readFaces(Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.data as Float32Array])), p.w, p.h); };
  it('finds everybody where they are, whatever the colour of their skin', async () => {
    const f = (await faces(room({ x: 130, y: 110, s: 44 }, { x: 352, y: 118, s: 40, open: 0.8, skin: [150, 104, 78], hair: [24, 20, 20] }))).sort((a, b) => a.x - b.x); expect(f).toHaveLength(2);
    for (const [i, x, y, s] of [[0, 130, 110, 44], [1, 352, 118, 40]] as const) { expect(Math.abs(f[i].x * W - x)).toBeLessThan(8); expect(Math.abs(f[i].y * H - y)).toBeLessThan(s * 0.4); expect(f[i].h * H).toBeGreaterThan(s * 1.4); expect(f[i].h * H).toBeLessThan(s * 2.4); expect(f[i].sure).toBeGreaterThan(0.85); const [ax, ay, bx, by] = f[i].mouth; expect(Math.abs(((ax + bx) / 2) * W - x)).toBeLessThan(6); expect(Math.abs(((ay + by) / 2) * H - (y + 0.53 * s))).toBeLessThan(9); }
  });
  it('finds faces in pictures of other shapes', async () => { const [w, h] = modelSize(1080, 1920, 480), p = paper(w, h, ROOM); draw(p, { x: w * 0.4, y: h * 0.3, s: 50 }); const f = await faces(p); expect(f).toHaveLength(1); expect(f[0].x).toBeCloseTo(0.4, 1); expect(f[0].y).toBeCloseTo(0.3, 1); });
  it('sees nobody in an empty room or in a pattern', async () => { const p = room(); expect(await faces(p)).toEqual([]); for (let i = 0; i < 40; i++) blob(p, (i * 97) % W, (i * 61) % H, 10 + (i % 7) * 6, 12 + (i % 5) * 8, [(i * 53) % 255, (i * 31) % 255, (i * 17) % 255]); expect(await faces(p)).toEqual([]); });
});

describe('reading the answer of the model', () => {
  const empty = (w: number, h: number): Answer => Object.fromEntries([8, 16, 32].flatMap(s => { const n = (w / s) * (h / s); return [[`cls_${s}`, new Float32Array(n)], [`obj_${s}`, new Float32Array(n)], [`bbox_${s}`, new Float32Array(n * 4)], [`kps_${s}`, new Float32Array(n * 10)]]; }));
  const put = (a: Answer, w: number, s: number, c: number, r: number, sure: number, size: number) => { const i = r * (w / s) + c; a[`cls_${s}`][i] = sure; a[`obj_${s}`][i] = sure; a[`bbox_${s}`].set([0.5, 0.5, Math.log(size / s), Math.log(size / s)], i * 4); };
  it('sizes are multiples of 32 and never nothing', () => { expect(modelSize(1920, 1080, 480)).toEqual([480, 256]); expect(modelSize(1080, 1920, 480)).toEqual([256, 480]); expect(modelSize(4000, 100, 480)).toEqual([480, 32]); expect(modelSize(640, 640, 480)).toEqual([480, 480]); });
  it('colours are separate pictures, blue first', () => { expect([...planes(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]), new Float32Array(6))]).toEqual([3, 6, 2, 5, 1, 4]); });
  it('one face is one face, even when several squares saw it', () => {
    const a = empty(320, 160); put(a, 320, 16, 5, 4, 0.9, 60); put(a, 320, 16, 6, 4, 0.95, 60); put(a, 320, 8, 11, 9, 0.8, 58); put(a, 320, 16, 15, 4, 0.7, 60); put(a, 320, 32, 1, 1, 0.4, 90); const f = readFaces(a, 320, 160); expect(f.map(x => x.sure)).toEqual([expect.closeTo(0.95, 5), expect.closeTo(0.7, 5)]); expect(f[0]).toMatchObject({ x: expect.closeTo((6.5 * 16) / 320, 5), y: expect.closeTo((4.5 * 16) / 160, 5), w: expect.closeTo(60 / 320, 5) }); expect(readFaces(a, 320, 160, 0.3)).toHaveLength(3);
  });
  it('measures how much two faces cover each other', () => { const a = { x: 0.5, y: 0.5, w: 0.2, h: 0.2 }; expect(overlap(a, a)).toBeCloseTo(1); expect(overlap(a, { ...a, x: 0.6 })).toBeCloseTo(1 / 3); expect(overlap(a, { ...a, x: 0.8 })).toBe(0); });
});

describe('comparing pictures', () => {
  const seen = (p: Paper) => coarse(p.px, p.w, p.h), talk = { x: 150, y: 110, s: 50 };
  it('knows a new shot from somebody who moves', () => {
    const wide = seen(room(talk)), other = paper(W, H, [40, 44, 60]); draw(other, { x: 330, y: 120, s: 80 }); expect(newShot(wide, seen(other))).toBe(true); expect(newShot(wide, seen(room({ ...talk, x: 162, open: 1 })))).toBe(false); expect(newShot(wide, wide)).toBe(false); expect(apart(wide, wide)).toBe(0);
  });
  it('sees cuts in dark videos, where everything is close together', () => { const night = paper(W, H, [14, 14, 20]), lamp = paper(W, H, [14, 14, 20]); blob(lamp, 200, 100, 220, 160, [70, 60, 40], 0.9); expect(newShot(seen(night), seen(lamp))).toBe(true); });
  /** The mouth of a drawn person, as the worker cuts it out. */
  const mouth = (q: Person, light = 1) => { const p = room(q), out = new Uint8ClampedArray(20 * 14 * 4); for (let y = 0; y < 14; y++) for (let x = 0; x < 20; x++) for (let k = 0; k < 4; k++) out[(y * 20 + x) * 4 + k] = p.px[(Math.round(q.y + 0.53 * q.s + ((y - 6) / 14) * 0.72 * q.s) * W + Math.round(q.x + ((x - 9.5) / 20) * 0.9 * q.s)) * 4 + k] * light; return out; };
  it('sees a mouth that opens, but not a lamp that flickers', () => { const shut = mouth(talk); expect(stir(shut, shut)).toBe(0); expect(stir(shut, mouth(talk, 0.93))).toBeLessThan(0.08); expect(stir(shut, mouth({ ...talk, open: 0.7 }))).toBeGreaterThan(0.2); });
  it('says nothing about a mouth across a cut', () => { const shut = mouth(talk), noise = shut.map((_, i) => (i * 7919) % 255); expect(stir(shut, noise)).toBe(0); });
});
