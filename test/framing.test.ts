import { describe, expect, it } from 'vitest';
import { sample } from '../src/core/evaluate.ts';
import { aim, divide, follow, followOps, overhang, type Look, type Seen, type Shot } from '../src/core/framing.ts';
import { findClip, type Media } from '../src/core/types.ts';
import { base, run } from './helpers.ts';

/** A tall frame shows a bit less than a third of a wide picture. */
const VIEW = 81 / 256, STEP = 0.2;
const face = (x: number, more: Partial<Look> = {}): Look => ({ x, y: 0.4, w: 0.12, h: 0.3, sure: 0.93, lively: 0.02, ...more });
/** What is seen in `seconds` of video, five times a second. */
const film = (seconds: number, at: (t: number, i: number) => Look[], cuts: number[] = []): Seen[] => Array.from({ length: Math.round(seconds / STEP) }, (_, i) => { const t = Math.round(i * STEP * 1000) / 1000, cut = cuts.find(c => c <= t && c > t - STEP); return { t, faces: at(t, i), ...(cut !== undefined ? { cut } : {}) }; });
const where = (shots: Shot[], t: number) => { const s = shots.findLast(x => x.from <= t)!; return sample(s.path!, t, -1); };
const moves = (s: Shot) => s.path!.filter((k, i, a) => i && k.v !== a[i - 1].v).length;

describe('where the frame looks', () => {
  it('stays still on somebody who sits still, and never shows what is beside the picture', () => {
    for (const [x, c] of [[0.4, 0.4], [0.62, 0.62], [0.05, VIEW / 2], [0.97, 1 - VIEW / 2]]) { const [s, ...more] = aim(film(8, () => [face(x)]), VIEW, 'x', 8); expect(more).toEqual([]); expect(s.path).toEqual([{ t: 0, v: expect.closeTo(c, 5) }]); expect([s.from, s.to]).toEqual([0, 8]); }
  });
  it('does not follow small movements or a face that is found in the wrong place once', () => {
    const [s] = aim(film(20, (t, i) => [face(i === 40 ? 0.8 : 0.5 + 0.02 * Math.sin(t * 2.1) + 0.006 * Math.sin(i * 9))]), VIEW, 'x', 20); expect(moves(s)).toBe(0); expect(s.path![0].v).toBeCloseTo(0.5, 1);
  });
  it('moves once, smoothly, when somebody changes seats, and keeps them in the frame meanwhile', () => {
    const at = (t: number) => (t < 5 ? 0.3 : t > 6 ? 0.62 : 0.3 + 0.32 * (t - 5)), shots = aim(film(12, t => [face(at(t))]), VIEW, 'x', 12), [s] = shots; expect(moves(s)).toBeLessThanOrEqual(3); expect(where(shots, 0)).toBeCloseTo(0.3, 1); expect(where(shots, 11)).toBeCloseTo(0.62, 1);
    for (let t = 0; t < 12; t += 0.04) expect(Math.abs(where(shots, t) - at(t)), `${t}`).toBeLessThan(VIEW / 2 - 0.03); expect(where(shots, 4)).toBe(where(shots, 0)); expect(where(shots, 7.5)).toBe(where(shots, 11));
  });
  it('goes along with somebody who walks', () => {
    const at = (t: number) => 0.2 + 0.05 * t, shots = aim(film(12, t => [face(at(t))]), VIEW, 'x', 12); let last = where(shots, 0);
    for (let t = 0.04; t < 12; t += 0.04) { const v = where(shots, t); expect(Math.abs(v - at(t)), `${t}`).toBeLessThan(VIEW * 0.25); expect(v).toBeGreaterThanOrEqual(last - 1e-9); expect(v - last).toBeLessThan(0.012); last = v; }
  });
  it('jumps exactly where the shot changes', () => {
    const shots = aim(film(9, t => [face(t < 4.1 ? 0.3 : 0.7)], [4.1]), VIEW, 'x', 9); expect(shots.map(s => [s.from, s.to])).toEqual([[0, 4.1], [4.1, 9]]); expect(shots.map(moves)).toEqual([0, 0]); expect(where(shots, 4.09)).toBeCloseTo(0.3); expect(where(shots, 4.1)).toBeCloseTo(0.7);
  });
  it('does not start a move right before a cut', () => { const [a] = aim(film(8, t => [face(t < 4.6 ? 0.4 : t < 5 ? 0.47 : 0.7)], [5]), VIEW, 'x', 8); expect(moves(a)).toBe(0); });
  it('waits for somebody who turns away for a moment', () => { const [s, ...more] = aim(film(10, t => (t > 4 && t < 5 ? [] : [face(0.6)])), VIEW, 'x', 10); expect(more).toEqual([]); expect(moves(s)).toBe(0); });
  it('says so when there is nobody', () => { const shots = aim(film(8, t => (t < 4 ? [] : [face(0.6)]), [4]), VIEW, 'x', 8); expect(shots.map(s => !!s.path)).toEqual([false, true]); expect(aim([], VIEW)).toEqual([]); });
});

describe('who is in the frame', () => {
  const two = (left: (t: number) => number, right: (t: number) => number, a = 0.2, b = 0.8) => film(20, t => [face(a, { lively: left(t) }), face(b, { lively: right(t) })]);
  it('is everyone when they fit', () => { const [s] = aim(two(() => 0.3, () => 0.02, 0.45, 0.55).map(s => ({ ...s, faces: s.faces.map(f => ({ ...f, w: 0.08 })) })), VIEW, 'x', 20); expect(s.path).toEqual([{ t: 0, v: expect.closeTo(0.5, 3) }]); });
  it('is whoever talks', () => { expect(where(aim(two(() => 0.03, () => 0.3), VIEW, 'x', 20), 10)).toBeCloseTo(0.8); expect(where(aim(two(() => 0.3, () => 0.03), VIEW, 'x', 20), 10)).toBeCloseTo(0.2); });
  it('changes with a jump when the other one answers, but not for a short yes', () => {
    const shots = aim(two(t => (t < 8 ? 0.3 : 0.03), t => (t < 8 && !(t > 3 && t < 3.5) ? 0.03 : 0.3)), VIEW, 'x', 20); expect(where(shots, 3.3)).toBeCloseTo(0.2); expect(where(shots, 7)).toBeCloseTo(0.2); expect(where(shots, 9)).toBeCloseTo(0.8);
    for (let t = 6.5; t < 9.5; t += 0.03) expect([0.2, 0.8].some(v => Math.abs(where(shots, t) - v) < 0.01), `${t}`).toBe(true);
  });
  it('is not a poster, a passer-by or the back of a head', () => {
    const shots = aim(film(10, () => [face(0.3), face(0.75, { w: 0.04, h: 0.1, lively: 0.4 }), face(0.9, { sure: 0.62, lively: 0.4, w: 0.2 })]), VIEW, 'x', 10); expect(shots[0].path).toEqual([{ t: 0, v: expect.closeTo(0.3) }]);
  });
});

describe('following a face with clips', () => {
  const wide = (): Media => ({ id: 'v', name: 'talk.mp4', kind: 'video', duration: 60, width: 1920, height: 1080, fps: 30, hasAudio: true, stored: 'v' });
  const tall = (...clips: { in: number; duration: number; speed?: number }[]) => clips.reduce((p, c, i) => run(p, { op: 'addClip', id: `c${i}`, media: 'v', ...c }), { ...run(base(), { op: 'setProject', width: 1080, height: 1920 }), media: [wide()] });
  const main = (p: ReturnType<typeof tall>) => p.tracks[0].clips;
  /** Which place of the picture is in the middle of the frame. */
  const middle = (p: ReturnType<typeof tall>, id: string, frame: number) => { const c = findClip(p, id)!.clip; return 0.5 - sample(c.keyframes.x, frame / p.fps, c.x) * VIEW; };

  it('knows when there is something to choose', () => {
    const p = tall({ in: 0, duration: 5 }), c = main(p)[0]; expect(overhang(p, c)).toEqual({ prop: 'x', view: expect.closeTo(VIEW, 5) }); expect(overhang({ ...p, width: 1920, height: 1080 }, c)).toBeNull();
    const upright = { ...p, width: 1920, height: 1080, media: [{ ...wide(), width: 1080, height: 1920 }] }; expect(overhang(upright, c)?.prop).toBe('y');
  });
  it('sets a place without keyframes when nobody moves', () => {
    const p = tall({ in: 2, duration: 5 }), q = run(p, ...followOps(p, follow(p, main(p), () => film(60, () => [face(0.4)])))), c = main(q)[0]; expect(c).toMatchObject({ fit: 'cover', x: 0.3160, y: 0 }); expect(c.keyframes.x ?? []).toEqual([]); expect(middle(q, 'c0', 30)).toBeCloseTo(0.4, 3);
  });
  it('is right from the first picture of a new shot, at any speed', () => {
    for (const speed of [1, 1.5, 0.7]) for (const cut of [5.1, 5.1333, 6.25]) {
      const p = tall({ in: 3, duration: 5, speed }), q = run(p, ...followOps(p, follow(p, main(p), () => film(60, t => [face(t < cut ? 0.3 : 0.7)], [cut])))), c = main(q)[0]; expect(c.keyframes.x.length).toBeGreaterThan(1);
      for (let f = 0; f < c.duration; f++) { const source = c.in + (f / 30) * c.speed; if (Math.abs(source - cut) > 0.001) expect(middle(q, 'c0', f), `${speed} ${cut} ${f}`).toBeCloseTo(source < cut ? 0.3 : 0.7, 2); }
    }
  });
  it('keeps the place when words were cut out between two clips', () => {
    const p = tall({ in: 2, duration: 4 }, { in: 9, duration: 4 }), q = run(p, ...followOps(p, follow(p, main(p), () => film(60, t => [face(t < 7 ? 0.4 : 0.41)])))), [a, b] = main(q); expect(a.x).toBe(b.x);
  });
  it('does not use what was seen before a cut the clip starts after', () => { const p = tall({ in: 5.15, duration: 3 }), q = run(p, ...followOps(p, follow(p, main(p), () => film(60, t => [face(t < 5.1 ? 0.2 : 0.7)], [5.1])))); expect(main(q)[0].keyframes.x ?? []).toEqual([]); expect(middle(q, 'c0', 0)).toBeCloseTo(0.7, 2); });
  it('leaves clips without a face alone', () => { const p = tall({ in: 2, duration: 4 }); expect(followOps(p, follow(p, main(p), () => film(60, () => [])))).toEqual([]); expect(followOps(p, follow(p, main(p), () => []))).toEqual([]); });
  it('makes clips of shots without a face, which show the whole picture', () => {
    const p = tall({ in: 0, duration: 12 }), c = main(p)[0], parts = follow(p, [c], () => film(60, t => (t >= 4 && t < 8 ? [] : [face(t < 4 ? 0.3 : 0.7)]), [4, 8])).get('c0')!, out = divide(p, c, parts);
    expect(out.map(x => [x.start, x.duration, x.in, x.fit, x.x])).toEqual([[0, 120, 0, 'cover', expect.closeTo(0.2 / VIEW, 3)], [120, 120, 4, 'blur', 0], [240, 120, 8, 'cover', expect.closeTo(-0.2 / VIEW, 3)]]); expect(new Set(out.map(x => x.id)).size).toBe(3); expect(out[0].id).toBe('c0');
  });
  it('does not cut out a shot that is over in a moment', () => { const p = tall({ in: 0, duration: 12 }), c = main(p)[0], out = divide(p, c, follow(p, [c], () => film(60, t => (t >= 4 && t < 4.6 ? [] : [face(0.3)]), [4, 4.6])).get('c0')!); expect(out.map(x => x.fit)).toEqual(['cover']); });
  it('shows all of a clip where nobody is seen', () => { const p = tall({ in: 0, duration: 6 }), c = main(p)[0]; expect(divide(p, c, follow(p, [c], () => film(60, () => [])).get('c0') ?? [])).toMatchObject([{ id: 'c0', fit: 'blur', duration: 180 }]); });
});
