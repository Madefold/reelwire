import { describe, expect, it } from 'vitest';
import type { Op } from '../src/core/ops.ts';
import { allocate, pauses, repair, review, shorten, type Fault, type Known } from '../src/core/review.ts';
import { speech } from '../src/core/sound.ts';
import { projectFrames, type Project } from '../src/core/types.ts';
import { base, clip, levels, main, run, sane, sentences, song, speaker } from './helpers.ts';

const sounds = new Map([['v', speaker], ['a', song]]), known = (k: Known = {}): Known => ({ levels: sounds, spoken: m => speech(m, sounds.get(m.id)), ...k });
const found = (p: Project, k: Known = known()) => Object.fromEntries(review(p, k).map(f => [f.kind, f])), kinds = (p: Project, k?: Known) => Object.keys(found(p, k));
const mend = (p: Project, k: Known = known(), only?: Fault[]) => { const q = run(p, ...repair(p, k, only)); sane(q); return q; };
const film = (...more: Op[]) => run(base(), { op: 'addClip', id: 'V', media: 'v' }, ...more), tall = (...more: Op[]) => run(film({ op: 'setProject', width: 1080, height: 1920 }, { op: 'updateClips', clips: ['V'], set: { fit: 'cover' } }), ...more);
const text = (id: string, at: number, duration: number, more = {}): Op => ({ op: 'addClip', id, type: 'text', text: { content: 'Hello' }, at, duration, ...more });

describe('the review', () => {
  it('has nothing to say about an empty project, a good video or a sound file', () => {
    expect(review(base())).toEqual([]); expect(kinds(film())).toEqual([]);
    expect(kinds(run(base(), { op: 'addClip', id: 'S', media: 'a' }))).toEqual([]);
  });
  it('misses files', () => {
    const p = film({ op: 'addClip', id: 'M', media: 'a', at: 2, duration: 18, fadeOut: 1 }), one = found(p, { lost: new Set(['a', 'i']) }).lost; expect(one).toMatchObject({ text: '"a.mp3" is missing', at: [{ frame: 60, clip: 'M' }] }); expect(one).not.toHaveProperty('fix');
    expect(found(p, { lost: new Set(['a', 'v']) }).lost.text).toBe('2 files are missing');
  });

  describe('finds moments without a picture', () => {
    const gap = (...more: Op[]) => run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 4 }, { op: 'addClip', id: 'B', media: 'v', in: 9, duration: 3, at: 6 }, ...more);
    it('and closes them, while the music plays on', () => {
      const p = gap({ op: 'addClip', id: 'M', media: 'a', at: 0, duration: 9, fadeOut: 1 }), f = found(p).empty; expect(f).toMatchObject({ text: 'Nothing to see for 2 s', at: [{ frame: 120 }], fix: { label: 'Close the gap' } });
      const q = mend(p); expect(main(q)).toEqual([['A', 0, 4, 0], ['B', 4, 7, 9]]); expect(clip(q, 'M')).toMatchObject({ start: 0, duration: 210 }); expect(q.tracks.flatMap(t => t.clips)).toHaveLength(3); expect(kinds(q)).toEqual([]);
    });
    it('also at the start, and counts them', () => { const f = found(gap({ op: 'moveClip', clip: 'B', at: 8 }, { op: 'moveClip', clip: 'A', at: 1 })).empty; expect(f.text).toBe('Nothing to see in 2 places'); expect(f.at.map(a => a.frame)).toEqual([0, 150]); });
    it('but not behind a title', () => { expect(kinds(gap(text('T', 3.5, 3)))).toEqual([]); expect(kinds(gap(text('T', 3.5, 2)))).toEqual(['empty']); });
    it('and leaves them when somebody speaks there', () => {
      const p = gap({ op: 'addClip', type: 'audio', id: 'W', media: 'v', at: 0, duration: 9 }); expect(found(p).empty).not.toHaveProperty('fix'); expect(repair(p, known())).toEqual([]);
      expect(found(gap({ op: 'addCaptions', cues: [{ start: 4.2, end: 5.5, text: 'Nobody has listened yet' }] })).empty).not.toHaveProperty('fix');
    });
    it('and ends a song together with the picture', () => {
      const p = film({ op: 'addClip', id: 'M', media: 'a', at: 0, duration: 32 }), f = found(p).tail; expect(f).toMatchObject({ text: 'Only sound for the last 12 s', at: [{ frame: 600 }] });
      const q = mend(p); expect(projectFrames(q)).toBe(600); expect(clip(q, 'M')).toMatchObject({ duration: 600, fadeOut: 1.5 }); expect(kinds(q)).toEqual([]);
    });
    it('but never cuts off a voice', () => { const p = run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 4 }, { op: 'addClip', type: 'audio', id: 'W', media: 'v', at: 0, duration: 14 }); expect(found(p).tail).toMatchObject({ text: 'Only sound for the last 10 s' }); expect(found(p).tail).not.toHaveProperty('fix'); expect(repair(p, known())).toEqual([]); });
  });

  it('finds leftovers of a cut and takes them out, with everything else in step', () => {
    const p = run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 4 }, { op: 'addClip', id: 'F', media: 'v', in: 5, duration: 2 / 30 }, { op: 'addClip', id: 'B', media: 'v', in: 9, duration: 3 }, text('T', 4.5, 2)), f = found(p).flash; expect(f).toMatchObject({ text: 'A clip is shown for only 2 frames', at: [{ frame: 120, clip: 'F' }] });
    const q = mend(p); expect(main(q)).toEqual([['A', 0, 4, 0], ['B', 4, 7, 9]]); expect(clip(q, 'T').start).toBe(133);
    const many = run(base(), ...Array.from({ length: 9 }, (_, i): Op => ({ op: 'addClip', media: 'i', at: i / 10, duration: 0.1 }))); expect(kinds(many, {})).not.toContain('flash'); // Somebody made this on purpose.
  });

  it('finds empty bars and fills the frame', () => {
    const p = film({ op: 'setProject', width: 1080, height: 1920 }); expect(found(p).bars).toMatchObject({ text: 'A clip leaves empty bars', at: [{ frame: 18, clip: 'V' }] }); expect(clip(mend(p), 'V').fit).toBe('cover');
    for (const set of [{ fit: 'blur' as const }, { scale: 0.6 }, { rotation: 4 }]) expect(kinds(run(p, { op: 'updateClips', clips: ['V'], set }))).toEqual([]); expect(kinds(run(p, { op: 'setProject', background: '#ff8800' }))).toEqual([]);
  });

  describe('knows what the apps cover', () => {
    const sizes = (s: Record<string, [number, number]>) => known({ sizes: new Map(Object.entries(s).map(([id, [w, h]]) => [id, { w, h }])) });
    it.each([['at the bottom', 0.4, 0.27], ['at the top', -0.46, -0.38]])('%s', (_, y, to) => { const p = tall(text('T', 1, 3, { y })), k = sizes({ T: [0.5, 0.02] }); expect(found(p, k).covered).toMatchObject({ at: [{ frame: 48, clip: 'T' }] }); const q = mend(p, k); expect(clip(q, 'T').y).toBeCloseTo(to, 3); expect(kinds(q, k)).toEqual([]); });
    it('on the right, where a line moves over or gets narrower', () => {
      const p = tall(text('T', 1, 3, { x: 0.2, y: 0.1 })); expect(clip(mend(p, sizes({ T: [0.5, 0.02] })), 'T').x).toBeCloseTo(0.12, 3); expect(clip(mend(tall(text('T', 1, 3, { y: 0.1 })), sizes({ T: [0.86, 0.02] })), 'T').text!.maxWidth).toBeCloseTo(0.74, 3);
      expect(kinds(tall(text('T', 1, 3, { y: -0.2 })), sizes({ T: [0.86, 0.02] }))).toEqual([]); // Above the buttons there is room.
    });
    it('and moves captions together', () => {
      const p = tall({ op: 'addCaptions', cues: [{ start: 1, end: 3, text: 'Two short lines' }, { start: 4, end: 6, text: 'Three lines of words here' }] });
      const [a, b] = p.tracks.find(t => t.id === 'captions')!.clips, k = sizes({ [a.id]: [0.7, 0.08], [b.id]: [0.7, 0.18] }); expect(found(p, k).covered.at).toEqual([{ frame: 138, clip: b.id }]); const q = mend(p, k); expect(clip(q, a.id).y).toBeCloseTo(0.19, 3); expect(clip(q, b.id).y).toBe(clip(q, a.id).y); expect(kinds(q, k)).toEqual([]);
    });
    it('only in tall videos', () => expect(kinds(film(text('T', 1, 3, { y: 0.4 })), sizes({ T: [0.5, 0.02] }))).toEqual([]));
  });

  describe('reads captions', () => {
    const lines = (...cues: [number, number, string][]) => film({ op: 'addCaptions', cues: cues.map(([start, end, t]) => ({ start, end, text: t })) }), words = 'This is a line of forty letters, all in all';
    it('and gives those that go by too fast the time that is free', () => {
      const p = lines([1, 1.5, words], [2, 4.6, 'and the next one can be read well enough']), f = found(p).fast; expect(f).toMatchObject({ text: 'A caption goes by too fast', at: [{ frame: 30 }], fix: { label: 'Show captions longer' } }); const q = mend(p, known(), ['fast']); expect(q.tracks.find(t => t.id === 'captions')!.clips.map(c => [c.start, c.duration])).toEqual([[30, 30], [60, 78]]);
      expect(kinds(lines([1, 3.6, words]))).toEqual([]);
    });
    it('and says so when there is no time to give', () => { const f = found(lines([1, 2, words], [2, 4.6, 'and the next one can be read well enough'])).fast; expect(f.text).toBe('A caption goes by too fast'); expect(f).not.toHaveProperty('fix'); expect(kinds(lines([1, 1.2, 'Oh!'], [1.2, 2, 'Yes'], [2, 4, 'Good']))).toEqual([]); });
    it('and finds a line that came twice', () => {
      const f = found(lines([0, 2.8, 'This is where it all began for us.'], [3, 5, 'Something else is said'], [6, 8.8, 'this is where it all began for us'])).twice; expect(f.at.map(a => a.frame)).toEqual([0, 180]); expect(f).not.toHaveProperty('fix');
      expect(kinds(lines([0, 1, 'Here we go!'], [1, 2, 'here we go.']))).toEqual(['twice']); expect(kinds(lines([0, 1, 'Here we go!'], [1, 2, 'Now watch'], [2, 3, 'here we go.'], [3, 4, 'Yes'], [4, 5, 'Yes']))).toEqual([]);
    });
  });

  describe('listens', () => {
    const loud = (all: Record<string, number>) => known({ loud: new Map(Object.entries(all)) }), two = (...more: Op[]) => run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 6 }, { op: 'addClip', id: 'B', media: 'v', in: 9, duration: 5 }, ...more), under = (more = {}): Op => ({ op: 'addClip', id: 'M', media: 'a', at: 0, duration: 20, fadeOut: 1, ...more });
    it.each([[{ A: -30, B: -28 }, 'The voice is too quiet'], [{ A: -8, B: -9 }, 'The voice is too loud'], [{ A: -30, B: -17 }, 'Voices are not equally loud'], [{ A: -30, B: -8 }, 'Voices are not equally loud']])('for voices %o', (all, says) => { const k = loud(all); expect(found(two(), k).quiet.text).toBe(says); const q = mend(two(), k); expect(kinds(q, k)).toEqual([]); });
    it('and leaves voices that are fine, change on purpose or are switched off', () => { expect(kinds(two(), loud({ A: -17, B: -14 }))).toEqual([]); expect(kinds(two({ op: 'setKeyframes', clip: 'A', prop: 'volume', keys: [{ t: 0, v: 1 }, { t: 3, v: 0.2 }] }), loud({ A: -30, B: -16 }))).toEqual([]); expect(kinds(two({ op: 'updateTrack', track: 'main', muted: true }), loud({ A: -30, B: -30 }))).toEqual([]); });
    it('for music that covers a voice', () => {
      const p = film(under()), k = loud({ V: -16, M: -14 }); expect(found(p, k).music).toMatchObject({ text: 'The music is too loud under the voice', at: [{ frame: 0, clip: 'M' }], fix: { label: 'Make room for voices' } }); const q = mend(p, k); expect(clip(q, 'M').duck).toBe(14); expect(kinds(q, k)).toEqual([]);
      expect(kinds(film(under({ volume: 0.2 })), k)).toEqual([]); expect(kinds(film(under({ at: 19 })), k)).not.toContain('music');
    });
    it('for music that stops in the middle of a note', () => {
      const p = film(under({ fadeOut: 0, volume: 0.1 })), k = loud({ V: -16, M: -14 }); expect(found(p, k).stops).toMatchObject({ text: 'The music stops suddenly', at: [{ frame: 570, clip: 'M' }] }); expect(clip(mend(p, k), 'M').fadeOut).toBe(1.5);
      const halves = run(p, { op: 'split', at: 8, clips: ['M'] }); expect(found(halves, k).stops.at).toHaveLength(1); expect(found(halves, k).stops.at[0].clip).not.toBe('M');
    });
  });

  it('repairs everything in one go', () => {
    const p = run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 4 }, { op: 'addClip', id: 'F', media: 'v', in: 5, duration: 0.1 }, { op: 'addClip', id: 'B', media: 'v', in: 9, duration: 5, at: 7 }, { op: 'addClip', id: 'M', media: 'a', at: 0, duration: 20 }, { op: 'setProject', width: 1080, height: 1920 }, text('T', 8, 2, { y: 0.45 }), { op: 'addCaptions', cues: [{ start: 1, end: 1.4, text: 'So this is how it all began' }] });
    const k = known({ loud: new Map([['A', -30], ['B', -20], ['M', -14]]), sizes: new Map([['T', { w: 0.5, h: 0.04 }]]) }); expect(kinds(p, k)).toEqual(['empty', 'tail', 'flash', 'bars', 'covered', 'fast', 'quiet', 'music', 'stops']);
    const q = mend(p, k); expect(kinds(q, k)).toEqual([]); expect(main(q)).toEqual([['A', 0, 4, 0], ['B', 4, 9, 9]]); expect(clip(q, 'M')).toMatchObject({ start: 0, duration: 270, duck: 14, fadeOut: 1.5 }); expect(clip(q, 'T').start).toBe(150);
  });
});

describe('making a video shorter', () => {
  const quiet = (parts: [number, number][]) => new Map([['v', levels(20, t => (parts.some(([a, b]) => t >= a && t < b) ? 0.3 : 0.001))]]), gone = (list: { start: number; end: number }[]) => list.map(s => [s.start, s.end]);
  it('keeps the beginning, the end, air around words, and text', () => {
    const l = quiet([[1, 2], [4, 5], [5.4, 7]]); expect(gone(pauses(film(), l))).toEqual([[65, 115]]);
    expect(gone(pauses(film({ op: 'addCaptions', cues: [{ start: 2.5, end: 3.5, text: 'Protected' }] }), l))).toEqual([[65, 70], [110, 115]]); expect(pauses(film(), quiet([]))).toEqual([]);
  });
  it('stays away from cuts and transitions', () => { const p = run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 3 }, { op: 'addClip', id: 'B', media: 'v', in: 3, duration: 5 }, { op: 'setTransition', clip: 'B', type: 'dissolve', duration: 0.6 }); expect(gone(pauses(p, quiet([[1, 2], [4, 5]])))).toEqual([[65, 81], [99, 115]]); });
  it('finds pauses in a noisy room, and none in music', () => { const noisy = new Map([['v', levels(20, t => (sentences.some(([a, b]) => t >= a && t < b) ? 0.3 : 0.03))]]); expect(pauses(film(), noisy)).toHaveLength(5); expect(pauses(film(), new Map([['v', song]]))).toEqual([]); });
  it('follows the speed of a clip, and does not mind the click of a key', () => { const l = quiet([[1, 2], [3, 3.02], [6, 7]]); expect(gone(pauses(film({ op: 'updateClips', clips: ['V'], set: { speed: 2 } }), l))).toEqual([[35, 85]]); });
  it('listens to every voice, and lets the music play on', () => {
    const p = film({ op: 'addClip', id: 'M', media: 'a', at: 0, duration: 20 }), all = new Map([...sounds]), cuts = pauses(p, all); expect(cuts.length).toBe(5); const q = run(p, shorten(p, cuts, all)); sane(q); expect(q.tracks[1].clips).toHaveLength(1); expect(clip(q, 'M').duration).toBe(projectFrames(q));
    // A voice on a sound track that nobody has written down is cut together with the picture.
    const r = film({ op: 'updateClips', clips: ['V'], set: { volume: 0 } }, { op: 'addClip', type: 'audio', id: 'W', media: 'v', at: 0 }), s = run(r, shorten(r, pauses(r, all), all)); sane(s); expect(s.tracks[1].clips).toHaveLength(6); expect(s.tracks[0].clips.map(c => c.start)).toEqual(s.tracks[1].clips.map(c => c.start));
  });
  it('hits every length exactly, and stops at the shortest', () => {
    const spans = [{ start: 10, end: 20 }, { start: 30, end: 32 }, { start: 67, end: 104 }], p = film({ op: 'trimClip', clip: 'V', end: 6 });
    for (let n = 0; n <= 52; n++) { const cuts = allocate(spans, n); for (const c of cuts) expect(spans.some(s => s.start <= c.start && s.end >= c.end)).toBe(true); if (!n) expect(cuts).toEqual([]); else expect(projectFrames(run(p, shorten(p, cuts, new Map())))).toBe(180 - Math.min(n, 49)); }
  });
});
