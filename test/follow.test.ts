import { describe, expect, it } from 'vitest';
import { applyOps, type Op } from '../src/core/ops.ts';
import { clipEnd, type Project } from '../src/core/types.ts';
import { base, clip, main, run, sane } from './helpers.ts';

/** Three shots of 3 s from the same video, with a caption on each, a title on the second and a song under all of it. */
const film = () => run(base(), { op: 'addClip', id: 'A', media: 'v', in: 0, duration: 3 }, { op: 'addClip', id: 'B', media: 'v', in: 5, duration: 3 }, { op: 'addClip', id: 'C', media: 'v', in: 12, duration: 3 }, { op: 'addClip', id: 'song', media: 'a', at: 0, duration: 9 },
  { op: 'addClip', id: 'T', text: 'Title', at: 4, duration: 1 }, { op: 'addClip', id: 'ding', media: 'a', at: 7, duration: 0.5 },
  { op: 'addCaptions', cues: [{ start: 0.5, end: 2.5, text: 'first shot here', words: ws('first shot here', 0.5) }, { start: 3.5, end: 5.5, text: 'second shot here', words: ws('second shot here', 3.5) }, { start: 6.5, end: 8.5, text: 'third shot here', words: ws('third shot here', 6.5) }] });
const ws = (s: string, from: number) => s.split(' ').map((text, i) => ({ text, start: from + i * 0.5, end: from + (i + 1) * 0.5 }));
const caps = (p: Project) => p.tracks.find(t => t.id === 'captions')?.clips.map(c => [c.text!.content, c.start / p.fps, clipEnd(c) / p.fps]) ?? [];
const step = (p: Project, ...ops: Op[]) => { const q = run(p, { op: 'inStep', ops }); sane(q); return q; };

describe('what sits on a shot goes with it', () => {
  it('when an earlier shot is deleted', () => {
    const p = step(film(), { op: 'deleteClips', clips: ['A'], ripple: true });
    expect(caps(p)).toEqual([['second shot here', 0.5, 2.5], ['third shot here', 3.5, 5.5]]); expect(clip(p, 'T').start / 30).toBe(1); expect(clip(p, 'ding').start / 30).toBe(4); expect(clip(p, 'song').start).toBe(0);
  });
  it('when shots change places', () => {
    const p = step(film(), { op: 'moveClip', clip: 'C', at: 0, insert: true }, { op: 'closeGaps', track: 'main' }); expect(main(p).map(r => r[0])).toEqual(['C', 'A', 'B']);
    expect(caps(p)).toEqual([['third shot here', 0.5, 2.5], ['first shot here', 3.5, 5.5], ['second shot here', 6.5, 8.5]]); expect(clip(p, 'T').start / 30).toBe(7); expect(clip(p, 'ding').start / 30).toBe(1);
  });
  it('when a shot is trimmed, losing only the words that are gone', () => {
    const p = step(film(), { op: 'trimClip', clip: 'B', start: 4, ripple: true }); expect(caps(p)[1]).toEqual(['shot here', 3, 4.5]); expect(caps(p)[2]).toEqual(['third shot here', 5.5, 7.5]); expect(clip(p, 'T').start / 30).toBe(3);
    const q = step(film(), { op: 'trimClip', clip: 'A', end: 0.4, ripple: true }); expect(caps(q).map(c => c[0])).toEqual(['second shot here', 'third shot here']); expect(caps(q)[0][1]).toBeCloseTo(0.9, 1);
  });
  it('when a shot is slowed down', () => { const p = step(film(), { op: 'updateClips', clips: ['B'], set: { speed: 0.5 } }); expect(caps(p)[1]).toEqual(['second shot here', 4, 8]); expect(caps(p)[2]).toEqual(['third shot here', 9.5, 11.5]); expect(clip(p, 'T').start / 30).toBe(5); });
  it('when something is inserted in the middle of a shot', () => {
    const p = step(film(), { op: 'addClip', media: 'i', track: 'main', at: 4.5, duration: 2, insert: 'exact' }); expect(caps(p)[1]).toEqual(['second shot', 3.5, 4.5]); expect(caps(p)[2]).toEqual(['third shot here', 8.5, 10.5]); expect(clip(p, 'ding').start / 30).toBe(9);
  });
  it('but a title over a deleted shot stays, at the join', () => { const p = step(film(), { op: 'deleteClips', clips: ['B'], ripple: true }); expect(clip(p, 'T').start / 30).toBe(3); expect(caps(p).map(c => c[0])).toEqual(['first shot here', 'third shot here']); });
  it('and whatever the same edit moved itself is left alone', () => { const p = step(film(), { op: 'moveClips', moves: [{ clip: 'C', at: 20 }, { clip: 'T', at: 1 }] }); expect(clip(p, 'T').start / 30).toBe(1); expect(caps(p)[2][1]).toBe(20.5); });
  it('without ever refusing or breaking the project', () => {
    let seed = 5; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647; let p = film();
    for (let i = 0; i < 400; i++) {
      const c = p.tracks[0].clips[Math.floor(r() * p.tracks[0].clips.length)]; if (!c) { p = film(); continue; }
      const ops: Op[] = [{ op: 'deleteClips', clips: [c.id], ripple: true }, { op: 'moveClip', clip: c.id, at: r() * 12, insert: true }, { op: 'trimClip', clip: c.id, start: c.start / 30 + r() * 0.4, ripple: true }, { op: 'updateClips', clips: [c.id], set: { speed: 0.5 + r() * 2 } }, { op: 'addClip', media: 'v', in: r() * 10, duration: 1 + r() * 2, track: 'main', at: r() * 8, insert: 'exact' }, { op: 'split', at: r() * 10 }];
      try { p = step(p, ops[Math.floor(r() * ops.length)]); } catch (e) { expect((e as Error).message).toMatch(/No clip to split|must keep part|all its words/); }
    }
  });
  it('returns the ids that were created', () => expect(applyOps(film(), [{ op: 'inStep', ops: [{ op: 'duplicateClips', clips: ['A'] }] }]).created[0]).toHaveLength(1));
});
