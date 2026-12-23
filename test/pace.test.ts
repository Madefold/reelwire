import { describe, expect, it } from 'vitest';
import { Clock, Offset, Places, Tape } from '../src/ui/record/pace.ts';

describe('recording clock', () => {
  it('stands still during a pause', () => {
    const c = new Clock(); expect(c.at(500)).toBeNull(); expect(c.length(500)).toBe(0);
    c.go(1000); expect(c.on).toBe(true); expect(c.at(1500)).toBe(0.5); c.hold(3000); expect(c.on).toBe(false); expect(c.length(9000)).toBe(2);
    c.go(10000); expect(c.at(10250)).toBe(2.25); expect(c.length(11000)).toBe(3);
  });
  it('still knows the moments before a pause, and nothing in it', () => {
    const c = new Clock(); c.go(1000); c.hold(3000); expect(c.at(2990)).toBeCloseTo(1.99); expect(c.at(3000)).toBeNull(); c.go(10000); expect(c.at(2990)).toBeCloseTo(1.99); expect(c.at(5000)).toBeNull();
  });
  it('ignores a second start and a second pause', () => { const c = new Clock(); c.go(0); c.go(1000); expect(c.at(2000)).toBe(2); c.hold(3000); c.hold(4000); expect(c.length(5000)).toBe(3); });
});

describe('clock of a device', () => {
  /** Blocks of 10 ms whose way takes 5 ms, or up to 60 when the computer is busy. */
  const hear = (own: (t: number) => number, seconds: number) => { const o = new Offset(), off: number[] = []; for (let t = 0; t < seconds * 1000; t += 10) off.push(o.at(own(t), 5e6 + t + 5 + (t % 170 === 0 ? 0 : (t * 7) % 55)) - (5e6 + t)); return off; };
  it('finds the moment something was heard', () => { for (const d of hear(t => t + 123, 5).slice(100)) expect(d).toBeCloseTo(5, 6); });
  it('forgets wrong times from the start', () => { for (const d of hear(t => (t < 300 ? t + 200 : t), 6).slice(230)) expect(Math.abs(d - 5)).toBeLessThan(6); });
  it('follows a clock that runs too fast or too slow', () => { for (const k of [0.9999, 1.0001]) for (const d of hear(t => t * k, 1800).slice(100)) expect(Math.abs(d - 5)).toBeLessThan(6); });
});

/** Runs a camera against 30 places a second and says which of its pictures ended up in the video, in order. */
function film(times: number[], end: number, tick = 1 / 60) {
  const p = new Places(30), out: number[] = []; let last = -1, i = 0; const put = (n: number, k: number) => { for (let j = 0; j < n; j++) { out.push(k); p.next++; } };
  for (let t = 0; t <= end + 1e-9; t += tick) { while (i < times.length && times[i] <= t) { const { repeat, use } = p.take(times[i]); put(repeat, last); last = i++; if (use) put(1, last); } put(p.late(t), last); }
  put(p.rest(end), last); return out;
}
const camera = (rate: number, seconds: number, shake = 0) => Array.from({ length: Math.floor(rate * seconds) }, (_, i) => (i + 0.4 + (((i * 7919) % 100) / 100 - 0.5) * shake * 2) / rate);

describe('places for pictures', () => {
  it('shows every picture of a shaky 30 fps camera once', () => { const v = film(camera(30, 10, 0.3), 10); expect(v).toHaveLength(300); expect(new Set(v).size).toBeGreaterThanOrEqual(299); });
  it('takes every second picture of a 60 fps screen', () => { const v = film(camera(60, 10), 10); expect(Math.abs(v.length - 300)).toBeLessThanOrEqual(1); const steps = v.slice(2).map((x, i) => x - v[i + 1]); expect(steps.filter(s => s !== 2).length).toBeLessThanOrEqual(2); });
  it('fills up a slower camera and stays on time', () => { const v = film(camera(24, 10), 10); expect(v).toHaveLength(300); v.forEach((k, i) => expect(Math.abs(camera(24, 10)[k] - i / 30)).toBeLessThan(0.08)); });
  it('keeps the last picture on a screen where nothing moves', () => { const v = film([0.01], 5); expect(v).toHaveLength(150); expect(new Set(v)).toEqual(new Set([0])); });
  it('catches up after a stall', () => { const v = film([...camera(30, 2), ...camera(30, 2).map(t => t + 4)], 6); expect(v).toHaveLength(180); expect(v[120 + 15]).toBeGreaterThan(60); });
});

/** Records blocks of 10 ms from a microphone whose clock is `drift` too fast. */
function tape(seconds: number, drift: number, quiet: (t: number) => boolean) {
  const t = new Tape(48000); let pads = 0, skips = 0, worst = 0;
  for (let i = 0; i < (seconds * 100) / (1 - drift); i++) { const at = 0.003 + (i / 100) * (1 - drift), { pad, skip } = t.fit(at, quiet(at)); if (i) { pads += pad ? 1 : 0; skips += skip ? 1 : 0; } t.length += pad + 480 - skip; worst = Math.max(worst, Math.abs(t.length / 48000 - at - 0.01)); }
  return { pads, skips, worst, length: t.length / 48000 };
}
describe('sound in one piece', () => {
  it('begins exactly where the recording begins', () => { const t = new Tape(48000); expect(t.fit(0.25, false)).toEqual({ pad: 12000, skip: 0 }); });
  it('is never cut for small differences', () => expect(tape(60, 0.0001, () => false)).toMatchObject({ pads: 0, skips: 0 }));
  it('is corrected where it is quiet, so lips and voice stay together', () => { const r = tape(3600, 0.0001, t => t % 3 < 0.1); expect(r.worst).toBeLessThan(0.02); expect(r.skips).toBeGreaterThan(10); expect(r.length).toBeCloseTo(3600, 1); });
  it('is corrected in the end even when it is never quiet', () => expect(tape(3600, -0.0001, () => false).worst).toBeLessThan(0.11));
  it('gets silence when a source sends nothing', () => { const t = new Tape(48000); expect(t.late(0.9)).toBe(0); expect(t.late(2)).toBe(72000); t.length += 72000; expect(t.late(2.1)).toBe(0); expect(t.rest(2)).toBe(24000); });
});
