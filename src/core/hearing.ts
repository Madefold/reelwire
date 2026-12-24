import { fitWords } from './captions.ts';
import { merge, missing, type Range } from './ranges.ts';
import { clipEnd, type Media, type Project, type Word } from './types.ts';

/** Turns what a speech model writes into words with times that can be cut at. Loudness is RMS, 100 values per second. */

const db = (v: number) => 20 * Math.log10(Math.max(1e-5, v)), at = (sorted: number[], share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
export function loudness(audio: Float32Array, rate = 16000): Float32Array { const step = rate / 100, out = new Float32Array(Math.ceil(audio.length / step)); for (let i = 0; i < out.length; i++) { let e = 0; const a = i * step, b = Math.min(audio.length, a + step); for (let k = a; k < b; k++) e += audio[k] * audio[k]; out[i] = Math.sqrt(e / (b - a)); } return out; }
/** Where to end a piece of sound: the quietest moment of its last seconds, so that no word is torn apart. */
export function quietest(level: Float32Array, from: number, to: number): number { let best = to, least = Infinity; for (let i = Math.round(from * 100); i + 10 <= to * 100; i += 2) { let n = 0; for (let k = i; k < i + 10; k++) n += level[k] ?? 0; if (n < least) { least = n; best = (i + 5) / 100; } } return best; }

/** Notes such as [Music], (applause) or ♪ are not words. */
function spoken(words: Word[]): Word[] {
  const out: Word[] = []; let skip = '';
  for (const w of words) {
    const text = w.text.trim(); if (!text) continue;
    if (skip) { if (text.includes(skip)) skip = ''; continue; }
    const open = text.match(/^[[(♪*]/)?.[0]; if (open) { const close = open === '[' ? ']' : open === '(' ? ')' : open; if (!text.slice(1).includes(close) && words.some(x => x !== w && x.text.includes(close))) skip = close; continue; }
    // "don" + "'t" and "well" + "," come as two parts.
    const last = out.at(-1); if (last && /^[-.,'’%:;!?।…。、！？」』)\]]/.test(text)) { last.text += text; last.end = Math.max(last.end, w.end); } else if (!/^[\p{P}\p{S}]+$/u.test(text)) out.push({ text, start: w.start, end: w.end });
  }
  return out;
}

const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, '');
/** A speech model that has lost its way writes the same words again and again, with times that leave no room for them. */
function unstuck(words: Word[]): Word[] {
  const out: Word[] = [], n = words.map(w => bare(w.text));
  for (let i = 0; i < words.length;) {
    let jump = 0;
    for (let size = 1; size <= 8 && !jump && i + size <= n.length; size++) { let times = 1; while (i + (times + 1) * size <= n.length && n.slice(i, i + size).every((x, k) => x === n[i + times * size + k])) times++; const took = words[i + times * size - 1].end - words[i].start; if (times >= 4 && (took / (times * size) < 0.12 || (size > 2 && times > 4))) { out.push(...words.slice(i, i + size)); jump = times * size; } }
    if (jump) i += jump; else out.push(words[i++]);
  }
  return out;
}

/** The models notice a word about this many seconds after it began. Measured with recordings whose times are known. */
const LATE = 0.19;
/** Between two words: the first one ends at `a`, the next one begins at `b`. */
interface Seam { a: number; b: number; cost: number }

/**
 * Gives words the times at which they can really be heard. The model lets a word last until the next one begins, pauses included, and is
 * up to a third of a second off. So every seam between two words looks for a pause or a soft moment nearby, in the way that leaves every
 * word a likely length.
 */
export function settle(raw: Word[], level: Float32Array): Word[] {
  const total = level.length / 100, words = unstuck(fitWords(spoken(raw).map(w => ({ ...w, start: Math.max(0, w.start - LATE), end: Math.max(0.02, w.end - LATE) })), total)); if (!words.length) return [];
  for (let i = 0; i < words.length; i++) { const w = words[i], b = words[i - 1]; if (b && w.start < b.start) w.start = b.start; if (b && w.start < b.end) b.end = w.start; w.end = Math.max(w.end, w.start + 0.02); }
  const peak = (a: number, b: number) => { let m = 0; for (let i = Math.max(0, Math.floor(a * 100)); i < Math.min(level.length, Math.ceil(b * 100)); i++) m = Math.max(m, level[i]); return m; };
  const loud = db(at(words.map(w => peak(w.start, w.end)).sort((a, b) => a - b), 0.5)), still = db(at([...level].sort((a, b) => a - b), 0.1)), limit = 10 ** (Math.max(still + 0.35 * (loud - still), loud - 38) / 20);
  if (loud - still < 12) return done(words.filter(w => peak(w.start, w.end) > 0.0015)); // Music or noise all the way through.
  const quiet: [number, number][] = [], heard = new Uint32Array(level.length + 1); let from = -1;
  for (let i = 0; i <= level.length; i++) { const soft = i < level.length && level[i] < limit; if (i < level.length) heard[i + 1] = heard[i] + (soft ? 0 : 1); if (soft) { if (from < 0) from = i; } else if (from >= 0) { if (i - from >= 5) quiet.push([from / 100, i / 100]); from = -1; } }
  const sound = (a: number, b: number) => (heard[Math.max(0, Math.min(level.length, Math.round(b * 100)))] - heard[Math.max(0, Math.min(level.length, Math.round(a * 100)))]) / 100, pauses = quiet.filter(q => q[1] - q[0] >= 0.12);
  const least = (w: Word) => Math.min(0.32, 0.05 + 0.022 * [...w.text].reduce((n, c) => n + (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(c) ? 3 : 1), 0));

  const seams = (t: number): Seam[] => {
    const out: Seam[] = []; for (const [a, b] of quiet) { const far = t < a ? a - t : t > b ? t - b : 0; if (far <= 0.45) out.push({ a, b, cost: (far / 0.12) ** 2 - Math.min(4, 8 * (b - a)) }); }
    for (let i = Math.max(1, Math.round((t - 0.12) * 100)); i <= Math.min(level.length - 1, (t + 0.12) * 100); i++) out.push({ a: i / 100, b: i / 100, cost: ((i / 100 - t) / 0.1) ** 2 + Math.max(-3.5, (db((level[i - 1] + level[i] + (level[i + 1] ?? 0)) / 3) - loud) / 8) });
    return out.length ? out : [{ a: t, b: t, cost: 0 }];
  };
  const fit = (w: Word, a: number, b: number) => { const s = sound(a, b), short = least(w) - s; let cost = b <= a ? 60 : s < 0.02 ? 25 : short > 0 ? (short / 0.04) ** 2 : 0; for (const q of pauses) if (q[0] > a + 0.02 && q[1] < b - 0.02) cost += 2 + 8 * (q[1] - q[0]); return cost; };
  const near = (t: number, ends: boolean): Seam[] => [{ a: t, b: t, cost: 1 }, ...quiet.filter(q => (ends ? q[0] : q[1]) > t - 0.5 && (ends ? q[0] : q[1]) < t + 0.5).map(([a, b]) => ({ a, b, cost: (Math.abs((ends ? a : b) - t) / 0.2) ** 2 }))];
  const chain: { seam: Seam; cost: number; before: number }[][] = [near(words[0].start, false).map(seam => ({ seam, cost: seam.cost, before: -1 }))];
  words.forEach((w, i) => {
    const last = chain[i], next = words[i + 1] ? seams(words[i + 1].start) : near(Math.min(total, w.end), true);
    chain.push(next.map(seam => { let cost = Infinity, before = 0; last.forEach((l, k) => { if (l.cost >= cost) return; const c = l.cost + fit(w, l.seam.b, seam.a); if (c < cost) { cost = c; before = k; } }); return { seam, cost: cost + seam.cost, before }; }));
  });
  const path: Seam[] = []; let k = chain.at(-1)!.reduce((b, x, i, l) => (x.cost < l[b].cost ? i : b), 0); for (let i = chain.length - 1; i >= 0; i--) { path[i] = chain[i][k].seam; k = chain[i][k].before; }

  const out: Word[] = [];
  words.forEach((w, i) => {
    let start = path[i].b, end = Math.max(start + 0.02, path[i + 1].a); if (sound(start, end) < 0.02) return; // Words where nothing can be heard were made up.
    // What sounds between two pauses. A word is the first of these, and the next one too when it would be too short alone. Breaths and claps after it are not part of it.
    const parts: [number, number][] = []; let from = start; for (const q of pauses) if (q[1] > start && q[0] < end) { if (sound(from, q[0]) >= 0.03) parts.push([from, q[0]]); from = Math.max(from, q[1]); } if (sound(from, end) >= 0.03) parts.push([from, end]);
    if (parts.length > 1) { let k = 0; [start, end] = parts[0]; while (sound(start, end) < least(w) * 0.7 && parts[k + 1] && parts[k + 1][0] - end < 0.3) end = parts[++k][1]; } else if (parts[0]) [start, end] = parts[0];
    out.push({ text: w.text, start, end });
  });
  return done(out);
}
const done = (words: Word[]) => words.map((w, i) => { const start = Math.max(0, Math.round(w.start * 1000) / 1000), next = words[i + 1]?.start ?? Infinity; return { text: w.text, start, end: Math.max(start + 0.02, Math.round(Math.min(next, w.end) * 1000) / 1000) }; });

const known = new WeakMap<Float32Array, Sound>();
type Sound = 'voice' | 'music' | 'effect';
/** People pause while they speak. Music fills its quiet moments. */
export function sounds(levels: Float32Array): Sound { let s = known.get(levels); if (!s) known.set(levels, (s = listenTo(levels))); return s; }
const averages = (levels: Float32Array) => { const rms: number[] = []; for (let i = 1; i < levels.length; i += 2) rms.push(levels[i]); return rms; };
/** Softer than this is a pause. */
const pauseBelow = (rms: number[]) => at([...rms].sort((a, b) => a - b), 0.9) / 16;
/** Softer than this is a pause, also in a room that is not silent. Null when nothing stands out: music, an engine, rain. */
export function quietBelow(levels: Float32Array): number | null { const all = averages(levels).sort((a, b) => a - b), low = db(at(all, 0.1)), high = db(at(all, 0.95)); return high - low < 10 ? null : 10 ** (Math.max(low + 0.35 * (high - low), high - 38) / 20); }
/** When something can be heard, in seconds. For voices that is when somebody speaks. */
export function speaking(levels: Float32Array): Range[] {
  const rms = averages(levels), limit = pauseBelow(rms), out: Range[] = []; let from = -1;
  for (let i = 0; i <= rms.length; i++) { const on = i < rms.length && rms[i] >= limit; if (on && from < 0) from = i; if (!on && from >= 0) { out.push([from / 100, i / 100]); from = -1; } }
  return merge(out, 0.2).filter(([a, b]) => b - a >= 0.15);
}
function listenTo(levels: Float32Array): Sound {
  const rms = averages(levels); if (rms.length < 150) return 'effect';
  const limit = pauseBelow(rms); let a = 0, z = rms.length; while (a < z && rms[a] < limit) a++; while (z > a && rms[z - 1] < limit) z--;
  let run = 0, rest = 0; for (let i = a; i < z; i++) { const soft = (rms[i - 1] ?? 0) + rms[i] + (rms[i + 1] ?? 0) < 3 * limit; if (soft) run++; if (!soft || i === z - 1) { if (run >= 20) rest += run; run = 0; } }
  return rest > 0.17 * (z - a) && beat(rms.slice(a, z)) < 0.7 ? 'voice' : z - a < 300 ? 'effect' : 'music';
}
/** How much a sound repeats itself at a steady pace. Drum loops have pauses too, but they reach 0.8 to 1, and voices stay under 0.55. */
function beat(rms: number[]): number {
  const n = Math.min(rms.length, 6000), mean = rms.slice(0, n).reduce((s, v) => s + Math.sqrt(v), 0) / n, x = rms.slice(0, n).map(v => Math.sqrt(v) - mean); let best = 0;
  for (let lag = 20; lag <= Math.min(480, n / 3); lag++) { let s = 0, p = 0, q = 0; for (let i = 0; i + lag < n; i++) { s += x[i] * x[i + lag]; p += x[i] * x[i]; q += x[i + lag] * x[i + lag]; } best = Math.max(best, s / Math.sqrt(p * q || 1)); }
  return best;
}
/** The files whose words belong to the script: the footage, and sounds that are a voice. */
export function voices(p: Project, levels: Map<string, Float32Array>): string[] {
  const main = p.tracks.find(t => t.kind === 'visual')?.id, out = new Set<string>();
  for (const t of p.tracks) if (!t.muted) for (const c of t.clips) { const m = p.media.find(x => x.id === c.mediaId); if (!m || (m.kind !== 'audio' && !(m.kind === 'video' && m.hasAudio)) || (!c.volume && !c.keyframes.volume?.length)) continue; const l = levels.get(m.id); if (m.words?.length || t.id === main || !l?.length || sounds(l) === 'voice') out.add(m.id); }
  return [...out];
}

/** The parts of a file that are on the timeline and have not been listened to. Small files, and those that are used for the most part, are taken whole. */
export function unheard(p: Project, m: Media): Range[] {
  const used = merge(p.tracks.flatMap(t => t.clips.filter(c => c.mediaId === m.id).map((c): Range => [Math.max(0, c.in - 1), Math.min(m.duration, c.in + ((clipEnd(c) - c.start) / p.fps) * c.speed + 1)]))), all = used.reduce((n, [a, b]) => n + b - a, 0);
  return missing(all && (m.duration < 180 || all > 0.6 * m.duration) ? [[0, m.duration]] : used, m.heard ?? []);
}
/** Adds the words of a newly heard stretch to those that are known. */
export const weave = (old: Word[], fresh: Word[], from: number, to: number): Word[] => [...old.filter(w => { const m = (w.start + w.end) / 2; return m < from || m >= to; }), ...fresh].sort((a, b) => a.start - b.start);
