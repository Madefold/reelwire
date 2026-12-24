import { describe, expect, it } from 'vitest';
import { pack, unpack } from '../src/core/backup.ts';
import { describeProject } from '../src/core/describe.ts';
import { gainAt } from '../src/core/evaluate.ts';
import { loudnessOf, matched, room, speech, talk, voiced } from '../src/core/sound.ts';
import type { Media, Project } from '../src/core/types.ts';
import { base, clip, noise, run } from './helpers.ts';

const db = (v: number) => 20 * Math.log10(v);
/** Loudness as the timeline knows it: peak and average for every hundredth of a second. */
const levels = (seconds: number, at: (t: number) => number) => Float32Array.from({ length: seconds * 200 }, (_, i) => at(Math.floor(i / 2) / 100) * (i % 2 ? 0.7 : 1));
/** Somebody who says six sentences, with pauses that are never the same. */
const sentences: [number, number][] = [[0, 1.5], [2.9, 5.1], [5.9, 7], [9, 12.2], [13.1, 14], [16.2, 18.9]], syllables = noise(200, 11), speaker = levels(20, t => (sentences.some(([a, b]) => t >= a && t < b) ? 0.2 + 0.18 * syllables[Math.floor(t * 9)] : 0.002));
const said = (p: Project, spoken: [number, number][]): Project => ({ ...p, media: p.media.map(m => (m.id === 'v' ? { ...m, talk: spoken } : m)) });
/** A video with a voice, and a song under it. */
const film = (spoken: [number, number][] = [[2, 4], [5, 6], [12, 14]]) => said(run(base(), { op: 'addClip', id: 'V', media: 'v' }, { op: 'addClip', id: 'M', media: 'a', at: 0, duration: 20, duck: 12 }), spoken);

describe('volume of clips', () => {
  it('can make room for voices and lose noise, and forgets both again', () => {
    let p = run(base(), { op: 'addClip', id: 'M', media: 'a', at: 0, duration: 10, volume: 6, duck: 12, clean: 0.8 }); expect(clip(p, 'M')).toMatchObject({ volume: 6, duck: 12, clean: 0.8 });
    expect(describeProject(p)).toContain('volume=6 duck=12 clean=0.8'); p = run(p, { op: 'updateClips', clips: ['M'], set: { duck: null, clean: 0 } }); expect(clip(p, 'M')).not.toHaveProperty('duck'); expect(clip(p, 'M')).not.toHaveProperty('clean'); expect(describeProject(p)).not.toMatch(/duck|clean/);
  });
  it.each([[{ duck: 41 }, 'duck'], [{ duck: -3 }, 'duck'], [{ clean: 2 }, 'clean'], [{ volume: 11 }, 'volume']])('refuses %o', (set, name) => { expect(() => run(film(), { op: 'updateClips', clips: ['M'], set })).toThrow(name); });
  it('stays in both parts of a split, and in a backup', () => { let p = run(film(), { op: 'split', at: 5, clips: ['M'] }); expect(p.tracks.flatMap(t => t.clips).filter(c => c.mediaId === 'a').map(c => c.duck)).toEqual([12, 12]); p = unpack(JSON.stringify(pack(p, () => true))).project; expect(p.tracks.flatMap(t => t.clips).filter(c => c.duck === 12)).toHaveLength(2); });
});

describe('making room for voices', () => {
  it('knows when somebody speaks from the words, and from the loudness where nobody has listened', () => {
    const m = { id: 'v', name: 'v', kind: 'video', duration: 20, hasAudio: true, stored: null } as Media, word = (text: string, start: number, end: number) => ({ text, start, end });
    expect(speech({ ...m, words: [word('Hello', 1, 1.4), word('there', 1.5, 2), word('again', 5, 5.5)], heard: [[0, 20]] }, speaker)).toEqual([[1, 2], [5, 5.5]]);
    expect(speech(m, speaker)).toEqual(sentences);
    const half = speech({ ...m, words: [word('Hello', 1, 1.4)], heard: [[0, 10]] }, speaker); expect(half).toEqual([[1, 1.4], [10, 12.2], [13.1, 14], [16.2, 18.9]]);
    expect(speech(m, levels(20, t => 0.3 + 0.1 * Math.sin(t * 9)))).toEqual([]); expect(speech(m)).toEqual([]);
  });
  it('puts voices on the timeline, wherever and however fast their clips are', () => {
    expect(talk(film())).toEqual([[2, 6], [12, 14]]); // A pause of a second is not worth coming back for.
    const p = said(run(base(), { op: 'addClip', id: 'V', media: 'v', at: 3, in: 1, duration: 4, speed: 2 }, { op: 'addClip', id: 'M', media: 'a', at: 0, duration: 20, duck: 12 }), [[2, 4], [8, 12]]); expect(talk(p)).toEqual([[3.5, 4.5], [6.5, 7]]);
  });
  it('does not listen to what is muted, silent or makes room itself', () => {
    const p = film(); expect(talk(run(p, { op: 'updateTrack', track: p.tracks[0].id, muted: true }))).toEqual([]); expect(talk(run(p, { op: 'updateClips', clips: ['V'], set: { volume: 0 } }))).toEqual([]); expect(talk(run(p, { op: 'updateClips', clips: ['V'], set: { duck: 6 } }))).toEqual([]);
    const spoken = (m: Media) => m.talk ?? []; expect(voiced(p, ['M'], spoken)).toBe(true); expect(voiced(p, ['V'], spoken)).toBe(false); expect(voiced(run(p, { op: 'updateTrack', track: p.tracks[0].id, muted: true }), ['M'], spoken)).toBe(false);
  });
  it('steps back before a voice begins, stays there, and comes back slowly', () => {
    const list = talk(film()), at = (t: number) => db(room(list, t, 12)); expect(at(0)).toBeCloseTo(0); expect(at(1.5)).toBeCloseTo(0, 1); expect(at(1.95)).toBeCloseTo(-12); for (let t = 2; t < 6.2; t += 0.1) expect(at(t)).toBeCloseTo(-12, 3); expect(at(6.7)).toBeGreaterThan(-9); expect(at(6.7)).toBeLessThan(-3); expect(at(7.3)).toBeCloseTo(0); expect(at(13)).toBeCloseTo(-12); expect(room([], 3, 12)).toBe(1);
    let last = room(list, 0, 12); for (let t = 0; t < 20; t += 0.01) { const now = room(list, t, 12); expect(Math.abs(db(now / last))).toBeLessThan(0.6); last = now; } // No jumps.
  });
  it('is what the mixer multiplies with', () => { const p = film(), c = clip(p, 'M'), g = (t: number) => gainAt(p, c, t * p.fps, null, null); expect(g(0)).toBeCloseTo(1); expect(db(g(3))).toBeCloseTo(-12); expect(g(9)).toBeCloseTo(1); expect(gainAt(p, clip(p, 'V'), 3 * p.fps, null, null)).toBe(1); });
});

describe('equal loudness', () => {
  const lufs = (v: number) => 10 ** ((v + 0.691) / 10);
  it('measures like a broadcaster: pauses do not count', () => { expect(loudnessOf(Array(50).fill(lufs(-23)))).toBeCloseTo(-23); expect(loudnessOf([...Array(50).fill(lufs(-23)), ...Array(500).fill(lufs(-60))])).toBeCloseTo(-23, 0); expect(loudnessOf(Array(50).fill(0))).toBeLessThan(-100); expect(loudnessOf([lufs(-20), lufs(-20)])).toBeCloseTo(-20); expect(loudnessOf([])).toBeLessThan(-100); });
  it('finds the volume that makes up for it', () => { expect(matched(-16, 10)).toBe(1); expect(matched(-22, 10)).toBeCloseTo(2, 1); expect(matched(-10, 10)).toBeCloseTo(0.5, 1); expect(matched(-50, 10)).toBe(10); expect(matched(-90, 10)).toBeNull(); });
});
