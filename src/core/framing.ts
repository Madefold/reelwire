import type { Op } from './ops.ts';
import { slice } from './slice.ts';
import { clipEnd, newId, type Clip, type Keyframe, type Project } from './types.ts';

/**
 * Keeps the person who matters inside a frame of another shape, the way someone behind a camera would: still for as long as
 * possible, a smooth move when it is needed, and a jump where the picture jumps too.
 */

/** A face at one moment. Places and sizes are fractions of the picture. */
export interface Look { x: number; y: number; w: number; h: number; sure: number; /** How much the mouth and the face move, 0 to 1. People who talk move more than people who listen. */ lively: number }
/** What a file shows at a moment, in seconds. `cut` is the exact time of the first picture of a new shot. */
export interface Seen { t: number; faces: Look[]; cut?: number }
/** A shot, in seconds, and where the middle of the frame is during it as a fraction of the picture. Without a face there is no path. */
export interface Shot { from: number; to: number; path: Keyframe[] | null }

/** A face may wander this far from the middle before the frame follows, as a fraction of the frame. */
const LOOSE = 0.09;
/** Seconds: a stay shorter than this is part of a longer walk. */
const STAY = 0.8;
/** Seconds: getting from one place to another in less than this is one move, not a walk. */
const QUICK = 1.6;
/** Seconds of clearly livelier talk before the frame changes to somebody else. */
const CHANGE = 0.7;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)), mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };

/** The same faces over time: one list per person, with nothing where the face was not found. */
function people(seen: Seen[]): (Look | null)[][] {
  const all: { at: (Look | null)[]; last: Look; when: number }[] = [];
  seen.forEach((s, i) => {
    const free = new Set(all);
    for (const f of [...s.faces].sort((a, b) => b.sure - a.sure)) {
      let best: (typeof all)[number] | null = null, near = 1.2;
      for (const q of free) { const d = Math.hypot((f.x - q.last.x) / q.last.w, (f.y - q.last.y) / q.last.h); if (d < near && s.t - q.when < 2 && f.w < q.last.w * 2 && f.w > q.last.w / 2) { near = d; best = q; } }
      if (best) free.delete(best); else all.push((best = { at: seen.map(() => null), last: f, when: s.t }));
      best.at[i] = f; best.last = f; best.when = s.t;
    }
  });
  const known = all.map(q => q.at.filter(f => !!f)).map((l, i) => ({ at: held(all[i].at, seen), n: l.length, size: median(l.map(f => f.w * f.h)), sure: mean(l.map(f => f.sure)) })).filter(q => q.n >= Math.min(8, Math.max(1, seen.length * 0.4)));
  // Passers-by in the background, posters and the backs of heads are not who the video is about.
  const big = Math.max(...known.map(q => q.size)), sure = Math.max(...known.map(q => q.sure)); return known.filter(q => q.size > big * 0.3 && q.sure > sure - 0.12).map(q => q.at);
}

/** Somebody who turns away for a moment is still there. */
function held(at: (Look | null)[], seen: Seen[]): (Look | null)[] { const near = (i: number, step: 1 | -1) => { for (let k = i; seen[k] && Math.abs(seen[k].t - seen[i].t) <= 1; k += step) if (at[k]) return at[k]; return null; }; return at.map((f, i) => f ?? near(i, -1) ?? near(i, 1)); }

/** Who the frame is on at each moment, or -1 when everyone fits into it. */
function choose(seen: Seen[], who: (Look | null)[][], view: number, axis: 'x' | 'y'): number[] {
  if (who.length === 1) return seen.map(() => 0); const side = axis === 'x' ? 'w' : 'h';
  const fits = seen.filter((_, i) => { const f = who.map(q => q[i]).filter(q => !!q); return !f.length || Math.max(...f.map(q => q[axis] + q[side] * 0.7)) - Math.min(...f.map(q => q[axis] - q[side] * 0.7)) <= view; }); if (fits.length > seen.length * 0.9) return seen.map(() => -1);
  const step = seen.length > 1 ? median(seen.slice(1).map((s, i) => s.t - seen[i].t)) : 0.2, n = Math.max(1, Math.round(1 / step)), size = who.map(q => median(q.filter(f => !!f).map(f => f.w * f.h))), big = Math.max(...size);
  const life = who.map(q => q.map((_, i) => { const near = q.slice(Math.max(0, i - n), i + n + 1).filter(f => !!f); return near.length ? mean(near.map(f => Math.min(0.6, f.lively))) : 0; }));
  const worth = seen.map((_, i) => { const all = life.reduce((s, l) => s + l[i], 0.02); return who.map((q, k) => (life[k][i] / all + (0.15 * size[k]) / big - (q[i] ? 0 : 0.5)) * step); });
  // The best way through all moments when every change has its price.
  let sum = worth[0]; const from: number[][] = [];
  for (let i = 1; i < seen.length; i++) { const top = sum.indexOf(Math.max(...sum)), back = sum.map((v, k) => (sum[top] - CHANGE > v ? top : k)); from.push(back); sum = worth[i].map((v, k) => v + (back[k] === k ? sum[k] : sum[top] - CHANGE)); }
  const out = [sum.indexOf(Math.max(...sum))]; for (let i = from.length - 1; i >= 0; i--) out.unshift(from[i][out[0]]); return out;
}

/** How the frame moves so that `f`, a value for every moment, stays near its middle. */
function camera(t: number[], f: number[], from: number, to: number, view: number, before: number | null): Keyframe[] {
  const loose = LOOSE * view, at = (v: number) => clamp(v, view / 2, 1 - view / 2), calm = f.map((_, i) => median(f.slice(Math.max(0, i - 2), i + 3))), stays: { from: number; to: number; at: number }[] = [];
  for (let i = 0; i < calm.length;) {
    let lo = calm[i], hi = lo, j = i + 1; while (j < calm.length && Math.max(hi, calm[j]) - Math.min(lo, calm[j]) <= 2 * loose) { lo = Math.min(lo, calm[j]); hi = Math.max(hi, calm[j]); j++; }
    // Where the face is most of the time, as long as it also stays in view the rest of the time.
    let v = at(clamp(median(calm.slice(i, j)), hi - 1.3 * loose, lo + 1.3 * loose)); if (!i && before !== null && before >= hi - 1.3 * loose && before <= lo + 1.3 * loose) v = before;
    stays.push({ from: i ? (t[i - 1] + t[i]) / 2 : from, to: j < t.length ? (t[j - 1] + t[j]) / 2 : to, at: v }); i = j;
  }
  // A move right next to a cut only looks nervous, unless the face would leave the frame.
  const nervous = (s: typeof stays[number], next: typeof stays[number]) => s.to - s.from < 1 && Math.abs(s.at - next.at) < 0.35 * view;
  while (stays.length > 1 && nervous(stays[0], stays[1])) stays[1].from = stays.shift()!.from;
  while (stays.length > 1 && nervous(stays.at(-1)!, stays.at(-2)!)) stays.at(-2)!.to = stays.pop()!.to;
  // Nobody would notice why it moves for less than this.
  for (let i = 1; i < stays.length;) if (Math.abs(stays[i].at - stays[i - 1].at) < loose * 0.8) stays[i - 1].to = stays.splice(i, 1)[0].to; else i++;
  const keys: Keyframe[] = [{ t: from, v: stays[0].at }], last = stays.length - 1, middle = (s: typeof stays[number]) => (s.from + s.to) / 2;
  for (let i = 0; i < last;) {
    const next = stays.findIndex((s, k) => k > i && (k === last || s.to - s.from >= STAY)), s = stays[i], e = stays[next], gap = e.from - s.to;
    if (gap < QUICK) {
      const more = Math.max(0.2, clamp(0.4 + (0.9 * Math.abs(e.at - s.at)) / view, 0.4, 1.1) - gap);
      keys.push({ t: Math.max(s.to - more * 0.6, i ? middle(s) : s.from), v: s.at, ease: 'inOut' }, { t: Math.min(e.from + more * 0.4, next < last ? middle(e) : e.to), v: e.at });
    }
    // Somebody who walks: the frame goes along without stopping.
    else keys.push({ t: Math.max(s.from, s.to - 0.3), v: s.at }, ...stays.slice(i + 1, next).map(m => ({ t: middle(m), v: m.at })), { t: Math.min(e.to, e.from + 0.3), v: e.at });
    i = next;
  }
  return keys.filter((k, i) => !i || k.t > keys[i - 1].t + 1e-6 || k.v !== keys[i - 1].v);
}

/** Where the frame looks in every shot. `view` is how much of the picture it shows along `axis`, 0 to 1. */
export function aim(seen: Seen[], view: number, axis: 'x' | 'y' = 'x', end = seen.at(-1)?.t ?? 0): Shot[] {
  const starts = seen.flatMap((s, i) => (!i || s.cut !== undefined ? [i] : [])), out: Shot[] = []; let before: number | null = null;
  starts.forEach((a, n) => {
    const part = seen.slice(a, starts[n + 1]), from = part[0].cut ?? part[0].t, to = seen[starts[n + 1]]?.cut ?? end, who = people(part); if (to <= from) return;
    if (!who.length) { out.push({ from, to, path: null }); before = null; return; }
    // Faces sit above the middle of a wide frame, where the eyes of a portrait are.
    const chosen = choose(part, who, view, axis), where = (f: Look) => (axis === 'x' ? f.x : f.y + 0.1 * view), place = (i: number) => { const f = (chosen[i] < 0 ? who.map(q => q[i]) : [who[chosen[i]][i]]).filter(q => !!q).map(where); return f.length ? (Math.min(...f) + Math.max(...f)) / 2 : null; };
    const path: Keyframe[] = []; let at: number | null = before;
    for (let i = 0; i < part.length;) {
      let j = i; while (j < part.length && chosen[j] === chosen[i]) j++;
      const t: number[] = [], f: number[] = []; for (let k = i; k < j; k++) { const v = place(k); if (v !== null) { t.push(part[k].t); f.push(v); } }
      const x = i ? part[i].t : from, y = j < part.length ? part[j].t : to;
      if (f.length) { const keys = camera(t, f, x, y, view, at); if (path.length) path[path.length - 1].ease = 'hold'; path.push(...keys); at = keys.at(-1)!.v; } i = j;
    }
    out.push({ from, to, path }); before = at;
  });
  return out;
}

/** A part of a clip, in frames from its start, and how the clip has to move there. */
export interface Part { from: number; to: number; prop: 'x' | 'y'; keys: Keyframe[] | null }
/** Along which side a clip that fills the frame sticks out of it, and which part of that side is in view. Null when nothing sticks out. */
export function overhang(p: Project, c: Clip): { prop: 'x' | 'y'; view: number } | null {
  const m = p.media.find(x => x.id === c.mediaId); if (c.type !== 'video' || !m?.width || !m.height) return null;
  const k = Math.max(p.width / m.width, p.height / m.height) * c.scale, x = p.width / (m.width * k), y = p.height / (m.height * k), view = Math.min(x, y); return view < 0.97 ? { prop: x <= y ? 'x' : 'y', view } : null;
}
/** What each clip has to do so that it shows the faces in it. Clips are taken in the order they are played, so that a face stays in its place over a cut. */
export function follow(p: Project, clips: Clip[], seen: (media: string) => Seen[]): Map<string, Part[]> {
  const out = new Map<string, Part[]>(); let run: { c: Clip; seen: Seen[] }[] = [], shape: { prop: 'x' | 'y'; view: number } | null = null;
  const flush = () => {
    if (!shape || !run.length) return; const { prop, view } = shape, last = run.at(-1)!.c;
    for (const s of aim(run.flatMap(r => r.seen), view, prop, clipEnd(last) / p.fps)) {
      const c = run.findLast(r => r.c.start / p.fps <= s.from + 1e-3)!.c, t0 = c.start / p.fps, from = Math.max(0, Math.round(s.from * p.fps) - c.start), to = Math.min(c.duration, Math.round(s.to * p.fps) - c.start); if (to <= from) continue;
      // Times are cut off a little early: a key that comes one frame late shows the new shot at the old place.
      const keys = s.path?.map((k): Keyframe => ({ ...k, t: Math.max(0, Math.floor((k.t - t0) * 1000 - 1) / 1000), v: Math.round(((0.5 - k.v) / view) * 1e4) / 1e4 || 0 })) ?? null; out.set(c.id, [...(out.get(c.id) ?? []), { from, to, prop, keys }]);
    }
    run = [];
  };
  for (const c of [...clips].sort((a, b) => a.start - b.start)) {
    const o = overhang(p, c); if (!o) { flush(); shape = null; continue; } if (!shape || shape.prop !== o.prop || Math.abs(shape.view - o.view) > 1e-3) { flush(); shape = o; }
    const to = c.in + (c.duration / p.fps) * c.speed, at = (t: number) => c.start / p.fps + (t - c.in) / c.speed, all = seen(c.mediaId!), before = Math.max(0, all.findLastIndex(s => s.t <= c.in)), first = (all[before + 1]?.cut ?? Infinity) <= c.in + 1e-3 ? before + 1 : before, part = all.slice(first).filter(s => s.t < to);
    run.push({ c, seen: part.map((s, i): Seen => ({ t: Math.max(c.start / p.fps, at(s.t)), faces: s.faces, ...(!i ? { cut: c.start / p.fps } : s.cut !== undefined && s.cut > c.in ? { cut: at(s.cut) } : {}) })) });
  }
  flush(); return out;
}

/** One list of keys for a whole clip. Shots without a face show the middle. */
function whole(parts: Part[], fps: number): Keyframe[] {
  const keys: Keyframe[] = [];
  for (const s of parts) { const l = keys.at(-1), next = s.keys?.length ? s.keys : [{ t: s.from / fps, v: 0 }]; if (l) l.ease = 'hold'; keys.push(...next.map(k => ({ ...k }))); }
  // A key that repeats the one before says nothing.
  return keys.filter((k, i) => !i || k.v !== keys[i - 1].v || (keys[i + 1] && keys[i + 1].v !== k.v && k.ease !== 'hold'));
}
const still = (keys: Keyframe[]) => keys.every(k => k.v === keys[0].v);
/** Makes clips fill the frame and stay on the faces in them. */
export function followOps(p: Project, found: Map<string, Part[]>): Op[] {
  return [...found].filter(([, parts]) => parts.some(s => s.keys)).flatMap(([id, parts]): Op[] => {
    const keys = whole(parts, p.fps), { prop } = parts[0], other = prop === 'x' ? 'y' : 'x', fixed = still(keys);
    return [{ op: 'updateClips', clips: [id], set: { fit: 'cover', [prop]: fixed ? keys[0].v : 0, [other]: 0 } }, { op: 'setKeyframes', clip: id, prop, keys: fixed ? [] : keys }, { op: 'setKeyframes', clip: id, prop: other, keys: [] }];
  });
}
/** The same for a clip outside of a project: shots without a face become clips of their own that show the whole picture. */
export function divide(p: Project, c: Clip, parts: Part[], least = 1): Clip[] {
  if (!parts.length) return [{ ...c, fit: 'blur', x: 0, y: 0 }];
  const groups: Part[][] = []; for (const s of parts) { const g = groups.at(-1); if (g && (!!g[0].keys === !!s.keys || s.to - s.from < least * p.fps)) g.push(s); else groups.push([s]); }
  return groups.map((g, i) => {
    const from = i ? g[0].from : 0, to = groups[i + 1]?.[0].from ?? c.duration, cut = groups.length > 1 ? slice(p, c, from, to, i ? newId('c') : c.id) : c; if (!g.some(s => s.keys)) return { ...cut, fit: 'blur', x: 0, y: 0 };
    const { prop } = g[0], keys = whole(g, p.fps).map(k => ({ ...k, t: Math.max(0, k.t - from / p.fps) })), fixed = still(keys), { x: _x, y: _y, ...rest } = cut.keyframes; return { ...cut, fit: 'cover', x: 0, y: 0, ...(fixed ? { [prop]: keys[0].v, keyframes: rest } : { keyframes: { ...rest, [prop]: keys } }) };
  });
}
