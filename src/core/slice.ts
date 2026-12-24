import { keepWords, spread } from './captions.ts';
import { fadeFor } from './sound.ts';
import { clipEnd, newId, type Clip, type Keyframe, type Project, type Word } from './types.ts';

/** Cutting one clip into parts, and copying it. Nothing here knows about tracks. */

/** The part of a clip between two offsets (in frames from its start), as a clip of its own. */
export function slice(p: Project, c: Clip, from: number, to: number, id: string): Clip {
  const dt = from / p.fps, keyframes: Record<string, Keyframe[]> = {};
  for (const [prop, keys] of Object.entries(c.keyframes)) {
    const moved = keys.map(k => ({ ...k, t: k.t - dt }));
    const before = moved.filter(k => k.t < 0).at(-1);
    keyframes[prop] = [...(before ? [before] : []), ...moved.filter(k => k.t >= 0)];
  }
  const out: Clip = { ...c, id, start: c.start + from, duration: to - from, in: c.in + dt * c.speed, keyframes };
  if (from > 0) { delete out.transition; delete out.animIn; out.fadeIn = 0; }
  if (to < c.duration) { delete out.animOut; out.fadeOut = 0; }
  return out;
}

export const isCaption = (c: Clip, track: string) => c.type === 'text' && (track === 'captions' || !!c.words?.length);
export const titleOf = (text: string) => text.split('\n')[0].slice(0, 40) || 'Text';
const middle = (w: Word) => (w.start + w.end) / 2;
/** The words of a caption with their times. Imported captions have none, so each word gets a share that fits its length. */
export const wordsOf = (p: Project, c: Clip) => (c.words?.length ? c.words : spread(c.text!.content, c.duration / p.fps));

/** Leaves a caption only some of its words. `move` turns old times into new ones. */
function say(p: Project, part: Clip, c: Clip, words: Word[], keep: boolean[], move: (t: number) => number): Clip {
  const content = keepWords(c.text!.content, words, keep), len = part.duration / p.fps, at = (t: number) => Math.min(len, Math.max(0, move(t)));
  const out: Clip = { ...part, name: titleOf(content), text: { ...c.text!, content } };
  if (c.words?.length) out.words = words.filter((_, i) => keep[i]).map(w => ({ ...w, start: at(w.start), end: at(w.end) }));
  return out;
}

/** Both sides of a cut. The words of a caption go to the side they are spoken on; a side without words is null. */
export function halves(p: Project, c: Clip, offset: number, id: string, caption: boolean): [Clip | null, Clip | null] {
  const a = slice(p, c, 0, offset, c.id), b = slice(p, c, offset, c.duration, id); if (!caption) return [a, b];
  const at = offset / p.fps, words = wordsOf(p, c), left = words.map(w => middle(w) < at), right = left.map(l => !l);
  return [left.includes(true) ? say(p, a, c, words, left, t => t) : null, right.includes(true) ? say(p, b, c, words, right, t => t - at) : null];
}

/** What is left when stretches of time (in timeline frames) are taken out of a title, a picture or a song that plays on: one clip, only shorter. */
export function squeeze(p: Project, c: Clip, cuts: [number, number][], caption: boolean): Clip | null {
  const gone = (f: number) => cuts.reduce((s, [a, b]) => s + Math.max(0, Math.min(f, b) - Math.max(a, c.start)), 0), duration = c.duration - gone(clipEnd(c));
  if (duration <= 0) return null; if (duration === c.duration) return c;
  const move = (t: number) => t - gone(c.start + t * p.fps) / p.fps, out: Clip = { ...c, duration, keyframes: Object.fromEntries(Object.entries(c.keyframes).map(([k, v]) => [k, v.map(f => ({ ...f, t: move(f.t) }))])) };
  // A song that loses its own ending would stop in the middle of a note.
  const file = c.type === 'audio' && c.fadeOut < 0.3 ? p.media.find(m => m.id === c.mediaId) : undefined, stop = (d: number) => c.in + (d / p.fps) * c.speed;
  if (file && stop(c.duration) > file.duration - 0.5 && stop(duration) < file.duration - 0.3) out.fadeOut = fadeFor(duration / p.fps);
  if (!caption) return out;
  const words = wordsOf(p, c), keep = words.map(w => { const f = c.start + middle(w) * p.fps; return !cuts.some(([a, b]) => f >= a && f < b); });
  return keep.includes(true) ? say(p, out, c, words, keep, move) : null;
}

/** Where a moment of the timeline is after an edit, and the main clip that now carries it. Null when it was cut away. */
export type Where = (frame: number) => { at: number; on: string } | null;
/**
 * A caption whose speech moved. The words that were cut away are left out, and when the speech was torn apart the caption
 * stays with the larger part. Null when no word is left.
 */
export function remap(p: Project, c: Clip, where: Where): Clip | null {
  const words = wordsOf(p, c), was = words.map(w => c.start + middle(w) * p.fps), now = was.map(where), runs: number[][] = [];
  now.forEach((n, i) => { if (!n) return; const r = runs.at(-1), l = r?.at(-1); if (r && l === i - 1 && (now[l]!.on === n.on || Math.abs(n.at - was[i] - now[l]!.at + was[l]) < 1)) r.push(i); else runs.push([i]); });
  if (!runs.length) return null; const run = runs.reduce((a, b) => (b.length > a.length ? b : a)), first = run[0], last = run.at(-1)!, shift = Math.round(now[first]!.at - was[first]);
  if (run.length === words.length && Math.abs(now[last]!.at - was[last] - now[first]!.at + was[first]) < 1) return shift ? { ...c, start: Math.max(0, c.start + shift) } : c;
  // The edges of a word move with its middle. At a new speed they also come closer or go further apart.
  const pace = first < last ? (now[last]!.at - now[first]!.at) / Math.max(1e-6, was[last] - was[first]) : 1, move = (i: number, t: number) => now[i]!.at + (t - middle(words[i])) * p.fps * pace;
  const start = Math.max(0, Math.round(move(first, first ? words[first].start : 0))), end = Math.max(start + 1, Math.round(move(last, last < words.length - 1 ? words[last].end : c.duration / p.fps)));
  const moved = words.map((w, i) => (run.includes(i) ? { ...w, start: (move(i, w.start) - start) / p.fps, end: (move(i, w.end) - start) / p.fps } : w));
  return say(p, { ...c, start, duration: end - start }, c, moved, words.map((_, i) => run.includes(i)), t => t);
}

/** The same clip again with ids of its own, keyframes of effects included. */
export function copyClip(c: Clip): Clip {
  const fx = new Map(c.effects.map(e => [e.id, newId('fx')])), key = (k: string) => { const [id, ...rest] = k.split('.'); return rest.length && fx.has(id) ? [fx.get(id), ...rest].join('.') : k; };
  return { ...c, id: newId('c'), effects: c.effects.map(e => ({ ...e, id: fx.get(e.id)! })), keyframes: Object.fromEntries(Object.entries(c.keyframes).map(([k, v]) => [key(k), v])) };
}
