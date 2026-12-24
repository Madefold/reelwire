import { describe, expect, it } from 'vitest';
import { spread } from '../src/core/captions.ts';
import type { Seen } from '../src/core/framing.ts';
import { said } from '../src/core/script.ts';
import { between, chosen, footage, framed, partOf, suggest, take } from '../src/core/shorts.ts';
import { clipEnd, projectFrames, type Media, type Project, type Word } from '../src/core/types.ts';
import { base, run, sane } from './helpers.ts';

/** Words as somebody says them: about 2.6 per second, with a pause after each line. */
const speak = (lines: [string, number?][], from = 0.5): Word[] => { let at = from; return lines.flatMap(([text, rest = 0.5]) => { const w = spread(text, text.split(' ').length / 2.6, at); at = w.at(-1)!.end + rest; return w; }); };
/** One long shot with these words, as a project. */
const talk = (words: Word[], more: Partial<Media> = {}): Project => { const end = Math.ceil(words.at(-1)!.end + 2), p = { ...base(), media: [{ id: 'v', name: 'talk.mp4', kind: 'video' as const, duration: end, width: 1920, height: 1080, fps: 30, hasAudio: true, stored: 'v', words, heard: [[0, end]] as [number, number][], ...more }, base().media[1], base().media[2]] }; return run(p, { op: 'addClip', id: 'main', media: 'v', at: 0 }); };
const text = (p: Project, [a, b]: [number, number]) => said(p).slice(a, b).map(w => w.text).join(' ');

const CHAT: [string, number?][] = [
  ['Welcome back to the show, everybody.'], ['Today I am talking to somebody who makes a video every single day.', 0.8], ['Thank you, it is good to be here.', 1],
  ['Why do most people give up after their first ten videos?', 0.6], ['Because the first ten videos are always bad.'], ['Mine were terrible, with no light, no plan and a broken microphone.'], ['But I learned more from those ten than from two years of reading.'], ['Every new video has to be better in one single way.', 1.4],
  ['And then we moved the office to another street.'], ['It was raining and they had lost the keys, so we waited there for a while and talked about it with the driver.'], ['He was a nice man and he told us some of it again.', 1.2],
  ['How much money does it really make?', 0.6], ['Nobody likes to answer that question.'], ['In the first year I made forty dollars.'], ['In the second year it paid my rent, and in the third year I left my job.'], ['The number of videos did not change, only the number of people who trusted me.', 1.4],
  ['Thank you for coming, and see you next week.'], ['Please subscribe to the channel.'],
];

describe('finding good parts', () => {
  const p = talk(speak(CHAT)), found = suggest(p);
  it('begins with a question that makes people curious, and ends when it is answered', () => {
    const said = found.map(f => text(p, f.words)); expect(said.slice(0, 2).map(s => s.split(' ').slice(0, 5).join(' ')).sort()).toEqual(['How much money does it', 'Why do most people give']);
    expect(said.find(s => s.startsWith('Why'))).toMatch(/one single way\.$/); expect(said.find(s => s.startsWith('How'))).toMatch(/trusted me\.$/); expect(found.map(f => f.title)).toContain('Why do most people give up after their first ten videos?');
  });
  it('leaves out hellos, thanks and goodbyes', () => { for (const f of found) expect(text(p, f.words)).not.toMatch(/Welcome|Thank you|subscribe/); });
  it('takes parts of a good length that do not overlap, with a little air around the words', () => {
    const words = said(p); for (const f of found) { expect(f.to - f.from).toBeGreaterThanOrEqual(15); expect(f.to - f.from).toBeLessThan(61); expect(f.from).toBeLessThan(words[f.words[0]].start); expect(f.from).toBeGreaterThan(words[f.words[0]].start - 0.2); expect(f.to).toBeGreaterThan(words[f.words[1] - 1].end); expect(f.to).toBeLessThan(words[f.words[1]]?.start ?? Infinity); }
    const by = [...found].sort((a, b) => a.from - b.from); by.slice(1).forEach((f, i) => expect(f.from).toBeGreaterThanOrEqual(by[i].to));
  });
  it('knows a part again after the video before it was cut', () => { const q = run(p, { op: 'cutRanges', ranges: [[0, 6]] }), again = suggest(q), was = found.find(f => /^Why/.test(f.title))!, now = again.find(f => f.key === was.key)!; expect(now).toBeDefined(); expect(was.from - now.from).toBeCloseTo(6, 1); });
  it('offers a short video as a whole, and nothing without words', () => { const q = talk(speak(CHAT.slice(3, 8))), [all, ...more] = suggest(q); expect(more).toEqual([]); expect(all.words).toEqual([0, said(q).length]); expect(suggest(base())).toEqual([]); });
  it('takes the part somebody chose, by its words or by its times', () => {
    const words = said(p), a = found[1], mine = chosen(p, ...a.words); expect(mine).toEqual({ ...a, score: 1 }); const [i, j] = a.words, near = between(p, words[i].start - 0.4, words[j - 1].end + 0.2); expect(near).toEqual({ ...mine, from: words[i].start - 0.4, to: words[j - 1].end + 0.2 });
    expect(between(p, 0, 0.3)).toEqual({ key: '0-0.3', from: 0, to: 0.3, words: [0, 0], title: p.name, score: 1 }); const all = chosen(p, 0, words.length); expect(all.from).toBeGreaterThanOrEqual(0); expect(all.to).toBeGreaterThan(words.at(-1)!.end);
  });
  it('finds a part again by its key, also after an earlier cut, and not when its words are gone', () => {
    const a = found[1], own = between(p, 0, 0.3), cut = run(p, { op: 'cutRanges', ranges: [[0, 6]] }); expect(partOf(p, a.key)).toEqual({ ...a, score: 1 }); expect(partOf(p, own.key)).toEqual(own);
    const late = found.find(f => f.from > 6)!, moved = partOf(cut, late.key)!; expect(moved.key).toBe(late.key); expect(late.from - moved.from).toBeCloseTo(6, 1); expect(partOf(run(p, { op: 'cutRanges', ranges: [[a.from, a.to]] }), a.key)).toBeNull(); expect(partOf(p, 'gone:1-gone:4')).toBeNull();
  });
  it('works in other languages', () => {
    const hi = talk(speak([['नमस्ते दोस्तों, चैनल पर आपका स्वागत है।'], ['आज का वीडियो थोड़ा लंबा है और मैं धीरे धीरे सब बताऊँगा।', 1.2], ['क्या आप जानते हैं कि ज़्यादातर लोग दस वीडियो के बाद क्यों छोड़ देते हैं?', 0.6], ['पहले दस वीडियो हमेशा खराब होते हैं।'], ['मेरे पास न रोशनी थी, न कोई योजना थी और माइक भी टूटा हुआ था।'], ['लेकिन उन दस वीडियो से मैंने दो साल की पढ़ाई से ज़्यादा सीखा।'], ['हर नया वीडियो एक चीज़ में बेहतर होना चाहिए।', 1.4], ['देखने के लिए धन्यवाद और चैनल को सब्सक्राइब करें।']]), { language: 'hi' });
    expect(text(hi, suggest(hi)[0].words)).toMatch(/^क्या आप जानते .* बेहतर होना चाहिए।$/);
  });
  it('is quick even for a talk of three hours', () => { const long = talk(speak(Array.from({ length: 160 }, () => CHAT).flat())), t = performance.now(); expect(suggest(long).length).toBe(12); expect(performance.now() - t).toBeLessThan(1500); });
});

describe('making a short', () => {
  const p = run(talk(speak(CHAT)), { op: 'addCaptions', words: speak(CHAT), style: 'caption-film' }), pick = suggest(p).find(f => /^Why/.test(f.title))!, secs = (q: Project) => projectFrames(q) / q.fps;
  it('is a tall project of its own with only this part, and the long video stays as it was', () => {
    const was = JSON.stringify(p), q = take(p, pick.from, pick.to, { name: 'Why people give up' }); sane(q); expect(JSON.stringify(p)).toBe(was); expect(q).toMatchObject({ name: 'Why people give up', width: 1080, height: 1920, fps: 30 }); expect(q.id).not.toBe(p.id); expect(secs(q)).toBeCloseTo(pick.to - pick.from, 1);
    expect(said(q).map(w => w.text).join(' ')).toBe(text(p, pick.words)); expect(said(q)[0].start).toBeLessThan(0.2); expect(q.media.map(m => m.id)).toEqual(['v']);
  });
  it('gets new captions that fit a tall picture, in time with the voice', () => {
    const q = take(p, pick.from, pick.to), caps = q.tracks.find(t => t.id === 'captions')!.clips, words = said(q); expect(caps[0].text!.font).toBe('Montserrat'); expect(caps[0].y).toBeLessThanOrEqual(0.22); const shown = caps.flatMap(c => c.words!.map(w => ({ text: w.text, at: c.start / 30 + w.start }))); expect(shown.map(w => w.text)).toEqual(words.map(w => w.text)); shown.forEach((w, i) => expect(Math.abs(w.at - words[i].start)).toBeLessThan(0.05));
    expect(take(p, pick.from, pick.to, { style: null }).tracks.some(t => t.id === 'captions')).toBe(false); expect(take(p, pick.from, pick.to, { style: 'caption-one' }).tracks.at(-1)!.clips.every(c => c.words!.length === 1)).toBe(true);
  });
  it('leaves out pauses and filler words when it should be tight', () => { const q = talk(speak([['Um, here is the thing that nobody tells you about it.', 2.4], ['Uh, the first ten videos are always bad.', 2], ['Then it gets better every single week.']])), loose = take(q, 0, 16), tight = take(q, 0, 16, { tighten: true }); expect(secs(tight)).toBeLessThan(secs(loose) - 3); expect(said(tight).map(w => w.text)).not.toContain('Um,'); sane(tight); });
  it('keeps only the words around it, so that an hour of talk is not saved with every short', () => { const long = talk(speak([...CHAT, ...CHAT, ...CHAT])), all = said(long), at = all[Math.floor(all.length / 2)].start, q = take(long, at, at + 20), m = q.media[0]; expect(m.words!.length).toBeLessThan(200); expect(said(q).length).toBeGreaterThan(30); expect(m.heard![0][0]).toBeGreaterThan(at - 21); expect(m.heard![0][1]).toBeLessThan(at + 41); });
  it('music goes along from its start and ends softly', () => { const q = take(run(p, { op: 'addClip', id: 'song', media: 'a', track: 'audio1', at: 0 }), pick.from, pick.to), song = q.tracks.find(t => t.id === 'audio1')!.clips[0]; expect(song).toMatchObject({ in: 0, start: 0, duration: projectFrames(q) }); expect(song.fadeOut).toBeGreaterThan(0.3); });
  it('titles go to the middle and above the captions, small pictures in a corner stay, and full pictures get a soft background', () => {
    const at = pick.from + 1, q = take(run(p, { op: 'addClip', id: 'title', text: 'Big news', at, duration: 3, x: -0.3, y: 0.42 }, { op: 'addClip', id: 'pip', media: 'i', at, duration: 3, scale: 0.3, x: 0.35, y: 0.3 }, { op: 'addClip', id: 'full', media: 'i', at: at + 4, duration: 3 }), pick.from, pick.to), one = (id: string) => q.tracks.flatMap(t => t.clips).find(c => c.id === id)!;
    expect(one('title')).toMatchObject({ x: 0, y: 0.1 }); expect(one('pip')).toMatchObject({ x: 0.35, y: 0.3, scale: 0.3, fit: 'contain' }); expect(one('full').fit).toBe('blur');
  });
  it('a tall video keeps its size and its framing', () => { const q = take(run(p, { op: 'setProject', width: 720, height: 1280 }, { op: 'updateClips', clips: ['main'], set: { fit: 'cover', x: 0.2 } }), pick.from, pick.to); expect([q.width, q.height]).toEqual([720, 1280]); expect(q.tracks[0].clips[0]).toMatchObject({ fit: 'cover', x: 0.2 }); });
  it('does not begin with half a transition', () => { const q = run(p, { op: 'split', at: pick.from, clips: ['main'] }), second = q.tracks[0].clips[1].id; expect(take(run(q, { op: 'setTransition', clip: second, type: 'dissolve', duration: 0.5 }), pick.from, pick.to).tracks[0].clips[0].transition).toBeUndefined(); });
});

describe('framing a short', () => {
  const p = talk(speak(CHAT)), pick = suggest(p).find(f => /^Why/.test(f.title))!, q = take(p, pick.from, pick.to), middle = pick.from + 8, film = (faces: (t: number) => number | null, cuts: number[] = []): Seen[] => Array.from({ length: 400 }, (_, i) => { const t = i / 5, x = faces(t), cut = cuts.find(c => c <= t && c > t - 0.2); return { t, faces: x === null ? [] : [{ x, y: 0.4, w: 0.12, h: 0.3, sure: 0.9, lively: 0.3 }], ...(cut ? { cut } : {}) }; });
  it('fills the frame with whoever is seen', () => { expect(footage(q).map(c => c.id)).toEqual([q.tracks[0].clips[0].id]); const f = framed(q, () => film(() => 0.3)), [c, ...more] = f.tracks[0].clips; expect(more).toEqual([]); expect(c.fit).toBe('cover'); expect(c.x).toBeCloseTo(0.2 / (81 / 256), 2); sane(f); });
  it('shows shots without a face whole, cut exactly there, and leaves the captions alone', () => { const f = framed(q, () => film(t => (t < middle ? 0.3 : null), [middle])), clips = f.tracks[0].clips; expect(clips.map(c => c.fit)).toEqual(['cover', 'blur']); expect(clips[1].start / 30).toBeCloseTo(8, 1); expect(clipEnd(clips[1])).toBe(projectFrames(q)); expect(f.tracks.at(-1)).toBe(q.tracks.at(-1)); sane(f); });
  it('shows everything when nobody has looked yet', () => expect(framed(q, () => []).tracks[0].clips.map(c => c.fit)).toEqual(['blur']));
});
