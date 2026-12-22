import { dither } from '../src/engine/dither.ts';
import { describe, expect, it } from 'vitest';
import { retime, cuesFromWords, fitWords, formatSrt, parseSrt } from '../src/core/captions.ts';
import { describeProject } from '../src/core/describe.ts';
import { evaluate, gainAt, sample, transitionWindow } from '../src/core/evaluate.ts';
import { History } from '../src/core/history.ts';
import { applyOps, type Op } from '../src/core/ops.ts';
import { clipEnd, emptyProject, findClip, projectFrames, type Project } from '../src/core/types.ts';

const base = (): Project => ({ ...emptyProject(), media: [
  { id: 'v', name: 'v.mp4', kind: 'video', duration: 20, width: 1920, height: 1080, fps: 30, hasAudio: true, stored: null },
  { id: 'a', name: 'a.mp3', kind: 'audio', duration: 60, stored: null }, { id: 'i', name: 'i.png', kind: 'image', duration: 0, width: 10, height: 10, stored: null }] });
const run = (p: Project, ...ops: Op[]) => applyOps(p, ops).project;
const main = (p: Project) => p.tracks[0].clips.map(c => [c.id, c.start / p.fps, clipEnd(c) / p.fps, +c.in.toFixed(3)]);
const sane = (p: Project) => { for (const t of p.tracks) t.clips.forEach((c, i) => { expect(c.duration).toBeGreaterThan(0); expect(Number.isInteger(c.start) && Number.isInteger(c.duration)).toBe(true); if (i) expect(c.start).toBeGreaterThanOrEqual(clipEnd(t.clips[i - 1])); const m = p.media.find(x => x.id === c.mediaId); if (m && m.kind !== 'image') expect(c.in + (c.duration / p.fps) * c.speed).toBeLessThanOrEqual(m.duration + 1 / p.fps); }); };

describe('placing clips', () => {
  it('appends to the main track and never overlaps', () => {
    const p = run(base(), { op: 'addClip', id: 'A', media: 'v', in: 2, out: 5 }, { op: 'addClip', id: 'B', media: 'v', in: 10, duration: 4 });
    expect(main(p)).toEqual([['A', 0, 3, 2], ['B', 3, 7, 10]]); sane(p);
  });
  it('limits a clip to the length of its source', () => { const p = run(base(), { op: 'addClip', id: 'A', media: 'v', in: 15, duration: 60 }); expect(main(p)[0][2]).toBe(5); });
  it('puts text above the picture on a free layer', () => { const p = run(base(), { op: 'addClip', media: 'v' }, { op: 'addClip', id: 'T', text: 'Hi', at: 1 }, { op: 'addClip', id: 'U', text: 'Yo', at: 2 }); expect(findClip(p, 'T')!.track.id).not.toBe('main'); expect(findClip(p, 'U')!.track.id).not.toBe(findClip(p, 'T')!.track.id); });
  it('explains an overlap instead of hiding it, and inserts when asked', () => {
    const p = run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 4 }, { op: 'addClip', id: 'B', media: 'v', duration: 4 });
    expect(() => run(p, { op: 'addClip', media: 'i', track: 'main', at: 4, duration: 2 })).toThrow(/overlaps clip "B".*insert:true/);
    const q = run(p, { op: 'addClip', id: 'I', media: 'i', track: 'main', at: 4, duration: 2, insert: true });
    expect(main(q).map(x => x.slice(0, 3))).toEqual([['A', 0, 4], ['I', 4, 6], ['B', 6, 10]]); sane(q);
  });
  it('keeps audio off visual tracks', () => expect(() => run(base(), { op: 'addClip', media: 'a', track: 'main' })).toThrow(/cannot go/));
});

describe('cutting', () => {
  const two = () => run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 10 }, { op: 'addClip', id: 'M', media: 'a', at: 0, duration: 10 }, { op: 'addClip', id: 'T', text: 'x', at: 6, duration: 2 });
  it('splits in place and keeps the source continuous', () => { const p = run(two(), { op: 'split', at: 4, clips: ['A'] }); const [x, y] = p.tracks[0].clips; expect([clipEnd(x), y.start, y.in]).toEqual([120, 120, 4]); sane(p); });
  it('removes ranges from every track and closes the gaps', () => {
    const p = run(two(), { op: 'cutRanges', ranges: [[1, 2], [1.5, 3], [8, 9]] });
    expect(projectFrames(p) / 30).toBe(7);
    expect(main(p).map(x => x.slice(1))).toEqual([[0, 1, 0], [1, 6, 3], [6, 7, 9]]);
    expect(findClip(p, 'T')!.clip.start / 30).toBe(4); sane(p);
  });
  it('ripple-deletes', () => { const p = run(run(two(), { op: 'split', at: 4, clips: ['A'] }), { op: 'deleteClips', clips: ['A'], ripple: true }); expect(main(p)[0].slice(1)).toEqual([0, 6, 4]); });
  it('trims from the left, stops at the source start and at neighbours', () => {
    let p = run(base(), { op: 'addClip', id: 'A', media: 'v', at: 5, in: 2, duration: 5, track: 'main' });
    p = run(p, { op: 'trimClip', clip: 'A', start: 0 }); expect(main(p)[0].slice(1)).toEqual([3, 10, 0]);
    p = run(p, { op: 'addClip', id: 'B', media: 'v', at: 12, track: 'main', duration: 3 }, { op: 'trimClip', clip: 'A', end: 14 }); expect(main(p)[0][2]).toBe(12); sane(p);
  });
  it('slowing a clip makes room for it', () => { const p = run(run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 4 }, { op: 'addClip', id: 'B', media: 'v', duration: 2 }), { op: 'updateClips', clips: ['A'], set: { speed: 0.5 } }); expect(main(p).map(x => x.slice(1, 3))).toEqual([[0, 8], [8, 10]]); sane(p); });
  it('survives a long random editing session', () => {
    let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647; let p = base();
    for (let i = 0; i < 600; i++) {
      const all = p.tracks.flatMap(t => t.clips), c = all[Math.floor(r() * all.length)];
      const ops: Op[] = [{ op: 'addClip', media: r() < 0.5 ? 'v' : 'a', in: r() * 15, duration: 0.2 + r() * 5, at: r() * 30 }, { op: 'split', at: r() * 30 }, { op: 'cutRanges', ranges: [[r() * 30, r() * 30]] },
        ...(c ? [{ op: 'moveClip', clip: c.id, at: r() * 30, insert: r() < 0.5 }, { op: 'trimClip', clip: c.id, start: r() * 30, end: r() * 30, ripple: r() < 0.3 }, { op: 'deleteClips', clips: [c.id], ripple: r() < 0.5 }, { op: 'updateClips', clips: [c.id], set: { speed: 0.25 + r() * 3 } }] as Op[] : [])];
      try { p = run(p, ops[Math.floor(r() * ops.length)]); } catch { /* refused edits must leave the project alone */ }
      sane(p);
    }
  });
});

describe('batches and undo', () => {
  it('changes nothing when one operation fails, and names it', () => { const h = new History(base()); const before = h.project; expect(() => h.run([{ op: 'addClip', media: 'v' }, { op: 'deleteClips', clips: ['nope'] }], 'x')).toThrow(/Operation 2 of 2.*No clip "nope".*Nothing was changed/); expect(h.project).toBe(before); });
  it('undoes an agent batch as one step', () => { const h = new History(base()); h.run([{ op: 'addClip', media: 'v' }], 'mine'); const mid = h.project; h.run([{ op: 'split', at: 1 }, { op: 'split', at: 2 }], 'cuts', 'Claude Code'); expect(h.undo()!.by).toBe('Claude Code'); expect(h.project).toBe(mid); h.redo(); expect(h.project.tracks[0].clips.length).toBe(3); });
  it('rejects bad values with a useful message', () => { const p = run(base(), { op: 'addClip', id: 'A', media: 'v' }); expect(() => run(p, { op: 'addEffect', clips: ['A'], type: 'blurr' })).toThrow(/Available: color, blur/); expect(() => run(p, { op: 'addEffect', clips: ['A'], type: 'blur', params: { amount: 9 } })).toThrow(/between 0 and 1/); });
});

describe('what is on screen', () => {
  const p = run(base(), { op: 'addClip', id: 'A', media: 'v', in: 1, duration: 4 }, { op: 'addClip', id: 'B', media: 'v', in: 8, duration: 4 }, { op: 'setTransition', clip: 'B', type: 'dissolve', duration: 1 });
  it('runs a transition centred on the cut without moving clips', () => {
    expect(transitionWindow(p, ...(p.tracks[0].clips as [any, any]))).toEqual([105, 135]);
    expect(evaluate(p, 104)[0].kind).toBe('layer'); const t = evaluate(p, 120)[0]; expect(t.kind).toBe('transition');
    if (t.kind === 'transition') { expect(t.from!.sourceTime).toBeCloseTo(5); expect(t.to.sourceTime).toBeCloseTo(8); expect(t.progress).toBeCloseTo(0.5, 1); }
    expect(evaluate(p, 135)[0].kind).toBe('layer'); expect(projectFrames(p)).toBe(240);
  });
  it('cross-fades sound at equal power', () => { const [a, b] = p.tracks[0].clips; const w: [number, number] = [105, 135]; expect(gainAt(p, a, 120, null, w) ** 2 + gainAt(p, b, 120, w, null) ** 2).toBeCloseTo(1); });
  it('interpolates keyframes and holds the ends', () => { const k = [{ t: 1, v: 0 }, { t: 3, v: 10 }]; expect([0, 2, 9].map(t => sample(k, t, 5))).toEqual([0, 5, 10]); expect(sample([], 1, 5)).toBe(5); });
  it('changing fps keeps clips touching', () => { const q = run(p, { op: 'setProject', fps: 24 }); expect(q.tracks[0].clips[1].start).toBe(clipEnd(q.tracks[0].clips[0])); });
});

describe('captions', () => {
  it('reads SRT and WebVTT without the tags', () => { const c = parseSrt('﻿1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hello</i>\r\nthere\r\n\r\n2\r\n00:04.0 --> 00:05.250\r\nBye\r\n'); expect(c).toEqual([{ start: 1.5, end: 3, text: 'Hello\nthere' }, { start: 4, end: 5.25, text: 'Bye' }]); expect(parseSrt(formatSrt(c))).toEqual(c); });
  it('groups words at pauses and sentence ends, including languages without spaces', () => { const w = (text: string, start: number) => ({ text, start, end: start + 0.3 }); expect(cuesFromWords([w('One', 0), w('two.', 0.3), w('Three', 0.6), w('four', 2)]).map(c => c.text)).toEqual(['One two.', 'Three', 'four']); expect(cuesFromWords(['At', 'mine', 'No.', '3', 'near', 'the', 'old', 'town'].map((t, i) => w(t, i * 0.3))).map(c => c.text)).toEqual(['At mine No. 3 near', 'the old town']); expect(cuesFromWords(['went', 'in', 'just', 'behind', 'heavy', 'masks.'].map((t, i) => w(t, i * 0.3))).map(c => c.text)).toEqual(['went in just behind heavy masks.']); expect(cuesFromWords([w('你', 0), w('好', 0.3)])[0].text).toBe('你好'); });
  it('fit words timed after the end of the sound into the time that is left', () => {
    const w = (text: string, start: number, end: number) => ({ text, start, end }), r = fitWords([w('with', 18, 18.3), w('the', 18.3, 18.5), w('help', 18.6, 19), w('of', 22, 22.4), w('the', 22.4, 23), w('government.', 23, 24.9)], 20);
    expect(r.map(x => x.text).join(' ')).toBe('with the help of the government.'); expect(r[2]).toEqual(w('help', 18.6, 19)); expect(r[3].start).toBe(19); expect(r.at(-1)!.end).toBeCloseTo(20); r.forEach((x, i) => { expect(x.end).toBeGreaterThan(x.start); if (i) expect(x.start).toBeGreaterThanOrEqual(r[i - 1].end - 1e-9); });
    const fine = [w('ok', 0, 1)]; expect(fitWords(fine, 1)).toBe(fine); expect(fitWords([w('a', 9, 9.9), w('b', 9.9, 10), w('c', 12, 13), w('d', 13, 14)], 10).at(-1)!.end).toBeCloseTo(10);
  });
  it('after the last clip are left out', () => { const p = run(base(), { op: 'addClip', type: 'generator', at: 0, duration: 5, track: 'main' }, { op: 'addCaptions', cues: [{ start: 1, end: 2, text: 'in' }, { start: 7, end: 9, text: 'after' }] }); expect(p.tracks.find(t => t.id === 'captions')!.clips).toHaveLength(1); expect(projectFrames(p)).toBe(5 * p.fps); expect(() => run(p, { op: 'addCaptions', cues: [{ start: 7, end: 9, text: 'after' }] })).toThrow(/after the end/); });
  it('stop where the video stops', () => { const p = run(base(), { op: 'addClip', type: 'generator', at: 0, duration: 5, track: 'main' }, { op: 'addCaptions', cues: [{ start: 4, end: 9, text: 'late' }] }); expect(projectFrames(p)).toBe(5 * p.fps); });
  it('keep word timing when the text is corrected', () => {
    const o = ['near', 'Asin', 'Soul', 'in', 'Bengal'].map((text, i) => ({ text, start: i, end: i + 1 })), t = (s: string) => retime(o, s).map(w => [w.text, w.start, w.end]);
    expect(t('near Asansol in Bengal')).toEqual([['near', 0, 1], ['Asansol', 1, 3], ['in', 3, 4], ['Bengal', 4, 5]]); expect(t('Near Asin Soul in bengal.')[4]).toEqual(['bengal.', 4, 5]);
    expect(retime(o, 'near Asin Soul in West Bengal').map(w => w.text)).toEqual(['near', 'Asin', 'Soul', 'in', 'West', 'Bengal']); expect(retime(o, 'one two').at(-1)!.end).toBe(5); expect(retime(o, '  ')).toEqual([]);
  });
  it('go on their own track and replace the old ones', () => { let p = run(base(), { op: 'addCaptions', cues: [{ start: 0, end: 1, text: 'a' }, { start: 0.5, end: 2, text: 'b' }] }); p = run(p, { op: 'addCaptions', cues: [{ start: 0, end: 1, text: 'c' }] }); expect(p.tracks.find(t => t.id === 'captions')!.clips.map(c => c.text!.content)).toEqual(['c']); sane(p); });
});

it('describes the project compactly', () => expect(describeProject(run(base(), { op: 'addClip', id: 'A', media: 'v', in: 1, duration: 4 }))).toContain('[A] 0-4s video media=v source=1-5s'));

it('inserts at an exact frame, preserving source speed, gaps and other tracks', () => {
  const p = run(base(),
    { op:'addClip', id:'first', media:'v', track:'main', in:1, duration:4, speed:2 },
    { op:'addClip', id:'next', media:'v', track:'main', at:6, duration:2 },
    { op:'addClip', id:'sound', media:'a', track:'audio1', at:1, duration:6 });
  const q = run(p, { op:'addClip', id:'new', media:'v', track:'main', at:3, duration:2, insert:'exact' });
  expect(main(q).map(row => row.slice(1))).toEqual([[0,3,1],[3,5,0],[5,6,7],[8,10,0]]);
  expect(q.tracks[1]).toEqual(p.tracks[1]);
  const gap = run(p, { op:'addClip', id:'gap', media:'v', track:'main', at:5, duration:2, insert:'exact' });
  expect(main(gap)).toEqual([['first',0,4,1],['gap',5,7,0],['next',8,10,0]]);
});

it('dither is too quiet to hear, repeatable, and leaves silence alone', () => {
  const make = () => Float32Array.from({ length: 4000 }, (_, i) => (i < 1000 ? 0 : Math.sin(i / 9) * 0.5)), a = make(), b = make(), c = make(), plain = make();
  dither(a, 7); dither(b, 7); dither(c, 8); expect(a).toEqual(b); expect(a).not.toEqual(c); expect(a.slice(0, 1000).every(v => v === 0)).toBe(true); expect(a.every((v, i) => Math.abs(v - plain[i]) <= 1.01 / 32768)).toBe(true);
});
