import { describe, expect, it } from 'vitest';
import { byWords, type Wish } from '../src/core/lines.ts';
import { applyOps } from '../src/core/ops.ts';
import { said } from '../src/core/script.ts';
import { projectFrames, type Project, type Word } from '../src/core/types.ts';
import { base, run, sane } from './helpers.ts';

/** "word" takes 0.4 s; "word/1.2" is followed by a pause of 1.2 s. */
const speak = (text: string): Word[] => { let at = 0; return text.split(' ').map(x => { const [t, rest] = x.split('/'), w = { text: t, start: +at.toFixed(3), end: +(at + 0.4).toFixed(3) }; at += 0.4 + Number(rest ?? 0); return w; }); };
const talk = (text: string) => run(base(), { op: 'updateMedia', media: 'v', set: { words: speak(text), heard: [[0, 20]], language: 'en' } }, { op: 'addClip', id: 'A', media: 'v' });
const none = new Map<string, Float32Array>(), text = (p: Project) => said(p).map(w => w.text).join(' '), read = (p: Project, w: Wish = {}) => byWords(p, none, w).answer(p);
/** Carries a wish out the way the tool does. */
const wish = (p: Project, w: Wish) => { const plan = byWords(p, none, w), q = applyOps(p, plan.ops).project; sane(q); return { q, label: plan.label, answer: plan.answer(q) }; };
const TALK = 'Hello and welcome./0.5 Um, today I show you how to cut./0.4 First, always always save./0.3 Then you cut the video.';

describe('the script for agents', () => {
  it('is a list of numbered lines with times, and says what clean_up would find', () => {
    const out = read(talk(TALK)); expect(out).toContain('1 0.00-1.20 Hello and welcome.\n2 1.70-4.90 Um, today I show you how to cut.\n3 5.30-6.90 First, always always save.\n4 7.20-9.20 Then you cut the video.'); expect(out).toMatch(/^20 words in 4 lines\. The video is 20\.00s long\./); expect(out).toMatch(/clean_up would take out 1 filler word \(\d\.\d s\)\. Words: "Um," 1\.\ds\./);
  });
  it('shows only a part when asked', () => { const p = talk(TALK); expect(read(p, { from: 5.5, to: 7 })).toMatch(/\n3 .*\n\nclean/); expect(read(p, { from: 5.5, to: 7 })).not.toContain('Hello'); expect(() => read(p, { from: 15 })).toThrow(/Nobody speaks/); });
  it('names files that nobody has listened to', () => { const p = run(talk(TALK), { op: 'addTrack', kind: 'visual', id: 'x' }, { op: 'addMedia', media: { id: 'w', name: 'second.mp4', kind: 'video', duration: 5, hasAudio: true, stored: null } }, { op: 'addClip', media: 'w', at: 0, track: 'x' }); expect(read(p)).toContain('Not heard yet: "second.mp4". Call transcribe to add it.'); });
  it('asks for transcribe when there are no words', () => { expect(() => read(run(base(), { op: 'addClip', media: 'v' }))).toThrow(/Call transcribe first/); expect(() => read(base())).toThrow(/nothing on the timeline/); });
  it('stays short for an hour of speech', () => { const p = run(base(), { op: 'addMedia', media: { id: 'l', name: 'l.mp4', kind: 'video', duration: 4000, hasAudio: true, stored: null } }, { op: 'updateMedia', media: 'l', set: { words: speak('one two three./0.1 '.repeat(900).trim()) } }, { op: 'addClip', media: 'l' }); const out = read(p); expect(out.split('\n').length).toBeLessThan(310); expect(out).toContain('... 600 lines after. Use from and to to see them.'); });
});

describe('edits by words', () => {
  it('cut a quote, a line or several lines at once', () => {
    const p = talk(TALK), a = wish(p, { action: 'cut', parts: [{ line: 2, words: 'um' }, { line: 4 }] }); expect(text(a.q)).toBe('Hello and welcome. today I show you how to cut. First, always always save.'); expect(a.label).toBe('Cut 6 words'); expect(a.answer).toMatch(/^Cut 6 words\. The video is \d+\.\d\ds long\. The lines now:\n1 /);
    expect(text(wish(p, { action: 'cut', parts: [{ line: 1, to_line: 3 }] }).q)).toBe('Then you cut the video.'); expect(wish(p, { action: 'cut', parts: [{ line: 1 }] }).label).toBe('Cut "Hello and welcome."');
  });
  it('ask when a quote is not clear, and say what is there when it is wrong', () => {
    const p = talk(TALK); expect(() => wish(p, { action: 'cut', parts: [{ line: 3, words: 'always' }] })).toThrow(/2 times\. Say which one with nth/); expect(text(wish(p, { action: 'cut', parts: [{ line: 3, words: 'always', nth: 2 }] }).q)).toContain('First, always save.');
    expect(() => wish(p, { action: 'cut', parts: [{ line: 3, words: 'never' }] })).toThrow(/which says: First, always always save\./); expect(() => wish(p, { action: 'cut', parts: [{ line: 9 }] })).toThrow(/There is no line 9\. The script has 4\./); expect(() => wish(p, { action: 'cut' })).toThrow(/needs parts/); expect(() => wish(p, { action: 'delete' })).toThrow(/must be read, cut/);
  });
  it('move a line in front of another one or to the end', () => {
    const p = talk(TALK); expect(text(wish(p, { action: 'move', parts: [{ line: 4 }], before: 1 }).q)).toMatch(/^Then you cut the video\. Hello/); const b = wish(p, { action: 'move', parts: [{ line: 1 }], before: 5 }); expect(text(b.q)).toMatch(/video\. Hello and welcome\.$/); expect(projectFrames(b.q)).toBe(projectFrames(p));
    expect(() => wish(p, { action: 'move', parts: [{ line: 1 }], before: 2 })).toThrow(/there already/); expect(() => wish(p, { action: 'move', parts: [{ line: 1 }] })).toThrow(/needs before/); expect(() => wish(p, { action: 'move', parts: [{ line: 1 }], before: 12 })).toThrow(/Use 5 for the end/); expect(() => wish(p, { action: 'move', parts: [{ line: 1 }, { line: 2 }], before: 4 })).toThrow(/one part at a time/);
  });
  it('correct words once or everywhere', () => {
    const p = talk('Go to Goa now./0.5 I love goa, really.'), one = wish(p, { action: 'correct', parts: [{ line: 1, words: 'Goa' }], text: 'Gokarna' }); expect(text(one.q)).toBe('Go to Gokarna now. I love goa, really.'); expect(one.answer).toContain('in 1 other place; everywhere: true');
    const all = wish(p, { action: 'correct', parts: [{ line: 1, words: 'Goa' }], text: 'Gokarna', everywhere: true }); expect(text(all.q)).toMatch(/^Go to Gokarna now\. I love Gokarna,? really\.$/); expect(projectFrames(all.q)).toBe(projectFrames(p)); expect(() => wish(p, { action: 'correct', parts: [{ line: 1 }] })).toThrow(/needs text/);
  });
  it('clean up, all of it or only some kinds', () => {
    const p = talk('So um this is it./1.5 This is the the end.'), a = wish(p, { action: 'clean_up' }); expect(text(a.q)).toBe('So this is it. This is the end.'); expect(a.answer).toMatch(/^Took out 1 long pause \(1\.\d s\), 1 filler word \(0\.\d s\), 1 repeat \(0\.\d s\)\./); expect(text(wish(p, { action: 'clean_up', fillers: false, repeats: false }).q)).toBe('So um this is it. This is the the end.'); expect(() => wish(a.q, { action: 'clean_up' })).toThrow(/nothing to clean up/);
  });
  it('find quotes without spaces and with other signs', () => { const p = talk('今日 は 旅行 の 話 です。'); expect(text(wish(p, { action: 'cut', parts: [{ line: 1, words: '旅行の話' }] }).q)).toBe('今日 は です。'); expect(text(wish(talk('“Très bien,” dit-il.'), { action: 'cut', parts: [{ line: 1, words: 'tres bien' }] }).q)).toBe('dit-il.'); });
});
