import { GIFEncoder } from 'gifenc';
import { describe, expect, it } from 'vitest';
import { describeProject } from '../src/core/describe.ts';
import { frameOn, movingFrames, usualLength } from '../src/core/moving.ts';
import { applyOp } from '../src/core/ops.ts';
import { emptyProject, type Media } from '../src/core/types.ts';

const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap(p => (typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : p)));
const be = (n: number, size = 4) => Array.from({ length: size }, (_, i) => (n >>> (8 * (size - 1 - i))) & 255), le = (n: number, size = 4) => be(n, size).reverse();
/** A real GIF, one colour in each frame. Delays are in milliseconds. */
const gif = (delays: number[]) => { const g = GIFEncoder(); for (const [i, delay] of delays.entries()) g.writeFrame(new Uint8Array(16).fill(i % 2), 4, 4, { palette: [[255, 0, 0], [0, 0, 255]], delay }); g.finish(); return g.bytes(); };
const chunk = (id: string, data: number[]) => [...be(data.length), ...bytes(id), ...data, 0, 0, 0, 0];
const shown = (num: number, den: number) => chunk('fcTL', [...be(0), ...be(4), ...be(4), ...be(0), ...be(0), ...be(num, 2), ...be(den, 2), 0, 0]);
const png = (...chunks: number[][]) => bytes([0x89], 'PNG\r\n', [0x1a, 0x0a], chunk('IHDR', Array(13).fill(0)), ...chunks, chunk('IEND', []));
const riff = (id: string, data: number[]) => [...bytes(id), ...le(data.length), ...data, ...(data.length % 2 ? [0] : [])];
const webp = (...chunks: number[][]) => bytes('RIFF', le(0), 'WEBP', ...chunks);

describe('how long the frames of a moving picture are shown', () => {
  it('reads GIF files, and shows very short frames as long as browsers do', () => { expect(movingFrames(gif([100, 250, 0, 10, 20]))).toEqual({ type: 'image/gif', times: [0.1, 0.25, 0.1, 0.1, 0.02] }); });
  it('reads PNG files that move', () => { expect(movingFrames(png(chunk('acTL', [...be(3), ...be(0)]), shown(1, 4), chunk('IDAT', [1, 2, 3]), shown(30, 0), chunk('fdAT', [0, 0, 0, 1, 9]), shown(1, 2)))).toEqual({ type: 'image/png', times: [0.25, 0.3, 0.5] }); });
  it('reads WebP files that move, with chunks of an odd size between', () => { expect(movingFrames(webp(riff('VP8X', [2, 0, 0, 0, 3, 0, 0, 3, 0, 0]), riff('EXIF', [1, 2, 3]), riff('ANMF', [...Array(12).fill(0), ...le(40, 3), 0]), riff('ANMF', [...Array(12).fill(0), ...le(70000, 3), 0])))).toEqual({ type: 'image/webp', times: [0.04, 70] }); });
  it('says nothing about pictures that do not move', () => { for (const b of [gif([100]), png(chunk('IDAT', [1])), png(shown(1, 4), chunk('IDAT', [1]), shown(1, 4)), webp(riff('VP8 ', [1, 2, 3])), bytes('not a picture'), new Uint8Array(0)]) expect(movingFrames(b)).toBeNull(); });
  it('reads what is there of a file that was cut off', () => { const g = gif([100, 200, 300]); for (let n = 0; n < g.length; n++) expect(() => movingFrames(g.slice(0, n))).not.toThrow(); expect(movingFrames(g.slice(0, g.length - 20))?.times.length).toBe(2); });
});

describe('the frame that is on', () => {
  const times = [0.1, 0.1, 0.3];
  it('changes when its time is over and starts again at the end', () => { expect([0, 0.09, 0.1, 0.2, 0.49, 0.5, 0.6, 5.05].map(t => frameOn(times, t))).toEqual([0, 0, 1, 2, 2, 0, 1, 0]); });
  it('does not mind small errors of the clock, or a time before the start', () => { expect(frameOn(times, 0.3 - 0.1)).toBe(2); expect(frameOn(times, 0.7999999999)).toBe(2); expect(frameOn(times, -0.1)).toBe(2); });
});

describe('a moving picture in a project', () => {
  const m = (duration: number): Media => ({ id: 'm1', name: 'cat.gif', kind: 'image', duration, width: 100, height: 100, stored: null }), first = (p: ReturnType<typeof emptyProject>) => p.tracks[0].clips[0].duration / p.fps;
  it('is placed for whole rounds, and can be made as long as anybody likes', () => {
    expect([0, 1.5, 2, 3.9, 9].map(d => +usualLength(m(d)).toFixed(3))).toEqual([4, 3, 4, 3.9, 9]);
    const p = applyOp(applyOp(emptyProject(), { op: 'addMedia', media: m(1.5) }).project, { op: 'addClip', media: 'm1' }); expect(first(p.project)).toBe(3);
    expect(first(applyOp(p.project, { op: 'trimClip', clip: p.created[0], end: 60 }).project)).toBe(60);
  });
  it('tells agents that it moves', () => { expect(describeProject(applyOp(emptyProject(), { op: 'addMedia', media: m(1.5) }).project)).toMatch(/image "cat\.gif".*moves, again every 1\.5s/); expect(describeProject(applyOp(emptyProject(), { op: 'addMedia', media: m(0) }).project)).not.toMatch(/moves/); });
});
