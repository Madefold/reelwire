import { describe, expect, it } from 'vitest';
import { loudness, quietest, settle, sounds, unheard, voices, weave } from '../src/core/hearing.ts';
import { merge } from '../src/core/ranges.ts';
import type { Word } from '../src/core/types.ts';
import { base, run } from './helpers.ts';

/** Loudness with sound in the given ranges and a little noise elsewhere. */
const sound = (seconds: number, ...loud: [number, number, number?][]) => { const l = new Float32Array(seconds * 100).fill(0.0008); for (const [a, b, v] of loud) l.fill(v ?? 0.1, Math.round(a * 100), Math.round(b * 100)); return l; };
const words = (...w: [string, number, number][]): Word[] => w.map(([text, start, end]) => ({ text, start, end }));
/** What the model says about words with these times: it is a fifth of a second late. */
const told = (...w: [string, number, number][]): Word[] => words(...w).map(x => ({ ...x, start: x.start + 0.19, end: x.end + 0.19 }));
const text = (w: Word[]) => w.map(x => x.text).join(' ');

describe('words from a speech model', () => {
  it('end where their sound ends, not where the next word begins', () => {
    const w = settle(told([' One', 0.1, 1.6], [' two', 1.6, 2.4], [' three.', 2.4, 4]), sound(4, [0.1, 0.5], [1.62, 2], [2.3, 2.6]));
    expect(w[0].end).toBeCloseTo(0.5, 1); expect(w[1].start).toBeCloseTo(1.62, 1); expect(w[1].end).toBeCloseTo(2, 1); expect(w[2].start).toBeCloseTo(2.3, 1); expect(w[2].end).toBeCloseTo(2.6, 1);
    expect(text(settle(told(['One', 0, 2.4], ['two', 2.4, 4]), sound(4, [0, 0.5], [2.1, 2.6])))).toBe('One two');
  });
  it('begin where their sound begins when the pause was counted as part of them', () => { const w = settle(told(['One', 0, 0.4], ['two', 0.42, 2]), sound(3, [0, 0.4], [1.5, 2])); expect(w[1].start).toBeCloseTo(1.5, 1); });
  it('do not take the pause inside a word for its end', () => { const w = settle(told(['hello', 0, 0.5], ['today', 0.5, 1]), sound(2, [0, 0.62], [0.7, 1])); expect(w[1].start).toBeLessThan(0.75); expect(w[1].end).toBeCloseTo(1, 1); const s = settle(told(['stop', 0, 0.4], ['tapping', 0.4, 1]), sound(2, [0, 0.7], [0.76, 1])); expect(s[1].start).toBeCloseTo(0.4, 1); });
  it('lose a breath between two pauses', () => { const w = settle(told(['One', 0, 2], ['two', 2, 2.4]), sound(3, [0, 0.4], [1.1, 1.3, 0.02], [2, 2.4])); expect(w[0].end).toBeCloseTo(0.4, 1); expect(w[1].start).toBeCloseTo(2, 1); });
  it('get their signs and their endings back', () => { expect(text(settle(told([' don', 0, 0.2], ["'t", 0.2, 0.3], [' go', 0.3, 0.6], ['!', 0.6, 0.6], [' bem', 0.6, 0.8], [' -vindos', 0.8, 1]), sound(1, [0, 1])))).toBe("don't go! bem-vindos"); });
  it('leave notes about sounds out', () => { expect(text(settle(told(['[Music]', 0, 1], ['Hello', 1, 1.4], ['(upbeat', 1.4, 2], ['music', 2, 2.2], ['playing)', 2.2, 2.4], ['there', 2.4, 3], ['♪', 3, 3.5]), sound(4, [0, 4])))).toBe('Hello there'); });
  it('that nobody said are dropped', () => { expect(text(settle(told(['Hello', 0, 0.5], ['there.', 0.5, 1], ['Thank', 6, 7], ['you.', 7, 8]), sound(9, [0, 1])))).toBe('Hello there.'); });
  it('do not go round in circles', () => {
    const loop = Array.from({ length: 24 }, (_, i): [string, number, number] => [['go', 'to', 'the'][i % 3], 1 + i * 0.05, 1.05 + i * 0.05]); expect(text(settle(told(['I', 0, 0.5], ...loop, ['shop', 2.2, 2.6]), sound(3, [0, 3])))).toBe('I go to the shop');
    expect(text(settle(told(...['no', 'no', 'no', 'no', 'no'].map((w, i): [string, number, number] => [w, i * 0.4, i * 0.4 + 0.3])), sound(3, [0, 2])))).toBe('no no no no no');
  });
  it('stay inside of the sound', () => { for (const w of settle(told(['a', 0, 0.5], ['b', 0.5, 0.9], ['c', 2.4, 3], ['d', 3, 3.4]), sound(2, [0, 1.9]))) { expect(w.end).toBeLessThanOrEqual(2); expect(w.end).toBeGreaterThan(w.start); } });
  it('keep their times when noise covers every pause', () => { const w = settle(told(['a', 0, 0.5], ['b', 0.5, 0.9]), sound(2, [0, 2, 0.05])); expect(w).toEqual([{ text: 'a', start: 0, end: 0.5 }, { text: 'b', start: 0.5, end: 0.9 }]); });
});

it('sound is cut at its quietest moment', () => { expect(quietest(sound(28, [0, 25.2], [25.6, 28]), 24, 28)).toBeCloseTo(25.4, 0); expect(loudness(new Float32Array(1600).fill(0.5)).length).toBe(10); expect(loudness(new Float32Array(1600).fill(0.5))[3]).toBeCloseTo(0.5); });

describe('which files are listened to', () => {
  const pairs = (rms: Float32Array) => Float32Array.from({ length: rms.length * 2 }, (_, i) => rms[i >> 1]);
  const talk = pairs(sound(20, [0, 1.4], [1.9, 2.6], [3.4, 6], [6.3, 8.8], [9.9, 10.5], [11, 13.7], [14.1, 14.8], [16, 18.9], [19.2, 20])), song = pairs(sound(20, [1, 19])), loop = pairs(sound(20, ...Array.from({ length: 40 }, (_, i): [number, number, number] => [i * 0.5, i * 0.5 + 0.2, i % 2 ? 0.05 : 0.1])));
  it('tells a voice from music and from a sound effect', () => { expect(sounds(talk)).toBe('voice'); expect(sounds(song)).toBe('music'); expect(sounds(pairs(sound(1, [0, 1])))).toBe('effect'); });
  it('takes no drum loop for a voice, however many pauses it has', () => { expect(sounds(loop)).toBe('music'); });
  it('takes the footage and voices, not the music', () => {
    const p = run(base(), { op: 'addMedia', media: { id: 'vo', name: 'voice.wav', kind: 'audio', duration: 20, stored: null } }, { op: 'addClip', id: 'A', media: 'v' }, { op: 'addClip', type: 'audio', media: 'a', at: 0 }, { op: 'addTrack', kind: 'audio', id: 'x' }, { op: 'addClip', type: 'audio', media: 'vo', track: 'x', at: 0 });
    expect(voices(p, new Map([['v', song], ['a', song], ['vo', talk]])).sort()).toEqual(['v', 'vo']); expect(voices(run(p, { op: 'updateTrack', track: 'main', muted: true }), new Map([['vo', talk], ['a', song]]))).toEqual(['vo']);
  });
  it('listens only to what is new', () => {
    const p = run({ ...base(), media: [{ ...base().media[0], duration: 1000 }] }, { op: 'addClip', id: 'A', media: 'v', in: 100, out: 130 }), m = p.media[0]; expect(unheard(p, m)).toEqual([[99, 131]]); expect(unheard(p, { ...m, heard: [[90, 110]] })).toEqual([[110, 131]]); expect(unheard(p, { ...m, heard: [[90, 140]] })).toEqual([]);
    expect(unheard(p, { ...m, duration: 170 })).toEqual([[0, 170]]);
  });
  it('puts new words between those that are known', () => { const w = weave(words(['a', 0, 1], ['x', 1, 2], ['d', 3, 4]), words(['b', 1, 1.5], ['c', 1.5, 2]), 1, 3); expect(text(w)).toBe('a b c d'); expect(merge([[3, 4], [0, 1], [1.02, 2]])).toEqual([[0, 2], [3, 4]]); });
});
