import { COVER, WIDE, isTall } from './cover.ts';
import { transitionWindow } from './evaluate.ts';
import { uses } from './fonts.ts';
import { quietBelow, sounds } from './hearing.ts';
import { applyOps, type Op } from './ops.ts';
import { merge, type Range } from './ranges.ts';
import { playsOn, type Levels } from './script.ts';
import { audible, fadeFor, matched, talk } from './sound.ts';
import { clipEnd, projectFrames, type Clip, type Media, type Project } from './types.ts';

/** What is easily missed while editing, and what repairs it. Then what can be cut to make a video shorter. */

export type Fault = 'lost' | 'empty' | 'tail' | 'flash' | 'bars' | 'covered' | 'fast' | 'twice' | 'quiet' | 'music' | 'stops';
export interface Finding {
  kind: Fault;
  /** What is wrong, in a few plain words. */
  text: string;
  /** Where to look, in frames. */
  at: { frame: number; clip?: string }[];
  /** Repairs what can be repaired without losing anything that is said. */
  fix?: { label: string; ops: Op[] };
}
/** What a project does not say about itself. A check that needs something which is not known yet finds nothing. */
export interface Known {
  /** Files that are not in this browser any more. */
  lost?: ReadonlySet<string>;
  levels?: Levels;
  /** When somebody speaks in a file, in seconds. */
  spoken?: (m: Media) => Range[];
  /** How loud each clip is at full volume, in LUFS. */
  loud?: Map<string, number>;
  /** How large each text is, as parts of the frame. */
  sizes?: Map<string, { w: number; h: number }>;
}

const count = (n: number, one: string, more: string) => (n === 1 ? one : `${n} ${more}`), seconds = (p: Project, f: number) => `${(f / p.fps).toFixed(1).replace(/\.0$/, '')} s`, db = (v: number) => 20 * Math.log10(v);
/** The moment at which a clip can be judged: not in its first frames, because it may still be arriving. */
const middle = (p: Project, c: Clip) => ({ frame: c.start + Math.floor(Math.min(c.duration / 2, p.fps * 0.6)), clip: c.id });
const visible = (p: Project) => p.tracks.filter(t => t.kind === 'visual' && !t.hidden), captionsOf = (p: Project) => visible(p).find(t => t.id === 'captions')?.clips ?? [];
/** When somebody speaks on the timeline, in seconds. */
const voices = (p: Project, k: Known): Range[] => talk({ ...p, media: p.media.map(m => ({ ...m, talk: k.spoken?.(m) ?? (m.words ?? []).map((w): Range => [w.start, w.end]) })) });
const over = (list: Range[], a: number, b: number) => list.reduce((n, [x, y]) => n + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);
/** Tells whether nothing would be lost if some frames were gone. Where there is a caption, something is said. */
const silence = (p: Project, k: Known) => { const said = merge([...voices(p, k), ...captionsOf(p).map((c): Range => [c.start / p.fps, clipEnd(c) / p.fps])], 0); return (a: number, b: number) => over(said, a / p.fps, b / p.fps) < 0.1; };

/** Frames without a picture or a title. The last stretch is everything after the last picture. Nothing for a project that is only sound. */
function dark(p: Project): Range[] {
  const shown = merge(visible(p).filter(t => t.id !== 'captions').flatMap(t => t.clips.filter(c => c.type !== 'adjustment' && (c.opacity > 0 || c.keyframes.opacity?.length)).map((c): Range => [c.start, clipEnd(c)])), 0); if (!shown.length) return [];
  return [[0, shown[0][0]], ...shown.map(([, end], i): Range => [end, shown[i + 1]?.[0] ?? projectFrames(p)])];
}
const cut = (p: Project, k: Known, list: Range[]): Op => ({ op: 'cutRanges', ranges: list.map(([a, b]) => [a / p.fps, b / p.fps]), through: playsOn(p, k.levels) });

/** Shots that do not reach the edges of the frame. A background colour somebody chose, a new size or a turn mean that it is on purpose. */
export function bars(p: Project): Clip[] {
  const shape = p.width / p.height; if (!/^#0{3,8}$/.test(p.background)) return [];
  return (p.tracks.find(t => t.kind === 'visual')?.clips ?? []).filter(c => { const m = p.media.find(x => x.id === c.mediaId); return c.fit === 'contain' && c.scale === 1 && !c.rotation && !c.keyframes.scale && !!m?.width && !!m.height && Math.abs(m.width / m.height / shape - 1) > 0.02; });
}

/** Text that reaches this far under the buttons of the apps is still easy to read. */
const SLACK = 0.02;
function covered(p: Project, k: Known): Finding | null {
  if (!isTall(p) || !k.sizes) return null; const captions = new Set(captionsOf(p).map(c => c.id)), at: Finding['at'] = [], ops: Op[] = [], low = 1 - COVER.bottom, right = 1 - COVER.side; let up = 0, narrow = false;
  for (const c of visible(p).flatMap(t => t.clips)) {
    const s = k.sizes.get(c.id); if (!s || !c.text || c.rotation || c.keyframes.x || c.keyframes.y || c.keyframes.scale) continue;
    const w = s.w * c.scale, x = 0.5 + c.x, y = 0.5 + c.y, side = x + w / 2 - right > 2 * SLACK && y + (s.h * c.scale) / 2 > COVER.from, tight = side && x - w / 2 - (x + w / 2 - right) < 0.04;
    // Lines that have to be narrower need one more line.
    const h = s.h * c.scale + (tight ? (c.text.size / 100) * c.text.lineHeight * c.scale * Math.min(1, p.width / p.height) : 0), below = y + h / 2 - low, above = COVER.top - (y - h / 2);
    if (!side && below <= SLACK && above <= SLACK) continue; at.push(middle(p, c));
    if (captions.has(c.id)) { up = Math.max(up, below); narrow ||= side; continue; }
    if (h > low - COVER.top) continue; const move = below > SLACK ? -below : above > SLACK ? above : 0;
    ops.push({ op: 'updateClips', clips: [c.id], set: { ...(move ? { y: Math.round((c.y + move) * 1000) / 1000 } : {}), ...(tight ? { x: 0, text: { maxWidth: Math.min(c.text.maxWidth, WIDE) } } : side ? { x: Math.round((c.x - (x + w / 2 - right)) * 1000) / 1000 } : {}) } });
  }
  // Captions move together. They would jump up and down otherwise.
  if (up > SLACK || narrow) for (const c of captionsOf(p)) if (c.text) ops.push({ op: 'updateClips', clips: [c.id], set: { ...(up > SLACK ? { y: Math.round((c.y - up) * 1000) / 1000 } : {}), ...(narrow ? { text: { maxWidth: Math.min(c.text.maxWidth, WIDE) } } : {}) } });
  return at.length ? { kind: 'covered', text: 'Text is where TikTok, Reels and Shorts show their buttons', at, ...(ops.length ? { fix: { label: 'Move text clear of the buttons', ops } } : {}) } : null;
}

/** Letters a second: what most people read without hurry, and what nobody can follow. Signs of Asian languages say more than one letter. */
const READ = 17, MOST = 25, letters = (s: string) => [...s.trim().replace(/\s+/g, ' ')].reduce((n, c) => n + (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(c) ? 2 : 1), 0);
/** Two captions with the same words belong to a line that was said twice or came twice from a file, unless something else is between them: few words come back all the time, and after this many seconds it may be a chorus. */
const AGAIN = 30, few = (key: string) => key.split(' ').length < 5 && [...key].length < 24;
/** A voice may be this many decibels off. Music under a voice may reach `UNDER` LUFS, and is brought down to `BELOW`. */
const OFF = 3, UNDER = -26, BELOW = -28;
const steady = (c: Clip) => !c.keyframes.volume?.length;

const CHECKS: Record<Fault, (p: Project, k: Known) => Finding | null> = {
  lost(p, k) {
    const files = p.media.filter(m => k.lost?.has(m.id)), at = files.flatMap(m => { const c = p.tracks.flatMap(t => t.clips).find(c => uses(c, m)); return c ? [{ m, c }] : []; });
    return at.length ? { kind: 'lost', text: count(at.length, `"${at[0].m.name}" is missing`, 'files are missing'), at: at.map(({ c }) => ({ frame: c.start, clip: c.id })) } : null;
  },
  empty(p, k) {
    const list = dark(p).slice(0, -1).filter(([a, b]) => b > a); if (!list.length) return null; const silent = silence(p, k), still = list.filter(([a, b]) => silent(a, b));
    return { kind: 'empty', text: list.length === 1 ? `Nothing to see for ${seconds(p, list[0][1] - list[0][0])}` : `Nothing to see in ${list.length} places`, at: list.map(([frame]) => ({ frame })), ...(still.length ? { fix: { label: still.length === 1 ? 'Close the gap' : 'Close the gaps', ops: [cut(p, k, still)] } } : {}) };
  },
  tail(p, k) {
    const [from, to] = dark(p).at(-1) ?? [0, 0]; if (to - from < 2) return null; const songs = p.tracks.filter(t => t.kind === 'audio').flatMap(t => t.clips.filter(c => c.start < from && clipEnd(c) > from && steady(c)));
    return { kind: 'tail', text: `Only sound for the last ${seconds(p, to - from)}`, at: [{ frame: from }], ...(silence(p, k)(from, to) ? { fix: { label: 'End the sound with the picture', ops: [cut(p, k, [[from, to]]), ...songs.map((c): Op => ({ op: 'updateClips', clips: [c.id], set: { fadeOut: Math.max(c.fadeOut, fadeFor((from - c.start) / p.fps)) } }))] } } : {}) };
  },
  flash(p) {
    const main = p.tracks.find(t => t.kind === 'visual')?.id, few = Math.max(3, Math.round(p.fps / 10)), list = visible(p).filter(t => t.id !== 'captions').flatMap(t => { const short = t.clips.filter(c => (c.type === 'video' || c.type === 'image') && c.duration <= few); return short.length > 2 && short.length > t.clips.length / 3 ? [] : short.map(c => ({ c, main: t.id === main })); }); if (!list.length) return null; // Many of them are a style.
    const inside = list.filter(x => x.main).map(x => x.c.id), above = list.filter(x => !x.main).map(x => x.c.id), n = list[0].c.duration;
    return { kind: 'flash', text: list.length === 1 ? `A clip is shown for only ${count(n, 'one frame', 'frames')}` : `${list.length} clips are shown for a few frames only`, at: list.map(({ c }) => ({ frame: c.start, clip: c.id })), fix: { label: 'Take out leftover frames', ops: [...(above.length ? [{ op: 'deleteClips', clips: above } as Op] : []), ...(inside.length ? [{ op: 'inStep', ops: [{ op: 'deleteClips', clips: inside, ripple: true }] } as Op] : [])] } };
  },
  bars(p) { const list = bars(p); return list.length ? { kind: 'bars', text: count(list.length, 'A clip leaves empty bars', 'clips leave empty bars'), at: list.map(c => middle(p, c)), fix: { label: 'Fill the frame', ops: [{ op: 'updateClips', clips: list.map(c => c.id), set: { fit: 'cover' } }] } } : null; },
  covered,
  fast(p) {
    const all = captionsOf(p), stop = projectFrames(p), at: Finding['at'] = [], ops: Op[] = [];
    all.forEach((c, i) => {
      const n = letters(c.text?.content ?? ''), need = Math.ceil((n * p.fps) / READ), more = Math.min(need - c.duration, (all[i + 1]?.start ?? stop) - clipEnd(c));
      if (more >= p.fps * 0.1) ops.push({ op: 'trimClip', clip: c.id, end: (clipEnd(c) + more) / p.fps }); else if (n < 12 || (n * p.fps) / c.duration <= MOST) return;
      at.push({ frame: c.start, clip: c.id });
    });
    return at.length ? { kind: 'fast', text: count(at.length, 'A caption goes by too fast', 'captions go by too fast'), at, ...(ops.length ? { fix: { label: 'Show captions longer', ops } } : {}) } : null;
  },
  twice(p) {
    const last = new Map<string, { c: Clip; i: number }>(), at = new Map<string, number>();
    captionsOf(p).forEach((c, i) => {
      const key = (c.text?.content ?? '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu, ' ').trim(), before = last.get(key); last.set(key, { c, i });
      if (before && c.start - clipEnd(before.c) < AGAIN * p.fps && !(few(key) && (i - before.i > 1 || [...key].length < 8))) for (const x of [before.c, c]) at.set(x.id, x.start);
    });
    return at.size ? { kind: 'twice', text: 'Captions say the same line twice', at: [...at].map(([clip, frame]) => ({ frame, clip })) } : null;
  },
  quiet(p, k) {
    const list = p.tracks.filter(t => !t.muted).flatMap(t => t.clips.flatMap(c => { const m = audible(p, c), loud = k.loud?.get(c.id), to = loud === undefined ? null : matched(loud, 10); return m && to !== null && !c.duck && steady(c) && k.spoken?.(m).length ? [{ c, to, off: db(to / c.volume) }] : []; })), bad = list.filter(x => Math.abs(x.off) >= OFF); if (!bad.length) return null;
    const by = new Map<number, string[]>(); for (const { c, to } of bad) by.set(to, [...(by.get(to) ?? []), c.id]); const low = bad.every(x => x.off > 0), high = bad.every(x => x.off < 0);
    return { kind: 'quiet', text: bad.length === list.length && (low || high) ? `The voice is too ${low ? 'quiet' : 'loud'}` : 'Voices are not equally loud', at: bad.map(({ c }) => middle(p, c)), fix: { label: 'Match volume', ops: [...by].map(([volume, clips]): Op => ({ op: 'updateClips', clips, set: { volume } })) } };
  },
  music(p, k) {
    const said = voices(p, k), list = p.tracks.filter(t => t.kind === 'audio' && !t.muted).flatMap(t => t.clips.flatMap(c => {
      const m = audible(p, c), l = m && k.levels?.get(m.id), loud = k.loud?.get(c.id); if (!l?.length || loud === undefined || c.duck || !steady(c) || m!.words?.length || sounds(l) !== 'music' || over(said, c.start / p.fps, clipEnd(c) / p.fps) < 1) return [];
      const now = loud + db(c.volume); return now > UNDER ? [{ c, duck: Math.min(30, Math.max(6, Math.round(now - BELOW))) }] : [];
    }));
    return list.length ? { kind: 'music', text: 'The music is too loud under the voice', at: list.map(({ c }) => ({ frame: Math.round(Math.max(c.start, (said.find(([, y]) => y * p.fps > c.start)?.[0] ?? 0) * p.fps)), clip: c.id })), fix: { label: 'Make room for voices', ops: list.map(({ c, duck }): Op => ({ op: 'updateClips', clips: [c.id], set: { duck } })) } } : null;
  },
  stops(p, k) {
    const all = p.tracks.filter(t => t.kind === 'audio' && !t.muted).flatMap(t => t.clips), list = all.filter(c => {
      const m = audible(p, c), l = m && k.levels?.get(m.id), out = c.in + (c.duration / p.fps) * c.speed; if (!l?.length || !steady(c) || c.fadeOut >= 0.3 || sounds(l) !== 'music' || m!.duration - out < 0.5) return false;
      return !all.some(x => x !== c && x.mediaId === c.mediaId && Math.abs(x.start - clipEnd(c)) <= 2 && Math.abs(x.in - out) < 0.1); // Cut in two, but playing on.
    });
    return list.length ? { kind: 'stops', text: 'The music stops suddenly', at: list.map(c => ({ frame: Math.max(c.start, clipEnd(c) - p.fps), clip: c.id })), fix: { label: 'Fade the music out', ops: list.map((c): Op => ({ op: 'updateClips', clips: [c.id], set: { fadeOut: fadeFor(c.duration / p.fps) } })) } } : null;
  },
};
export const FAULTS = Object.keys(CHECKS) as Fault[];
/** Everything worth a look, the worst first. */
export const review = (p: Project, k: Known = {}): Finding[] => FAULTS.flatMap(f => CHECKS[f](p, k) ?? []);

/** What leaves all times as they are comes first. After that, every repair is worked out from what the ones before it have left. */
export const ORDER: Fault[] = ['bars', 'covered', 'quiet', 'music', 'stops', 'flash', 'empty', 'tail', 'fast'];
export function repair(p: Project, k: Known = {}, kinds: Fault[] = ORDER): Op[] {
  const out: Op[] = []; let q = p; for (const f of ORDER) { const ops = kinds.includes(f) ? CHECKS[f](q, k)?.fix?.ops : undefined; if (ops) { q = applyOps(q, ops).project; out.push(...ops); } } return out;
}

// --- making it shorter ----------------------------------------------------------------------------------------------

export interface Span { start: number; end: number }
/** Seconds: the shortest pause that counts, and the air that stays on both sides of a cut. */
const PAUSE = 0.5, AIR = 0.15;
const parts = new WeakMap<Float32Array, Range[]>();
/** When something can be heard in a file, in seconds. The click of a key is too short to count. */
function heard(l: Float32Array): Range[] {
  let out = parts.get(l); if (out) return out; const limit = quietBelow(l), n = l.length / 2; out = []; let from = -1; if (limit === null) out.push([0, Infinity]);
  else for (let i = 0; i <= n; i++) { const on = i < n && l[2 * i + 1] >= limit; if (on && from < 0) from = i; if (!on && from >= 0) { if (i - from >= 4) out.push([from / 100, i / 100]); from = -1; } }
  parts.set(l, out); return out;
}
/** Pauses that nobody would miss. The beginning and the end stay, and so do titles, captions, cuts and transitions. Music does not count, because it plays on. */
export function pauses(p: Project, levels: Levels): Span[] {
  const { fps } = p, on = new Set(playsOn(p, levels)), pad = Math.ceil(AIR * fps), loud: Range[] = [], kept: Span[] = [], out: Span[] = [];
  for (const t of p.tracks) t.clips.forEach((c, i) => {
    if (on.has(c.id)) return; const a = c.start / fps, b = clipEnd(c) / fps, m = t.muted ? undefined : audible(p, c), l = m && levels.get(m.id);
    if (m) for (const [x, y] of l?.length ? heard(l) : [[0, Infinity]]) { const from = Math.max(a, a + (x - c.in) / c.speed), to = Math.min(b, a + (y - c.in) / c.speed); if (to > from) loud.push([from, to]); }
    if (c.type === 'text') kept.push({ start: c.start, end: clipEnd(c) }); const tr = transitionWindow(p, t.clips[i - 1], c); if (tr) kept.push({ start: tr[0], end: tr[1] }); for (const edge of [c.start, clipEnd(c)]) kept.push({ start: edge - pad, end: edge + pad });
  });
  kept.sort((a, b) => a.start - b.start); let next = 0; const add = (start: number, end: number) => { if (end - start >= fps * 0.1) out.push({ start, end }); };
  merge(loud, 0).forEach(([, a], i, all) => {
    const b = all[i + 1]?.[0]; if (b === undefined || b - a < PAUSE) return; let start = Math.ceil(a * fps - 1e-6) + pad; const end = Math.floor(b * fps + 1e-6) - pad;
    while (next < kept.length && kept[next].end <= start) next++;
    for (let j = next; j < kept.length && kept[j].start < end; j++) { add(start, kept[j].start); start = Math.max(start, kept[j].end); } add(start, end);
  });
  return out;
}
export const shorten = (p: Project, cuts: Span[], levels: Levels): Op => ({ op: 'cutRanges', ranges: cuts.map(s => [s.start / p.fps, s.end / p.fps]), through: playsOn(p, levels) });

/** Shares what has to go among all pauses, in proportion to their length. Cumulative totals are rounded, so that it is exact to the frame. */
export function allocate(spans: Span[], frames: number): Span[] {
  const total = spans.reduce((n, s) => n + s.end - s.start, 0), target = Math.max(0, Math.min(total, Math.round(frames))); let before = 0, used = 0;
  return spans.map(s => { const size = s.end - s.start; before += size; const n = Math.round((before * target) / total) - used; used += n; const start = s.start + Math.floor((size - n) / 2); return { start, end: start + n }; }).filter(s => s.end > s.start);
}
