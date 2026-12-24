import { joinWords, retime, swapWords } from './captions.ts';
import { sounds } from './hearing.ts';
import type { Op } from './ops.ts';
import { clipEnd, type Clip, type Project, type Word } from './types.ts';

/** The words people say: where they are on the timeline and which of them can go. Times are seconds on the timeline. */

export interface Said { text: string; start: number; end: number; clip: string; media: string; /** Its place among the words of the file. */ i: number }
/** How loud each file is: 100 pairs of peak and average per second. */
export type Levels = Map<string, Float32Array>;

const ms = (s: number) => Math.round(s * 1000) / 1000, cache = new WeakMap<Project, Said[]>();
/** Every word that can be heard, in order of time. */
export function said(p: Project): Said[] {
  const known = cache.get(p); if (known) return known; const out: Said[] = [], files = new Map(p.media.map(m => [m.id, m.words]));
  for (const t of p.tracks) if (!t.muted) for (const c of t.clips) {
    const words = files.get(c.mediaId ?? ''); if (!words?.length || (c.type !== 'video' && c.type !== 'audio') || (!c.volume && !c.keyframes.volume?.length)) continue;
    const to = c.in + (c.duration / p.fps) * c.speed, at = (s: number) => ms(c.start / p.fps + (Math.max(c.in, Math.min(to, s)) - c.in) / c.speed);
    let i = 0; for (let z = words.length; i < z;) { const m = (i + z) >> 1; if (words[m].end <= c.in) i = m + 1; else z = m; }
    for (; i < words.length && words[i].start < to; i++) { const w = words[i], mid = (w.start + w.end) / 2; if (mid >= c.in && mid < to) out.push({ text: w.text, start: at(w.start), end: at(w.end), clip: c.id, media: c.mediaId!, i }); }
  }
  out.sort((a, b) => a.start - b.start || a.end - b.end); cache.set(p, out); return out;
}

/** Shots without a voice up to this many seconds are there to cover a cut, so they must not be cut themselves. */
const SHOT = 12;
/** Music, sounds and short shots on top play on when words are cut; they only get shorter. A screen recorded along with the voice is cut at the same places. With `levels`, a voice is known by its sound where nobody has written down the words. */
export function playsOn(p: Project, levels?: Levels): string[] {
  const talking = new Set(said(p).map(w => w.clip)), listen = (c: Clip) => { const l = p.media.find(m => m.id === c.mediaId)?.words ? undefined : levels?.get(c.mediaId ?? ''); return !!l?.length && sounds(l) === 'voice'; }; if (levels) for (const t of p.tracks) if (!t.muted) for (const c of t.clips) if (listen(c)) talking.add(c.id);
  const main = p.tracks.find(t => t.kind === 'visual')?.id, voices = p.tracks.flatMap(t => t.clips.filter(c => talking.has(c.id)));
  const along = (c: Clip) => voices.some(v => Math.abs(v.start - c.start) <= 3 && Math.abs(v.in - c.in) < 0.2);
  return p.tracks.flatMap(t => (t.id === main ? [] : t.clips.filter(c => !talking.has(c.id) && (c.type === 'audio' || (c.type === 'video' && c.duration <= SHOT * p.fps && !along(c)))).map(c => c.id)));
}

export type Kind = 'words' | 'pause' | 'filler' | 'repeat';
/** Something that can go. A pause has no words and comes after the word `after`. */
export interface Cut { key: string; kind: Kind; from: number; to: number; words: [number, number] | null; after: number }

/** Air that stays before a word, so that its first sound is not clipped. */
const AIR = 0.1;
/** Silence before the first word or after the last word of a clip goes with that word when it is shorter than this. */
const LEAD = 1;
/** Pauses longer than `longest` become `leave`. */
const PAUSE = { longest: 0.6, leave: 0.35 };

function plan(p: Project, gone: (Kind | null)[], keys: Map<number, string>, levels?: Levels, shorten = false, except?: Set<string>): Cut[] {
  const words = said(p), clips = new Map(p.tracks.flatMap(t => t.clips.map(c => [c.id, { c, t }]))), s = (f: number) => f / p.fps, out: Cut[] = [];
  const loud = (t: number, c: Clip) => { const l = levels?.get(c.mediaId ?? ''); if (!l) return 0; const i = Math.round((c.in + (t - s(c.start)) * c.speed) * 100); let n = 0; for (let k = i - 1; k <= i + 1; k++) n += l[2 * k + 1] ?? 0; return n; };
  // Cuts fall on whole frames. Of those next to the best moment, the quietest one is taken, but never one inside a word that stays.
  const frame = (t: number, lo: number, hi: number, c: Clip) => {
    const a = Math.ceil(lo * p.fps - 1e-6), b = Math.floor(hi * p.fps + 1e-6); if (a > b) return Math.round(((lo + hi) / 2) * p.fps) / p.fps;
    const at = Math.max(a, Math.min(b, Math.round(t * p.fps))), near = [at, at - 1, at + 1].filter(f => f >= a && f <= b); return near.reduce((x, y) => (loud(y / p.fps, c) < loud(x / p.fps, c) * 0.7 ? y : x)) / p.fps;
  };
  for (let i = 0; i < words.length; i++) {
    if (!gone[i]) { const b = words[i + 1]; if (shorten && b && !gone[i + 1]) out.push(...pause(i)); continue; }
    let j = i; while (gone[j + 1]) j++;
    const first = words[i], last = words[j], ca = clips.get(first.clip)!.c, cb = clips.get(last.clip)!.c, A = words[i - 1], B = words[j + 1], open = s(ca.start), close = s(clipEnd(cb)), before = A?.clip === first.clip, after = B?.clip === last.clip;
    const lo = Math.min(first.start, Math.max(open, A?.end ?? 0)), hi = Math.max(last.end, Math.min(close, B?.start ?? close)), x = first.start - lo, y = hi - last.end; let from: number, to: number;
    if (before && after) {
      // Of the pauses on both sides one is enough: the shorter one, or a small one when the words ran into each other.
      let keep = Math.min(x + y, Math.max(Math.min(x, y), 0.16)); if (shorten && keep > PAUSE.longest) keep = PAUSE.leave; const tail = Math.max(keep - y, Math.min(x, keep * 0.55));
      from = frame(lo + tail, lo, first.start, ca); to = frame(hi - keep + tail, last.end, hi, cb);
    } else {
      from = before ? frame(lo + Math.min(x, 0.15), lo, first.start, ca) : x < LEAD ? open : frame(first.start - AIR, lo, first.start, ca);
      to = after ? frame(hi - Math.min(y, AIR), last.end, hi, cb) : y < LEAD ? close : frame(last.end + AIR, last.end, hi, cb);
    }
    // One stretch may go for several reasons, and each can be taken back alone.
    for (let k = i; k <= j;) { let e = k; while (e < j && gone[e + 1] === gone[k] && !keys.has(e + 1)) e++; out.push({ key: keys.get(k) ?? '', kind: gone[k]!, from: k === i ? from : words[k].start, to: e === j ? to : words[e + 1].start, words: [k, e], after: k - 1 }); k = e + 1; }
    i = j;
  }
  return out.filter(c => c.to > c.from);

  function pause(i: number): Cut[] {
    const A = words[i], B = words[i + 1], key = `pause:${A.media}:${A.i}`; if (B.start - A.end <= PAUSE.longest || except?.has(key)) return [];
    const a = clips.get(A.clip)!, b = clips.get(B.clip)!; if (a !== b && (a.t !== b.t || clipEnd(a.c) !== b.c.start)) return []; // Something else is shown in between.
    const parts: [Clip, number, number][] = a === b ? [[a.c, A.end, B.start]] : [[a.c, A.end, s(clipEnd(a.c))], [b.c, s(b.c.start), B.start]], still: [number, number][] = [];
    for (const [c, x, y] of parts) for (const [q, r] of quiet(p, c, x, y, levels?.get(c.mediaId ?? ''))) { const l = still.at(-1); if (l && q - l[1] < 0.02) l[1] = r; else still.push([q, r]); }
    return still.filter(([x, y]) => y - x > PAUSE.longest).map(([x, y], n) => ({ key: n ? `${key}:${n}` : key, kind: 'pause' as const, from: Math.round((x + PAUSE.leave * 0.55) * p.fps) / p.fps, to: Math.round((y - PAUSE.leave * 0.45) * p.fps) / p.fps, words: null, after: i }));
  }
}

const floors = new WeakMap<Float32Array, number | null>();
/** Below this a file counts as quiet. Null when its speech does not stand out, for example because music plays under it. */
function floor(l: Float32Array, words: Word[]): number | null {
  const known = floors.get(l); if (known !== undefined) return known; const db = (v: number) => 20 * Math.log10(Math.max(1e-5, v)), all: number[] = [], voice: number[] = [];
  for (let i = 1; i < l.length; i += 8) all.push(l[i]); for (const w of words) for (let i = Math.floor(w.start * 100); i < w.end * 100; i += 4) voice.push(l[2 * i + 1] ?? 0);
  all.sort((a, b) => a - b); voice.sort((a, b) => a - b); const low = db(all[Math.floor(all.length * 0.1)] ?? 0), high = db(voice[voice.length >> 1] ?? 0), out = high - low < 12 ? null : 10 ** ((low + 0.4 * (high - low)) / 20); floors.set(l, out); return out;
}
/** The quiet stretches of a clip between two moments of the timeline. Without levels all of it counts as quiet. */
function quiet(p: Project, c: Clip, x: number, y: number, l?: Float32Array): [number, number][] {
  if (!l) return [[x, y]]; const limit = floor(l, p.media.find(m => m.id === c.mediaId)?.words ?? []); if (limit === null) return [];
  const at = c.start / p.fps, i = (t: number) => Math.round((c.in + (t - at) * c.speed) * 100), t = (i: number) => at + (i / 100 - c.in) / c.speed, out: [number, number][] = []; let from = i(x), noise = 0;
  // A click of the mouse is not worth keeping, so only sound of 40 ms and more ends a quiet stretch.
  for (let k = from; k < i(y); k++) if ((l[2 * k + 1] ?? 0) < limit) noise = 0; else if (++noise >= 4) { if (k - noise - from > 0) out.push([t(from), t(k - noise)]); from = k + 1; }
  if (i(y) > from) out.push([t(from), y]); return out;
}

export const cutOps = (p: Project, cuts: Cut[]): Op[] => (cuts.length ? [{ op: 'cutRanges', ranges: cuts.map(c => [c.from, c.to]), through: playsOn(p) }] : []);
/** Takes words out of the video, from the first to the last one of each run. */
export function cutRuns(p: Project, runs: [number, number][], levels?: Levels): Op[] { const gone: (Kind | null)[] = said(p).map(() => null); for (const [a, b] of runs) gone.fill('words', a, b + 1); return cutOps(p, plan(p, gone, new Map(), levels)); }
export const cutWords = (p: Project, from: number, to: number, levels?: Levels) => cutRuns(p, [[from, to]], levels);

/** Moves words, with their picture, in front of the word `to`. Nothing when they are there already. */
export function moveWords(p: Project, from: number, last: number, to: number): Op[] {
  const words = said(p), clips = new Map(p.tracks.flatMap(t => t.clips.map(c => [c.id, c]))); if (to >= from && to <= last + 1) return [];
  const seam = (k: number, next: boolean) => { const a = words[k - 1], b = words[k]; return a && b && a.clip === b.clip ? Math.round(((a.end + b.start) / 2) * p.fps) / p.fps : next && b ? clips.get(b.clip)!.start / p.fps : clipEnd(clips.get((a ?? b).clip)!) / p.fps; };
  return [{ op: 'moveRange', from: seam(from, true), to: seam(last + 1, false), at: seam(to, to < from) }];
}

// --- cleaning up ---------------------------------------------------------------------------------------------------

const FILLER = /^(u+m+|u+h+m*|e+r+m+|h+m+|m+h+m*|m{2,}|a+h+m+)$/;
/** Sounds people make while they think, in the way each language writes them. */
const FILLERS: Record<string, RegExp> = {
  en: /^e+r+$/, de: /^([äö]+h+m*|hm+)$/, fr: /^(e+u+h+|heu+|hum+)$/, es: /^(e+h+|e+h*m+)$/, pt: /^(hu+m+|hã+|ah*n+|é{2,}h*)$/, it: /^(e+h+m*|e+m+)$/, nl: /^e+h+m*$/, sv: /^([öäå]+h+m*|e+h+m*)$/, no: /^([øæå]+h+m*|e+h+m*)$/, da: /^([øæå]+h+m*|e+h+m*)$/, fi: /^(ö+h*m+|öö+)$/, pl: /^(y{2,}|e{2,}|y+m+)$/,
  ru: /^(э+|э+м+|м{2,}|хм+)$/, uk: /^(е{2,}|е+м+|м{2,}|хм+)$/, tr: /^(ı{2,}h*|ı+m{2,}|e{3,})$/, hi: /^(अ[ंँ]+|आ[ंँ]+|उ+म्म*|ह+म्म+|अ+म्म+|अ{2,})$/, ja: /^(え[えーっ]*と*|えー+|あの[ーう]+|うー+ん*|んー+|そのー+)$/, zh: /^(嗯+|呃+)$/, ko: /^(음+|으+음+|어{2,}|어음+)$/, ar: /^(ا?م{2,}|ا+ه+م*)$/, fa: /^(ا?م{2,}|ا{2,}ه*)$/, id: /^(e+h+m*|a+n+u)$/,
};
/** Real words that look like one. */
const WORDS: Record<string, RegExp> = { pt: /^um$/, de: /^um$/, is: /^um$/, ca: /^um$/ };
const plain = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}']/gu, '');
export function isFiller(text: string, language = ''): boolean { const w = plain(text), l = language.split('-')[0]; return !WORDS[l]?.test(w) && (FILLER.test(w) || !!FILLERS[l]?.test(w)); }

/** Small words that nobody says twice in a row on purpose. "very very" and "no no" are meant, and so is doubling in Hindi. */
const STUTTER = new Set('i the a an to and we in of but my she they if for with was el los un una de que y yo le les je ich wir ein eine und zu o os eu em uma di io main hum ki ke ka ko ne और मैं हम का की के को में'.split(' '));
/** The same, but these also end a thought: "I love you, you know". */
const ENDING = new Set('you it this he her them'.split(' '));
const JOIN = new Set('and or y e et und og och aur या और'.split(' ')), BEFORE = new Set('so and but if when that because then or now well okay yeah what as'.split(' '));
const STOP = /[,.!?。！？।，、…:;]["'”’)]*$/, FULL = /[.!?。！？।]["'”’)]*$/;
/** Attempts that were given up and started again: from their first word to the last one before the new start. */
function repeats(words: Said[], filler: boolean[]): [number, number][] {
  const at = words.flatMap((w, i) => (filler[i] || !plain(w.text) ? [] : [i])), n = at.map(i => plain(words[i].text)), stops = (i: number) => STOP.test(words[at[i]].text), out: [number, number][] = [];
  // "Come on, come on" is said twice on purpose. Who starts again goes on after it.
  const goesOn = (last: number) => last + 1 < n.length && (!stops(last) || !!filler[at[last] + 1]);
  const stutter = (a: number) => STUTTER.has(n[a]) || (ENDING.has(n[a]) && (!stops(a) || !a || FULL.test(words[at[a - 1]].text) || BEFORE.has(n[a - 1])));
  for (let a = 0; a < at.length;) {
    let next = 0;
    for (let b = a + 1; b < at.length && b <= a + 25 && words[at[b]].start - words[at[a]].start < 20; b++) {
      if (n[b] !== n[a]) continue; const size = b - a; let same = 0; while (same < size && b + same < n.length && n[a + same] === n[b + same]) same++;
      const whole = same === size && (size === 1 ? stutter(a) && words[at[b]].start - words[at[a]].end < 1 : size === 2 ? n[a] !== n[a + 1] && !JOIN.has(n[a + 1]) && goesOn(b + 1) : new Set(n.slice(a, b)).size > 1 && (size > 3 || goesOn(b + size - 1)));
      // Said again in slightly other words: most of the first attempt must come back in the same order. "I like the red one, I like the blue one" is a list.
      if (whole || (size >= 6 && same >= 3 && common(n.slice(a, b), n.slice(b, b + size + 3)) >= (stops(b - 1) ? 0.85 : 0.75) * size)) { next = b; break; }
    }
    if (next) { out.push([at[a], at[next] - 1]); a = next; } else a++;
  }
  return out;
}
/** How many words two lines have in common, in order. */
function common(a: string[], b: string[]): number { let row = new Array<number>(b.length + 1).fill(0); for (const x of a) { const next = [0]; b.forEach((y, j) => next.push(x === y ? row[j] + 1 : Math.max(row[j + 1], next[j]))); row = next; } return row.at(-1)!; }

export interface CleanUp { pauses?: boolean; fillers?: boolean; repeats?: boolean; /** Keys of finds that stay. */ except?: Set<string> }
/** What can be taken out without losing anything that is said. */
export function cleanUp(p: Project, o: CleanUp, levels?: Levels): Cut[] {
  const words = said(p), language = new Map(p.media.map(m => [m.id, m.language])), filler = words.map(w => isFiller(w.text, language.get(w.media))), gone: (Kind | null)[] = words.map(() => null), keys = new Map<number, string>(), key = (kind: Kind, i: number) => `${kind}:${words[i].media}:${words[i].i}`;
  if (o.fillers) filler.forEach((f, i) => { const k = key('filler', i); if (f && !o.except?.has(k)) { gone[i] = 'filler'; keys.set(i, k); } });
  if (o.repeats) for (const [a, b] of repeats(words, filler)) { const k = key('repeat', a); if (o.except?.has(k)) continue; for (let i = a; i <= b; i++) { gone[i] = 'repeat'; keys.delete(i); } keys.set(a, k); }
  return plan(p, gone, keys, levels, o.pauses, o.except);
}

// --- reading and correcting ----------------------------------------------------------------------------------------

/** Whether these words also follow each other in one file, so that they can be written differently together. */
export const inOne = (words: Said[], from: number, last: number): boolean => { const a = words[from], z = words[last]; return !!a && !!z && last >= from && a.media === z.media && z.i - a.i === last - from; };
/** Every place where exactly this is said. */
export function places(words: Said[], text: string[]): [number, number][] {
  const all = words.map(w => plain(w.text)), want = text.map(plain), n = want.length, out: [number, number][] = []; if (!want.join('')) return out;
  for (let i = 0; i + n <= all.length; i++) if (want.every((w, k) => all[i + k] === w) && inOne(words, i, i + n - 1)) { out.push([i, i + n - 1]); i += n - 1; }
  return out;
}
/** Writes words differently wherever these runs are, in the file and in the captions. No text takes them out of the script but leaves the video as it is. */
export function correct(p: Project, runs: [number, number][], text: string): Op[] {
  const words = said(p), next = text.trim(), files = new Map<string, Word[]>(), done = new Set<string>(), captions = (p.tracks.find(t => t.id === 'captions')?.clips ?? []).filter(c => c.words?.length), lines = new Map<string, { content: string; words: Word[] }>(), line = (c: Clip) => lines.get(c.id) ?? { content: c.text!.content, words: c.words! };
  // From the end of each file to its start, so that the places of the words before stay the same.
  for (const [from, last] of [...runs].filter(([a, b]) => inOne(words, a, b)).sort((a, b) => words[b[0]].i - words[a[0]].i)) {
    const old = words.slice(from, last + 1), { media, i } = old[0], file = p.media.find(m => m.id === media)!.words!; if (joinWords(old) === next) continue;
    const fresh = retime(file.slice(i, i + old.length), next), all = files.get(media) ?? file, key = `${media}:${i}`; if (!done.has(key)) files.set(media, [...all.slice(0, i), ...fresh, ...all.slice(i + old.length)]); done.add(key);
    // The new words go to the captions the old ones are in, each to the one that is there when it is spoken.
    const parts: { c: Clip; a: number; z: number; from: number }[] = [];
    old.forEach((w, k) => { for (const c of captions) { const n = line(c).words.findIndex(x => Math.abs(c.start / p.fps + x.start - w.start) < 0.15 && plain(x.text) === plain(w.text)); if (n < 0) continue; const l = parts.at(-1); if (l?.c === c) l.z = n; else parts.push({ c, a: n, z: n, from: file[i + k].start }); break; } });
    parts.forEach(({ c, a, z }, k) => { const t = line(c), mine = fresh.filter(w => { const m = (w.start + w.end) / 2; return (!k || m >= parts[k].from) && (!parts[k + 1] || m < parts[k + 1].from); }), content = swapWords(t.content, t.words.length, a, z, joinWords(mine)); if (content !== null) lines.set(c.id, { content, words: retime(t.words, content) }); });
  }
  return [...[...lines].map(([id, t]): Op => (t.content ? { op: 'updateClips', clips: [id], set: { text: { content: t.content } } } : { op: 'deleteClips', clips: [id] })), ...[...files].map(([media, w]): Op => ({ op: 'updateMedia', media, set: { words: w } }))];
}

/** A caption written differently. The same words change in the file, so that script and captions agree. A word that is only left out of the caption is still said. */
export function writeCaption(p: Project, id: string, text: string): Op[] {
  const c = p.tracks.flatMap(t => t.clips).find(x => x.id === id), ops: Op[] = [{ op: 'updateClips', clips: [id], set: { text: { content: text } } }]; if (!c?.words?.length) return ops;
  const old = c.words, next = retime(old, text), least = Math.min(old.length, next.length), same = (x?: Word, y?: Word) => x?.text === y?.text; let a = 0, b = 0;
  while (a < least && same(old[a], next[a])) a++; while (b < least - a && same(old.at(-1 - b), next.at(-1 - b))) b++;
  if (a + b === next.length) return ops; if (a + b === old.length) { if (a) a--; else b--; }
  const words = said(p), at = (w: Word) => words.find(x => Math.abs(x.start - c.start / p.fps - w.start) < 0.15 && plain(x.text) === plain(w.text)), from = at(old[a]), to = at(old[old.length - 1 - b]), all = p.media.find(m => m.id === from?.media)?.words;
  if (from && to && all && from.clip === to.clip && to.i >= from.i) ops.push({ op: 'updateMedia', media: from.media, set: { words: [...all.slice(0, from.i), ...retime(all.slice(from.i, to.i + 1), joinWords(next.slice(a, next.length - b))), ...all.slice(to.i + 1)] } });
  return ops;
}

const bare = (s: string) => plain(s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
/** Places where a word or phrase is said. The last word may be typed only in part. */
export function find(words: Said[], query: string): [number, number][] {
  const q = bare(query), out: [number, number][] = [], all = q ? words.map(w => bare(w.text)) : [];
  for (let i = 0; i < all.length; i++) { let got = '', j = i; for (; j < all.length && got.length < q.length && q.startsWith(got); j++) got += all[j]; if (all[i] && got.startsWith(q)) { out.push([i, j - 1]); i = j - 1; } }
  return out;
}

const END = /[.!?。！？।…]["'”’)]*$/;
/** Paragraphs for reading, as [first word, word after the last]. They end where a sentence ends, another file starts or someone takes a long pause. */
export function paragraphs(words: Said[]): [number, number][] {
  const out: [number, number][] = []; let from = 0;
  words.forEach((w, i) => { const next = words[i + 1], n = i + 1 - from, rest = next ? next.start - w.end : 0; if (!next || next.media !== w.media || rest > 3 || n >= 120 || (END.test(w.text) && (n >= 45 || (rest > 1.2 && n >= 12)))) { out.push([from, i + 1]); from = i + 1; } });
  return out;
}
/** Sentences, the unit people think in when they talk about a script. Very long ones end at a comma. */
export function sentences(words: Said[]): [number, number][] {
  const out: [number, number][] = []; let from = 0;
  words.forEach((w, i) => { const next = words[i + 1], n = i + 1 - from; if (!next || next.media !== w.media || END.test(w.text) || next.start - w.end > 1.2 || n >= 40 || (n >= 24 && STOP.test(w.text))) { out.push([from, i + 1]); from = i + 1; } });
  return out;
}
/** Where exactly these words are, from the word `from` to the one before `to`. Signs, capitals and accents do not matter. */
export function quote(words: Said[], from: number, to: number, text: string): [number, number][] {
  const want = bare(text), all = words.slice(from, to).map(w => bare(w.text)), out: [number, number][] = []; if (!want) return out;
  for (let i = 0; i < all.length; i++) { let got = '', j = i; if (!all[i]) continue; while (j < all.length && got.length < want.length) got += all[j++]; if (got === want) { out.push([from + i, from + j - 1]); i = j - 1; } }
  return out;
}
