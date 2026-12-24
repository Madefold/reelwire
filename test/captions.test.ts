import { describe, expect, it } from 'vitest';
import { cuesFromWords } from '../src/core/captions.ts';
import type { Op } from '../src/core/ops.ts';
import { writeCaption } from '../src/core/script.ts';
import type { Project, Word } from '../src/core/types.ts';
import { base, clip, run, sane } from './helpers.ts';

/** Words said at an ordinary speed. "_" is a pause of one second. */
const speak = (text: string): Word[] => { let at = 0; return text.split(' ').flatMap(w => { if (w === '_') { at += 1; return []; } const start = at, end = at + Math.max(0.12, w.length * 0.065); at = end + (/[,.]$/.test(w) ? 0.15 : 0.02); return [{ text: w, start, end }]; }); };
const lines = (text: string, most?: number) => cuesFromWords(speak(text), most).map(c => c.text).join(' | ');

describe('captions made from words', () => {
  it.each([
    ['at pauses, sentence ends and before new thoughts', 'One two. Three _ four', 'One two. | Three | four'],
    ['without a small word hanging at the end', 'Today I want to show you how to cut a video.', 'Today I want | to show you | how to cut a video.'],
    ['before "and"', 'My name is Royal and I live in Mangalore.', 'My name is Royal | and I live in Mangalore.'],
    ['at commas', 'This is the one thing you need to know before you buy a camera, a microphone or a light.', 'This is the one thing | you need to know | before you buy a camera, | a microphone or a light.'],
    ['with "No. 3" in one piece', 'At mine No. 3 near the old town', 'At mine No. 3 | near the old town'],
    ['in German', 'Heute zeige ich euch, wie man ein Video in wenigen Minuten schneidet.', 'Heute zeige ich euch, | wie man ein Video | in wenigen Minuten schneidet.'],
    ['in Hinglish', 'Aaj ki video mein hum seekhenge ki video ko kaise edit karte hain.', 'Aaj ki video mein hum | seekhenge ki video ko | kaise edit karte hain.'],
    ['in Hindi', 'आज की वीडियो में हम सीखेंगे कि वीडियो को कैसे एडिट करते हैं।', 'आज की वीडियो में हम | सीखेंगे कि वीडियो को | कैसे एडिट करते हैं।'],
  ])('end %s', (_, text, out) => expect(lines(text)).toBe(out));
  it('are as long as asked', () => { expect(lines('Today I want to show you how to cut a video.', 1).split(' | ')).toHaveLength(11); expect(lines('Today I want to show you how to cut a video in your browser without paying.', 9)).toBe('Today I want to show you how to cut | a video in your browser without paying.'); });
  it('join signs of languages without spaces', () => { const signs = (t: string) => [...t].map((text, i) => ({ text, start: i * 0.2, end: i * 0.2 + 0.2 })); expect(cuesFromWords(signs('你好')).map(c => c.text)).toEqual(['你好']); for (const c of cuesFromWords(signs('今日は動画の編集のやり方を皆さんに紹介したいと思います'))) { expect(c.text.length).toBeLessThanOrEqual(17); expect(c.text.length).toBeGreaterThan(3); expect(c.text[0]).not.toMatch(/[はがをにのでと]/); } });
  it('keep every word, in order and without overlaps', () => {
    const words = speak('So um first you open the script _ then you select the words that you do not need, and you press delete. Okay. The video gets shorter by itself _ that is all.'), cues = cuesFromWords(words);
    expect(cues.flatMap(c => c.words!.map(w => w.text))).toEqual(words.map(w => w.text)); cues.forEach((c, i) => { expect(c.end).toBeGreaterThan(c.start); expect(c.words!.length).toBeLessThanOrEqual(5); if (i) expect(c.start).toBeGreaterThanOrEqual(cues[i - 1].end); });
  });
  it('do not flicker in short pauses and leave in long ones', () => { const c = cuesFromWords([{ text: 'one.', start: 0, end: 1 }, { text: 'Two.', start: 1.3, end: 2 }, { text: 'Three.', start: 5, end: 6 }]); expect(c.map(x => [x.start, x.end])).toEqual([[0, 1.3], [1.3, 2.2], [5, 6.2]]); });
  it('take a word that is longer than a line', () => expect(lines('Donaudampfschifffahrtsgesellschaftskapitän ist lang')).toBe('Donaudampfschifffahrtsgesellschaftskapitän | ist lang'));
});

describe('captions on the timeline', () => {
  const p = run(base(), { op: 'addClip', id: 'A', media: 'v' }, { op: 'updateMedia', media: 'v', set: { words: speak('Today I want um to show you how to cut a video.') } }), made = run(p, { op: 'addCaptions', words: speak('Today I want um to show you how to cut a video.').filter(w => w.text !== 'um') });
  const caps = (q: Project) => q.tracks.find(t => t.id === 'captions')!.clips, texts = (q: Project) => caps(q).map(c => c.text!.content);
  it('are divided again without losing how they look, where they are or when they are said', () => {
    const moved = run(made, { op: 'updateClips', clips: caps(made).map(c => c.id), set: { y: -0.2, text: { color: '#ff0000' } } }), one = run(moved, { op: 'regroupCaptions', maxWords: 1 });
    expect(texts(one)).toEqual('Today I want to show you how to cut a video.'.split(' ')); expect(caps(one).every(c => c.y === -0.2 && c.text!.color === '#ff0000' && c.words!.length === 1)).toBe(true); expect(new Set(caps(one).map(c => c.id)).size).toBe(11); sane(one);
    const back = run(one, { op: 'regroupCaptions', maxWords: 5 }); expect(texts(back)).toEqual(texts(made)); const at = (q: Project) => caps(q).flatMap(c => c.words!.map(w => +(c.start / q.fps + w.start).toFixed(2))); expect(at(back)).toEqual(at(made));
  });
  it('come in the length that suits their style', () => { expect(texts(run(p, { op: 'addCaptions', words: speak('one two three four'), style: 'caption-one' }))).toEqual(['one', 'two', 'three', 'four']); expect(() => run(base(), { op: 'regroupCaptions', maxWords: 3 })).toThrow(/no captions yet/); });
  it('stay above the buttons of the apps in vertical videos, and where they were put by hand', () => {
    expect(caps(made)[0].y).toBe(0.34); const tall = run(p, { op: 'setProject', width: 1080, height: 1920 }, { op: 'addCaptions', words: speak('one two') }); expect(caps(tall)[0].y).toBe(0.22);
    const id = caps(made)[0].id; expect(clip(run(made, { op: 'updateClips', clips: [id], set: { textStyle: 'caption-one' } }), id).y).toBe(0); expect(clip(run(made, { op: 'updateClips', clips: [id], set: { y: 0.1 } }, { op: 'updateClips', clips: [id], set: { textStyle: 'caption-one' } }), id).y).toBe(0.1);
  });
  it('go where they belong when the shape changes, unless somebody moved them', () => {
    const tall: Op = { op: 'setProject', width: 1080, height: 1920 }, wide: Op = { op: 'setProject', width: 1920, height: 1080 }, id = caps(made)[0].id, q = run(made, tall); expect(caps(q).map(c => c.y)).toEqual([0.22, 0.22, 0.22]); expect(caps(run(q, wide))[0].y).toBe(0.34);
    // The lines get narrower too, so that they end before the buttons on the right. A width somebody chose stays.
    const width = (p: Project) => caps(p)[0].text!.maxWidth; expect([made, q, run(q, wide), run(made, { op: 'updateClips', clips: [id], set: { text: { maxWidth: 0.9 } } }, tall)].map(width)).toEqual([0.8, 0.74, 0.8, 0.9]); expect(width(run(base(), tall, { op: 'addCaptions', words: speak('one two') }))).toBe(0.74);
    const film = run(made, { op: 'updateClips', clips: [id], set: { textStyle: 'caption-film' } }, tall); expect(clip(film, id).y).toBe(0.22); expect(clip(run(film, wide), id).y).toBe(0.39);
    expect(clip(run(made, { op: 'updateClips', clips: [id], set: { y: -0.1 } }, tall), id).y).toBe(-0.1); expect(clip(run(made, { op: 'setKeyframes', clip: id, prop: 'y', keys: [{ t: 0, v: 0.34 }, { t: 0.5, v: 0 }] }, tall), id).y).toBe(0.34);
    const name = run(made, { op: 'addClip', id: 'name', type: 'text', textStyle: 'lower-third', text: 'Asha', at: 0, duration: 2 }, tall); expect(clip(name, 'name').y).toBe(0.1);
  });
  it('written differently correct the words of the file', () => {
    const word = (q: Project) => q.media[0].words!.map(w => w.text).join(' '), id = caps(made)[2].id, edit = (text: string) => run(made, ...writeCaption(made, id, text)); expect(texts(made)[2]).toBe('how to cut a video.');
    expect(word(edit('how to trim a video.'))).toBe('Today I want um to show you how to trim a video.'); expect(word(edit('how to cut a long video.'))).toBe('Today I want um to show you how to cut a long video.');
    expect(word(edit('how to cut'))).toBe(word(made)); expect(texts(edit('how to cut'))[2]).toBe('how to cut'); const q = edit('how to trim a video.'); expect(q.media[0].words!.map(w => w.start)).toEqual(p.media[0].words!.map(w => w.start));
  });
});
