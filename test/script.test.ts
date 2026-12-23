import { describe, expect, it } from 'vitest';
import { History } from '../src/core/history.ts';
import { applyOps, type Op } from '../src/core/ops.ts';
import { cleanUp, correct, cutWords, find, isFiller, moveWords, paragraphs, places, playsOn, said, type Said } from '../src/core/script.ts';
import { clipEnd, projectFrames, type Project, type Word } from '../src/core/types.ts';
import { base, clip, main, run, sane } from './helpers.ts';

/** "word" takes 0.4 s; "word/1.2" is followed by a pause of 1.2 s. */
const speak = (text: string, from = 0): Word[] => { let at = from; return text.split(' ').map(x => { const [t, rest] = x.split('/'), w = { text: t, start: +at.toFixed(3), end: +(at + 0.4).toFixed(3) }; at += 0.4 + Number(rest ?? 0); return w; }); };
const talk = (text: string, ...ops: Op[]): Project => run(base(), { op: 'updateMedia', media: 'v', set: { words: speak(text) } }, ...(ops.length ? ops : [{ op: 'addClip', id: 'A', media: 'v' } as Op]));
const text = (p: Project) => said(p).map(w => w.text).join(' ');
const at = (p: Project, word: string, n = 0) => said(p).map((w, i) => (w.text.startsWith(word) ? i : -1)).filter(i => i >= 0)[n];
const cut = (p: Project, a: string, b = a) => run(p, ...cutWords(p, at(p, a), at(p, b)));
const length = (p: Project) => projectFrames(p) / p.fps;

describe('the words on the timeline', () => {
  it('follow cuts, speed and order of the clips', () => {
    const p = talk('one two three four five six', { op: 'addClip', id: 'B', media: 'v', in: 1.2, out: 2.4 }, { op: 'addClip', id: 'A', media: 'v', in: 0, out: 1.2, speed: 2 });
    expect(said(p).map(w => [w.text, w.start, w.end, w.clip, w.i])).toEqual([['four', 0, 0.4, 'B', 3], ['five', 0.4, 0.8, 'B', 4], ['six', 0.8, 1.2, 'B', 5], ['one', 1.2, 1.4, 'A', 0], ['two', 1.4, 1.6, 'A', 1], ['three', 1.6, 1.8, 'A', 2]]);
  });
  it('leave out what nobody hears', () => {
    const p = talk('one two'); expect(text(run(p, { op: 'updateClips', clips: ['A'], set: { volume: 0 } }))).toBe(''); expect(text(run(p, { op: 'updateTrack', track: 'main', muted: true }))).toBe('');
    expect(text(run(p, { op: 'updateClips', clips: ['A'], set: { volume: 0 } }, { op: 'setKeyframes', clip: 'A', prop: 'volume', keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }))).toBe('one two');
  });
  it('a word that a cut goes through belongs to the side with its larger part', () => { const p = talk('one two three', { op: 'addClip', id: 'A', media: 'v', out: 0.75 }); expect(text(p)).toBe('one two'); expect(text(run(p, { op: 'trimClip', clip: 'A', end: 0.55 }))).toBe('one'); });
  it('are checked like everything else', () => {
    expect(() => run(base(), { op: 'updateMedia', media: 'x', set: {} })).toThrow(/No media/); expect(() => run(base(), { op: 'updateMedia', media: 'v', set: { words: [{ text: 'a', start: 'b' }] as never } })).toThrow(/words\[0\]/);
    expect(() => run(base(), { op: 'updateMedia', media: 'v', set: { duration: 3 } as never })).toThrow(/no field "duration"/);
  });
});

describe('cutting words', () => {
  it('takes them out of every track and closes the gap', () => {
    const p = cut(talk('keep this bad part and this'), 'bad', 'part'); sane(p); expect(text(p)).toBe('keep this and this'); expect(length(p)).toBeCloseTo(20 - 0.8, 1);
  });
  it('leaves one natural pause where there were two', () => {
    const p = talk('first line./0.9 wrong line./0.7 last line.'), q = cut(p, 'wrong', 'line.'), w = said(q); expect(text(cut(p, 'wrong', 'wrong'))).toBe('first line. line. last line.');
    const r = run(p, ...cutWords(p, 2, 3)), s = said(r); expect(text(r)).toBe('first line. last line.'); expect(s[2].start - s[1].end).toBeGreaterThan(0.6); expect(s[2].start - s[1].end).toBeLessThan(0.8); expect(w.length).toBeGreaterThan(0);
  });
  it('never cuts into the words that stay, whatever the frame rate', () => {
    for (const fps of [24, 25, 29.97, 30, 60]) {
      const p = run(talk('a1 b1/0.3 c1 d1 e1/0.05 f1 g1/0.6 h1'), { op: 'setProject', fps });
      for (let i = 0; i < 8; i++) for (let j = i; j < 8; j++) { if (!i && j === 7) continue; const all = said(p), q = run(p, ...cutWords(p, i, j)), left = all.filter((_, k) => k < i || k > j); expect(text(q), `${fps} ${i}-${j}`).toBe(left.map(w => w.text).join(' ')); said(q).forEach((w, k) => expect(w.end - w.start, `${fps} ${i}-${j} ${w.text}`).toBeGreaterThan(left[k].end - left[k].start - 1.01 / fps)); sane(q); }
    }
  });
  it('leaves no flash of footage at the edges of a clip', () => {
    const p = talk('x/0.3 one two three/0.4 y', { op: 'addClip', id: 'A', media: 'v', in: 0, out: 2.8 }); const q = run(p, ...cutWords(p, 0, 0)); expect(main(q).length).toBe(1); expect(said(q)[0].start).toBeLessThan(0.2);
    const r = run(p, ...cutWords(p, 4, 4)); expect(main(r).length).toBe(1); expect(length(r) - said(r).at(-1)!.end).toBeLessThan(0.25);
  });
  it('keeps a long silent opening, which may be there for the picture', () => { const p = run(base(), { op: 'updateMedia', media: 'v', set: { words: speak('one two three', 4) } }, { op: 'addClip', id: 'A', media: 'v', out: 6 }), q = run(p, ...cutWords(p, 0, 0)); expect(said(q)[0].text).toBe('two'); expect(said(q)[0].start).toBeGreaterThan(3.5); });
  it('lets music and short shots on top play on', () => {
    const p = talk('one two three four five six seven', { op: 'addClip', id: 'A', media: 'v', out: 3 }, { op: 'addClip', id: 'M', type: 'audio', media: 'a', at: 0, duration: 3 }, { op: 'addMedia', media: { id: 'b', name: 'b.mp4', kind: 'video', duration: 5, width: 10, height: 10, hasAudio: false, stored: null } }, { op: 'addTrack', kind: 'visual', id: 'top' }, { op: 'addClip', id: 'B', media: 'b', track: 'top', at: 0.5, duration: 2 });
    expect(playsOn(p).sort()).toEqual(['B', 'M']); const q = cut(p, 'three', 'four'); sane(q); expect(q.tracks.flatMap(t => t.clips.filter(c => c.mediaId === 'a')).length).toBe(1); expect(q.tracks.find(t => t.id === 'top')!.clips.length).toBe(1); expect(clip(q, 'M').duration).toBe(projectFrames(q));
  });
  it('cuts a screen recording that runs along with the voice at the same places', () => {
    const p = talk('one two three four five six seven', { op: 'addClip', id: 'A', media: 'v', out: 3 }, { op: 'addMedia', media: { id: 's', name: 's.mp4', kind: 'video', duration: 20, width: 10, height: 10, hasAudio: false, stored: null } }, { op: 'addTrack', kind: 'visual', id: 'top' }, { op: 'addClip', id: 'S', media: 's', track: 'top', at: 0, duration: 3 });
    expect(playsOn(p)).toEqual([]); const q = cut(p, 'three', 'four'), top = q.tracks.find(t => t.id === 'top')!.clips; expect(top.map(c => [c.start, c.duration, +c.in.toFixed(3)])).toEqual(q.tracks[0].clips.map(c => [c.start, c.duration, +c.in.toFixed(3)]));
  });
  it('keeps captions in step', () => {
    const p = run(talk('one two three four'), { op: 'addCaptions', words: speak('one two three four') }), q = cut(p, 'two', 'three'); expect(q.tracks.find(t => t.id === 'captions')!.clips.map(c => c.text!.content)).toEqual(['one four']);
  });
});

describe('moving words', () => {
  it('puts them where they are wanted and keeps the length', () => {
    const p = talk('a b/0.3 c d/0.3 e f', { op: 'addClip', id: 'A', media: 'v', out: 3 }), before = length(p);
    const later = run(p, ...moveWords(p, 0, 1, 4)); sane(later); expect(text(later)).toBe('c d a b e f'); expect(length(later)).toBeCloseTo(before, 1);
    const sooner = run(p, ...moveWords(p, 4, 5, 0)); expect(text(sooner)).toBe('e f a b c d'); const last = run(p, ...moveWords(p, 0, 1, 6)); expect(text(last)).toBe('c d e f a b');
    expect(moveWords(p, 2, 3, 3)).toEqual([]); expect(moveWords(p, 2, 3, 4)).toEqual([]); expect(moveWords(p, 2, 3, 2)).toEqual([]);
  });
  it('takes captions along and leaves music and titles over all of it alone', () => {
    const p = run(talk('a1 b1 c1 d1 e1 f1', { op: 'addClip', id: 'A', media: 'v', out: 2.4 }), { op: 'addClip', id: 'M', type: 'audio', media: 'a', at: 0, duration: 2.4 }, { op: 'addClip', id: 'T', type: 'text', at: 0, duration: 2.4 }, { op: 'addCaptions', cues: [{ start: 0, end: 0.8, text: 'a1 b1' }, { start: 0.8, end: 1.6, text: 'c1 d1' }, { start: 1.6, end: 2.4, text: 'e1 f1' }] });
    const q = run(p, ...moveWords(p, 0, 1, 4)); sane(q); expect(q.tracks.find(t => t.id === 'captions')!.clips.map(c => c.text!.content)).toEqual(['c1 d1', 'a1 b1', 'e1 f1']); expect(clip(q, 'M')).toEqual(clip(p, 'M')); expect(clip(q, 'T')).toEqual(clip(p, 'T'));
  });
  it('is refused inside itself', () => expect(() => run(talk('a b c'), { op: 'moveRange', from: 0, to: 0.8, at: 0.4 })).toThrow(/outside/));
});

describe('cleaning up', () => {
  const tidy = (p: Project, o = {}) => cleanUp(p, { pauses: true, fillers: true, repeats: true, ...o }), after = (p: Project, o = {}) => run(p, { op: 'cutRanges', ranges: tidy(p, o).map(c => [c.from, c.to]), through: playsOn(p) });
  it('knows fillers in several languages, and words that only look like them', () => {
    for (const [w, l] of [['Um,', 'en'], ['uhm', 'en'], ['Hmm.', 'en'], ['äh', 'de'], ['Euh,', 'fr'], ['ehm', 'it'], ['उम्म', 'hi'], ['हम्म,', 'hi'], ['嗯', 'zh'], ['эм', 'ru'], ['umm', 'hi-Latn'], ['음', 'ko'], ['えーと', 'ja']]) expect(isFiller(w, l), w).toBe(true);
    for (const [w, l] of [['हम', 'hi'], ['er', 'de'], ['um', 'pt'], ['um', 'de'], ['é', 'pt'], ['hum', 'en'], ['ö', 'sv'], ['me', 'en'], ['Uma', 'es'], ['am', 'en']]) expect(isFiller(w, l), w).toBe(false);
  });
  it('takes out fillers with one cut each', () => { const p = talk('So, um, first you uh open it.'), c = tidy(p); expect(c.map(x => x.kind)).toEqual(['filler', 'filler']); expect(text(after(p))).toBe('So, first you open it.'); });
  it('shortens long pauses and leaves short ones', () => {
    const p = talk('one/1.6 two/0.3 three/0.9 four'), q = after(p), w = said(q); expect(text(q)).toBe('one two three four'); expect(tidy(p).filter(c => c.kind === 'pause').length).toBe(2); expect(w[1].start - w[0].end).toBeLessThan(0.45); expect(w[1].start - w[0].end).toBeGreaterThan(0.2); expect(w[2].start - w[1].end).toBeCloseTo(0.3, 1);
  });
  it('leaves a silent opening and ending alone', () => { const p = run(base(), { op: 'updateMedia', media: 'v', set: { words: speak('one two', 5) } }, { op: 'addClip', id: 'A', media: 'v' }); expect(tidy(p)).toEqual([]); });
  it('does not take footage without speech for a pause', () => { const p = run(talk('one two', { op: 'addClip', id: 'A', media: 'v', out: 1 }), { op: 'addClip', id: 'I', media: 'i', duration: 4 }, { op: 'addClip', id: 'B', media: 'v', in: 0, out: 1 }); expect(text(p)).toBe('one two one two'); expect(tidy(p, { repeats: false })).toEqual([]); });
  it('sees a pause across a cut', () => { const p = talk('one/0.9 two/0.9 three', { op: 'addClip', id: 'A', media: 'v', out: 1.3 }, { op: 'addClip', id: 'B', media: 'v', in: 1.8, out: 4 }); expect(text(p)).toBe('one three'); expect(tidy(p).length).toBe(1); const q = after(p), w = said(q); expect(w[1].start - w[0].end).toBeLessThan(0.45); });
  it('keeps sound that is not speech, such as a laugh', () => {
    const p = talk('one/3 two three four five'), levels = new Float32Array(2 * 2000), put = (a: number, b: number, v: number) => { for (let i = Math.round(a * 100); i < b * 100; i++) { levels[2 * i] = v; levels[2 * i + 1] = v; } }; put(0, 20, 0.0005); for (const w of said(p)) put(w.start, w.end, 0.2); put(1.4, 2.4, 0.15);
    const c = cleanUp(p, { pauses: true }, new Map([['v', levels]])); expect(c.length).toBe(2); for (const x of c) expect(x.to <= 1.41 || x.from >= 2.39, JSON.stringify(x)).toBe(true);
  });
  it('finds the attempt before a sentence that was started again', () => {
    const p = talk('Hello. Today I want to show, uh/0.8 Today I want to show you how it works.'); expect(text(after(p))).toBe('Hello. Today I want to show you how it works.'); expect(tidy(p).filter(c => c.kind === 'repeat').length).toBe(1);
    expect(text(after(talk('First you open the editor./1 First you open the editor. Then you cut.')))).toBe('First you open the editor. Then you cut.'); expect(text(after(talk('I think I think we we should go')))).toBe('I think we should go');
    expect(text(after(talk('we go to we go to the we go to the shop now')))).toBe('we go to the shop now'); expect(text(after(talk('So you, you can do it')))).toBe('So you can do it');
    expect(text(after(talk('So the first thing you want to do is open the So the first thing you need to do is open the settings.')))).toBe('So the first thing you need to do is open the settings.');
  });
  it('leaves repetition that is meant', () => { for (const s of ['I have a dream that one day this nation will rise. I have a dream that one day on the red hills', 'very very good', 'no no no', 'bye bye', 'धीरे धीरे चलो', 'It is what it is', 'that that is is', 'Come on, come on, let us go', 'Thank you, thank you.', 'I love you, you know that', 'I like it, it is good', 'I like the red one. I like the blue one.', 'I went to the store, I went to the park, I went home', 'I went to the store with my mom. I went to the park with my dad.']) expect(cleanUp(talk(s), { repeats: true }), s).toEqual([]); });
  it('can leave single finds out', () => { const p = talk('So um first uh open'), all = tidy(p); expect(all.length).toBe(2); expect(text(after(p, { except: new Set([all[0].key]) }))).toBe('So um first open'); });
  it('is quick on a talk of an hour', () => { const w = speak(Array.from({ length: 9000 }, (_, i) => `w${i % 700}`).join(' ')), p = run({ ...base(), media: [{ ...base().media[0], duration: 4000 }] }, { op: 'updateMedia', media: 'v', set: { words: w } }, { op: 'addClip', id: 'A', media: 'v' }), t = performance.now(); tidy(p); expect(performance.now() - t).toBeLessThan(400); });
});

const titled = (s: string, maxWords = 5) => run(talk(s), { op: 'addCaptions', words: speak(s), maxWords }), lines = (p: Project) => p.tracks.find(t => t.id === 'captions')!.clips.map(c => c.text!.content);
describe('correcting and finding', () => {
  it('changes a word in the file and in its caption', () => {
    const p = titled('hello wold again'), q = run(p, ...correct(p, [[1, 1]], 'world')); expect(text(q)).toBe('hello world again'); expect(lines(q)).toEqual(['hello world again']);
    const two = run(p, ...correct(p, [[1, 1]], 'big world')); expect(text(two)).toBe('hello big world again'); expect(said(two)[2].end).toBeCloseTo(0.8); expect(text(run(p, ...correct(p, [[1, 1]], '')))).toBe('hello again'); expect(length(run(p, ...correct(p, [[1, 1]], '')))).toBe(length(p));
    expect(correct(p, [[1, 1]], 'wold')).toEqual([]); expect(correct(p, [[7, 8]], 'x')).toEqual([]);
  });
  it('makes one word of two, also when they are in different captions', () => {
    const s = 'open Real Wire and go', w = speak(s), cue = (a: number, z: number) => ({ start: w[a].start, end: w[z].end, text: w.slice(a, z + 1).map(x => x.text).join(' '), words: w.slice(a, z + 1) });
    for (const at of [0, 1, 2]) {
      const p = run(talk(s), { op: 'addCaptions', cues: [cue(0, at), cue(at + 1, 4)] }), q = run(p, ...correct(p, [[1, 2]], 'Reelwire')); sane(q); expect(lines(p).length).toBe(2);
      expect(text(q)).toBe('open Reelwire and go'); expect(lines(q).join(' ')).toBe('open Reelwire and go'); expect(said(q)[1].start).toBeCloseTo(said(p)[1].start); expect(said(q)[1].end).toBeCloseTo(said(p)[2].end);
    }
  });
  it('corrects every place where the same was heard', () => {
    const p = titled('real wire is good. I use Real Wire, and real wine too', 3), w = said(p), all = places(w, ['Real', 'Wire']); expect(all).toEqual([[0, 1], [6, 7]]); expect(places(w, ['.'])).toEqual([]); const q = run(p, ...correct(p, all, 'Reelwire')); sane(q);
    expect(text(q)).toBe('Reelwire is good. I use Reelwire and real wine too'); expect(lines(q).join(' ')).toBe(text(q)); expect(correct(p, all, 'Reelwire').filter(o => o.op === 'updateMedia').length).toBe(1);
  });
  it('corrects a word once when the clip is there twice', () => {
    const p = run(talk('hello wold again', { op: 'addClip', id: 'A', media: 'v', out: 1.2 }, { op: 'addClip', id: 'B', media: 'v', in: 0, out: 1.2 })); expect(text(p)).toBe('hello wold again hello wold again'); expect(text(run(p, ...correct(p, [[1, 1], [4, 4]], 'big world')))).toBe('hello big world again hello big world again');
  });
  it('leaves a caption alone that says something else', () => { const p = titled('hello wold again'), c = p.tracks.find(t => t.id === 'captions')!.clips[0], own = run(p, { op: 'updateClips', clips: [c.id], set: { text: { content: 'Something of my own here' } } }), q = run(own, ...correct(own, [[1, 1]], 'world')); expect(text(q)).toBe('hello world again'); expect(lines(q)).toEqual(['Something of my own here']); });
  it('finds words and phrases without minding capitals, signs and accents', () => { const p = talk('Olá, você quer café? Quer sim.'), w = said(p), f = (q: string) => find(w, q); expect(f('quer')).toEqual([[2, 2], [4, 4]]); expect(f('cafe quer')).toEqual([[3, 4]]); expect(f('voce qu')).toEqual([[1, 2]]); expect(f('  ')).toEqual([]); expect(f('nothing')).toEqual([]); });
  it('groups words into paragraphs that end where a thought ends', () => { const w = speak(Array.from({ length: 40 }, (_, i) => `Word${i} goes here now.`).join(' ').replace('Word20', 'Word20')), list: Said[] = w.map((x, i) => ({ ...x, clip: 'A', media: 'v', i })), g = paragraphs(list); expect(g[0][0]).toBe(0); expect(g.at(-1)![1]).toBe(list.length); for (const [a, b] of g) { expect(b - a).toBeLessThan(130); expect(list[b - 1].text.endsWith('.')).toBe(true); } });
});
it('a refused operation changes nothing', () => { const p = talk('a b'); expect(() => applyOps(p, [{ op: 'moveRange', from: 5, to: 5, at: 0 }])).toThrow(); expect(clipEnd(clip(p, 'A'))).toBe(600); });

it('undo never takes away what was heard in a file', () => {
  const h = new History(base()); h.run([{ op: 'addClip', id: 'A', media: 'v' }], 'Add'); h.run([{ op: 'updateClips', clips: ['A'], set: { volume: 0.5 } }], 'Volume'); h.undo(); h.learn('v', { words: speak('one two'), heard: [[0, 1]], language: 'en' });
  expect(text(h.project)).toBe('one two'); h.redo(); expect(text(h.project)).toBe('one two'); expect(h.past.length).toBe(2); h.run(correct(h.project, [[0, 0]], 'won'), 'Correct'); expect(text(h.project)).toBe('won two'); h.undo(); expect(text(h.project)).toBe('one two'); h.undo(); h.undo(); expect(h.project.media[0].words?.length).toBe(2); expect(h.past.length).toBe(0);
  expect(h.future.map(e => e.after.media[0].language)).toEqual(['en', 'en', 'en']);
});
