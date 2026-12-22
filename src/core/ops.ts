import { cuesFromWords, parseSrt, retime, type Cue } from './captions.ts';
import { ANIMATIONS, FONTS_LIST, TEXT_STYLES, findShader, listShaders } from './registry.ts';
import {
  DEFAULT_TEXT, clipEnd, findClip, newId, projectFrames,
  type AnimInstance, type Blend, type Clip, type ClipType, type Ease, type Fit, type Keyframe, type Media, type ParamValue, type Project, type ShaderDef, type ShaderKind, type TextProps, type Track, type Word,
} from './types.ts';

/** Everything that can happen to a project. Times are seconds. The interface and the agents use exactly these. */
export interface ClipSettings {
  name?: string; speed?: number; volume?: number; fadeIn?: number; fadeOut?: number;
  x?: number; y?: number; scale?: number; rotation?: number; opacity?: number; fit?: Fit; blend?: Blend;
  text?: Partial<TextProps> | string; textStyle?: string;
  generator?: { type?: string; params?: Record<string, ParamValue> };
  animIn?: AnimInstance | null; animOut?: AnimInstance | null;
}
export type Op =
  | ({ op: 'addClip'; id?: string; type?: ClipType; media?: string; track?: string; at?: number; duration?: number; in?: number; out?: number; insert?: boolean | 'exact' } & ClipSettings)
  | { op: 'updateClips'; clips: string[]; set: ClipSettings }
  | { op: 'moveClip'; clip: string; at?: number; track?: string; insert?: boolean }
  | { op: 'trimClip'; clip: string; start?: number; end?: number; ripple?: boolean }
  | { op: 'split'; at: number; clips?: string[] }
  | { op: 'deleteClips'; clips: string[]; ripple?: boolean }
  | { op: 'cutRanges'; ranges: [number, number][] }
  | { op: 'closeGaps'; track: string }
  | { op: 'addTrack'; kind: 'visual' | 'audio'; id?: string; name?: string }
  | { op: 'updateTrack'; track: string; name?: string; muted?: boolean; hidden?: boolean; position?: number }
  | { op: 'deleteTrack'; track: string }
  | { op: 'setTransition'; clip: string; type: string | null; duration?: number; params?: Record<string, ParamValue> }
  | { op: 'addEffect'; clips: string[]; type: string; id?: string; params?: Record<string, ParamValue> }
  | { op: 'updateEffect'; clip: string; effect: string; params?: Record<string, ParamValue>; enabled?: boolean }
  | { op: 'removeEffect'; clip: string; effect: string }
  | { op: 'setKeyframes'; clip: string; prop: string; keys: { t: number; v: number; ease?: Ease }[] }
  | { op: 'addCaptions'; cues?: Cue[]; words?: Word[]; srt?: string; style?: string; text?: Partial<TextProps>; replace?: boolean; maxWords?: number }
  | { op: 'setProject'; name?: string; width?: number; height?: number; fps?: number; background?: string }
  | { op: 'addMedia'; media: Media }
  | { op: 'removeMedia'; media: string }
  | { op: 'defineShader'; def: ShaderDef }
  | { op: 'removeShader'; kind: ShaderKind; id: string };

export class OpError extends Error {}
const fail = (m: string): never => { throw new OpError(m); };
const num = (v: unknown, name: string, min = -Infinity, max = Infinity): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fail(`${name} must be a number`);
  if (v < min || v > max) return fail(`${name} must be between ${min} and ${max}, got ${v}`);
  return v;
};
const HEX = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i;
const color = (v: unknown, name: string): string => (typeof v === 'string' && HEX.test(v) ? v : fail(`${name} must be a hex colour like #ff8800`));
export const secs = (p: Project, f: number) => Math.round((f / p.fps) * 1000) / 1000;
const fr = (p: Project, s: number) => Math.round(s * p.fps);

function getTrack(p: Project, id: string): Track {
  return p.tracks.find(t => t.id === id) ?? fail(`No track "${id}". Tracks: ${p.tracks.map(t => t.id).join(', ')}`);
}
function getClip(p: Project, id: string) { return findClip(p, id) ?? fail(`No clip "${id}". Read the project again for current ids.`); }
function setTrack(p: Project, id: string, clips: Clip[]): Project {
  return { ...p, tracks: p.tracks.map(t => (t.id === id ? { ...t, clips: [...clips].sort((a, b) => a.start - b.start) } : t)) };
}
function mapClip(p: Project, id: string, fn: (c: Clip) => Clip): Project {
  const { track } = getClip(p, id);
  return setTrack(p, track.id, track.clips.map(c => (c.id === id ? fn(c) : c)));
}
const overlapping = (t: Track, start: number, end: number, except?: string) => t.clips.find(c => c.id !== except && c.start < end && clipEnd(c) > start);
/** How many frames a clip may still grow to the right before its source runs out. */
export function sourceFrames(p: Project, c: Clip): number {
  const m = p.media.find(x => x.id === c.mediaId);
  if (!m || m.kind === 'image') return Infinity;
  return Math.max(1, Math.floor(((m.duration - c.in) / c.speed) * p.fps + 1e-3));
}
const kindOf = (t: ClipType): Track['kind'] => (t === 'audio' ? 'audio' : 'visual');

/** Puts a clip on a track, pushing later clips right when `insert` is set. Refuses to overlap silently. */
function place(p: Project, trackId: string, clip: Clip, insert?: boolean | 'exact'): Project {
  const t = getTrack(p, trackId);
  if (t.kind !== kindOf(clip.type)) fail(`A ${clip.type} clip cannot go on the ${t.kind} track "${t.id}"`);
  // An explicit playhead insert keeps both sides of the source and ripples this track only.
  if (insert === 'exact') {
    const at = clip.start;
    const parts = t.clips.flatMap(c => {
      if (clipEnd(c) <= at) return [c];
      if (c.start >= at) return [{ ...c, start: c.start + clip.duration }];
      const offset = at - c.start;
      return [slice(p, c, 0, offset, c.id),
        { ...slice(p, c, offset, c.duration, newId('c')), start: clipEnd(clip) }];
    });
    return setTrack(p, trackId, [...parts, clip]);
  }
  const hit = overlapping(t, clip.start, clipEnd(clip), clip.id);
  if (!hit) return setTrack(p, trackId, [...t.clips.filter(c => c.id !== clip.id), clip]);
  if (!insert) return fail(`${secs(p, clip.start)}s to ${secs(p, clipEnd(clip))}s on track "${t.id}" overlaps clip "${hit.id}" (${secs(p, hit.start)}s to ${secs(p, clipEnd(hit))}s). Use insert:true to push later clips right, pick another time, or leave out "track" to use a free one.`);
  // Land on the nearest edge of the clip we hit, then push everything after it.
  const at = clip.start > hit.start + hit.duration / 2 ? clipEnd(hit) : hit.start;
  const others = t.clips.filter(c => c.id !== clip.id);
  const next = Math.min(...others.filter(c => c.start >= at).map(c => c.start), Infinity);
  const push = Math.max(0, at + clip.duration - next);
  return setTrack(p, trackId, [...others.map(c => (c.start >= at ? { ...c, start: c.start + push } : c)), { ...clip, start: at }]);
}

function freeTrack(p: Project, kind: Track['kind'], start: number, end: number, above?: string): [Project, string] {
  const from = above ? p.tracks.findIndex(t => t.id === above) + 1 : 0;
  const found = p.tracks.find((t, i) => i >= from && t.kind === kind && !overlapping(t, start, end));
  if (found) return [p, found.id];
  return addTrack(p, kind);
}
function addTrack(p: Project, kind: Track['kind'], id = newId(kind === 'audio' ? 'aud' : 'vis'), name?: string): [Project, string] {
  if (p.tracks.some(t => t.id === id)) fail(`Track "${id}" already exists`);
  const count = p.tracks.filter(t => t.kind === kind).length + 1;
  const track: Track = { id, kind, name: name ?? (kind === 'audio' ? `Audio ${count}` : `Layer ${count}`), muted: false, hidden: false, clips: [] };
  const visuals = p.tracks.filter(t => t.kind === 'visual'), audio = p.tracks.filter(t => t.kind === 'audio');
  return [{ ...p, tracks: kind === 'visual' ? [...visuals, track, ...audio] : [...visuals, ...audio, track] }, id];
}

function checkParams(p: Project, kind: ShaderKind, type: string, params: Record<string, ParamValue> = {}): Record<string, ParamValue> {
  const def = findShader(p, kind, type) ?? fail(`No ${kind} "${type}". Available: ${listShaders(p, kind).map(d => d.id).join(', ')}`);
  for (const [k, v] of Object.entries(params)) {
    const q = def.params.find(x => x.name === k) ?? fail(`${kind} "${type}" has no parameter "${k}". It has: ${def.params.map(x => x.name).join(', ') || 'none'}`);
    if (q.type === 'number') num(v, k, q.min, q.max); else if (q.type === 'color') color(v, k); else if (typeof v !== 'boolean') fail(`${k} must be true or false`);
  }
  return params;
}
export function defaultParams(def: ShaderDef): Record<string, ParamValue> { return Object.fromEntries(def.params.map(q => [q.name, q.default])); }

function applySettings(p: Project, clip: Clip, s: ClipSettings): Clip {
  const c = { ...clip };
  if (s.name !== undefined) c.name = String(s.name);
  if (s.volume !== undefined) c.volume = num(s.volume, 'volume', 0, 4);
  if (s.fadeIn !== undefined) c.fadeIn = num(s.fadeIn, 'fadeIn', 0, 60);
  if (s.fadeOut !== undefined) c.fadeOut = num(s.fadeOut, 'fadeOut', 0, 60);
  if (s.x !== undefined) c.x = num(s.x, 'x', -3, 3);
  if (s.y !== undefined) c.y = num(s.y, 'y', -3, 3);
  if (s.scale !== undefined) c.scale = num(s.scale, 'scale', 0, 20);
  if (s.rotation !== undefined) c.rotation = num(s.rotation, 'rotation', -3600, 3600);
  if (s.opacity !== undefined) c.opacity = num(s.opacity, 'opacity', 0, 1);
  if (s.fit !== undefined) c.fit = ['contain', 'cover', 'none'].includes(s.fit) ? s.fit : fail('fit must be contain, cover or none');
  if (s.blend !== undefined) c.blend = ['normal', 'add', 'multiply', 'screen'].includes(s.blend) ? s.blend : fail('blend must be normal, add, multiply or screen');
  if (s.speed !== undefined && s.speed !== c.speed) {
    if (c.type !== 'video' && c.type !== 'audio') fail('Only video and audio clips have a speed');
    const span = c.duration * c.speed;
    c.speed = num(s.speed, 'speed', 0.1, 16);
    c.duration = Math.max(1, Math.round(span / c.speed));
  }
  if (s.text !== undefined || s.textStyle !== undefined) {
    if (c.type !== 'text') fail(`"${c.id}" is a ${c.type} clip and has no text`);
    const style = s.textStyle === undefined ? undefined : TEXT_STYLES.find(x => x.id === s.textStyle) ?? fail(`No text style "${s.textStyle}". Available: ${TEXT_STYLES.map(x => x.id).join(', ')}`);
    const patch = typeof s.text === 'string' ? { content: s.text } : s.text ?? {};
    const base = style ? { ...DEFAULT_TEXT, content: c.text!.content, ...style.text } : c.text!;
    c.text = { ...base, ...patch };
    if (style?.y !== undefined && s.y === undefined) c.y = style.y;
    if (!FONTS_LIST.includes(c.text.font)) fail(`No font "${c.text.font}". Available: ${FONTS_LIST.join(', ')}`);
    color(c.text.color, 'text.color'); num(c.text.size, 'text.size', 0.5, 100);
    if (c.text.background) color(c.text.background, 'text.background');
    if (c.text.highlight) color(c.text.highlight, 'text.highlight');
    if (patch.content !== undefined) { c.name = String(patch.content).split('\n')[0].slice(0, 40) || 'Text'; if (clip.words && patch.content !== clip.text?.content) { const w = retime(clip.words, String(patch.content)); if (w.length) c.words = w; else delete c.words; } }
  }
  if (s.generator !== undefined) {
    if (c.type !== 'generator') fail(`"${c.id}" is not a generator clip`);
    const type = s.generator.type ?? c.generator!.type;
    checkParams(p, 'generator', type, s.generator.params);
    c.generator = { type, params: { ...(type === c.generator?.type ? c.generator.params : {}), ...s.generator.params } };
  }
  for (const k of ['animIn', 'animOut'] as const) if (s[k] !== undefined) {
    const a = s[k];
    if (a === null) { delete c[k]; continue; }
    const def = ANIMATIONS.find(x => x.id === a.type) ?? fail(`No animation "${a.type}". Available: ${ANIMATIONS.map(x => x.id).join(', ')}`);
    if (def.textOnly && c.type !== 'text') fail(`"${a.type}" only works on text`);
    c[k] = { type: a.type, duration: num(a.duration ?? 0.5, `${k}.duration`, 0.05, 30) };
  }
  return c;
}

/** The part of a clip between two offsets (in frames from its start), as a clip of its own. */
function slice(p: Project, c: Clip, from: number, to: number, id: string): Clip {
  const dt = from / p.fps, len = (to - from) / p.fps;
  const keyframes: Record<string, Keyframe[]> = {};
  for (const [prop, keys] of Object.entries(c.keyframes)) {
    const moved = keys.map(k => ({ ...k, t: k.t - dt }));
    const before = moved.filter(k => k.t < 0).at(-1);
    keyframes[prop] = [...(before ? [before] : []), ...moved.filter(k => k.t >= 0)];
  }
  const out: Clip = { ...c, id, start: c.start + from, duration: to - from, in: c.in + dt * c.speed, keyframes };
  if (from > 0) { delete out.transition; delete out.animIn; out.fadeIn = 0; }
  if (to < c.duration) { delete out.animOut; out.fadeOut = 0; }
  if (c.words) out.words = c.words.map(w => ({ ...w, start: w.start - dt, end: w.end - dt })).filter(w => w.end > 0 && w.start < len);
  return out;
}

export function applyOp(p: Project, o: Op): { project: Project; created: string[] } {
  const created: string[] = [];
  const done = (project: Project) => ({ project, created });
  switch (o.op) {
    case 'addClip': {
      const media = o.media === undefined ? undefined : p.media.find(m => m.id === o.media) ?? fail(`No media "${o.media}". Imported: ${p.media.map(m => m.id).join(', ') || 'nothing yet'}`);
      const type: ClipType = o.type ?? media?.kind ?? (o.text !== undefined ? 'text' : o.generator ? 'generator' : fail('addClip needs a type or a media id'));
      if ((type === 'video' || type === 'audio' || type === 'image') && !media) fail(`A ${type} clip needs a media id`);
      if (type === 'audio' && media!.kind === 'image') fail('An image has no sound');
      if (o.id && findClip(p, o.id)) fail(`Clip id "${o.id}" is taken`);
      const from = num(o.in ?? 0, 'in', 0);
      const speed = o.speed ?? 1;
      let clip: Clip = {
        id: o.id ?? newId('c'), type, name: media?.name ?? (type === 'adjustment' ? 'Adjustment' : type), start: 0, duration: 1, in: from, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0,
        x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: 'contain', blend: 'normal', effects: [], keyframes: {},
      };
      if (media) clip.mediaId = media.id;
      if (type === 'text') clip.text = { ...DEFAULT_TEXT };
      if (type === 'generator') { const g = o.generator?.type ?? 'gradient'; checkParams(p, 'generator', g); clip.generator = { type: g, params: {} }; clip.name = findShader(p, 'generator', g)!.name; }
      const { speed: _s, ...rest } = o;
      clip = applySettings(p, clip, rest as ClipSettings);
      clip.speed = num(speed, 'speed', 0.1, 16);
      const max = sourceFrames(p, clip);
      if (max !== Infinity && from >= media!.duration) fail(`in (${from}s) is past the end of "${media!.name}" (${media!.duration}s)`);
      const wanted = o.duration ?? (o.out !== undefined ? (num(o.out, 'out', 0) - from) / speed : max === Infinity ? 4 : max / p.fps);
      if (wanted <= 0) fail('The clip would have no length');
      clip.duration = Math.min(max, Math.max(1, fr(p, num(wanted, 'duration', 0))));
      const overlay = type === 'text' || type === 'adjustment';
      let q = p, track = o.track;
      if (track) {
        const t = getTrack(p, track);
        clip.start = o.at !== undefined ? fr(p, num(o.at, 'at', 0)) : t.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
      } else if (o.at === undefined && !overlay) {
        track = p.tracks.find(t => t.kind === kindOf(type))?.id;
        if (!track) [q, track] = addTrack(q, kindOf(type));
        clip.start = type === 'audio' ? 0 : getTrack(q, track).clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
        if (type === 'audio') [q, track] = freeTrack(q, 'audio', 0, clip.duration);
      } else {
        clip.start = fr(p, num(o.at ?? 0, 'at', 0));
        [q, track] = freeTrack(p, kindOf(type), clip.start, clipEnd(clip), overlay ? p.tracks.find(t => t.kind === 'visual')?.id : undefined);
      }
      created.push(clip.id);
      return done(place(q, track, clip, o.insert));
    }
    case 'updateClips': {
      if (!o.clips?.length) fail('updateClips needs at least one clip id');
      let q = p;
      for (const id of o.clips) {
        const { track, clip } = getClip(q, id);
        const next = applySettings(q, clip, o.set ?? {});
        const grew = next.duration - clip.duration;
        // A slower clip takes more room: later clips on the track make space, and close up when it gets faster.
        q = setTrack(q, track.id, track.clips.map(c => (c.id === id ? next : grew !== 0 && c.start >= clipEnd(clip) ? { ...c, start: c.start + grew } : c)));
      }
      return done(q);
    }
    case 'moveClip': {
      const { track, clip } = getClip(p, o.clip);
      const to = o.track ?? track.id;
      const moved = { ...clip, start: o.at === undefined ? clip.start : fr(p, num(o.at, 'at', 0)) };
      const q = to === track.id ? p : setTrack(p, track.id, track.clips.filter(c => c.id !== clip.id));
      return done(place(q, to, moved, o.insert));
    }
    case 'trimClip': {
      const { track, clip } = getClip(p, o.clip);
      let s = o.start === undefined ? clip.start : fr(p, num(o.start, 'start', 0)), e = o.end === undefined ? clipEnd(clip) : fr(p, num(o.end, 'end', 0));
      if (e <= s || s >= clipEnd(clip) || e <= clip.start) fail(`The new edges must keep part of the clip, which runs ${secs(p, clip.start)}s to ${secs(p, clipEnd(clip))}s. Use moveClip to move it.`);
      if (!o.ripple) {
        const i = track.clips.indexOf(clip);
        if (i > 0) s = Math.max(s, clipEnd(track.clips[i - 1]));
        if (track.clips[i + 1]) e = Math.min(e, track.clips[i + 1].start);
      }
      const timed = clip.type === 'video' || clip.type === 'audio';
      const from = Math.max(s - clip.start, timed ? -Math.floor((clip.in / clip.speed) * p.fps + 1e-3) : -Infinity);
      let next: Clip = { ...clip, start: clip.start + from, in: timed ? Math.max(0, clip.in + (from / p.fps) * clip.speed) : clip.in, duration: 1 };
      next.duration = Math.min(sourceFrames(p, next), e - next.start);
      if (from !== 0) next.keyframes = Object.fromEntries(Object.entries(clip.keyframes).map(([k, v]) => [k, v.map(f => ({ ...f, t: f.t - from / p.fps }))]));
      if (clip.words && from !== 0) next.words = clip.words.map(w => ({ ...w, start: w.start - from / p.fps, end: w.end - from / p.fps }));
      if (o.ripple) {
        const delta = next.duration - clip.duration; next = { ...next, start: clip.start };
        return done(setTrack(p, track.id, track.clips.map(c => (c.id === clip.id ? next : c.start >= clipEnd(clip) ? { ...c, start: c.start + delta } : c))));
      }
      return done(setTrack(p, track.id, track.clips.map(c => (c.id === clip.id ? next : c))));
    }
    case 'split': {
      const at = fr(p, num(o.at, 'at', 0));
      let q = p, hits = 0;
      for (const t of p.tracks) {
        const c = t.clips.find(x => x.start < at && clipEnd(x) > at && (!o.clips?.length || o.clips.includes(x.id)));
        if (!c) continue;
        hits++;
        const id = newId('c'); created.push(id);
        q = setTrack(q, t.id, t.clips.flatMap(x => (x.id === c.id ? [slice(p, c, 0, at - c.start, c.id), slice(p, c, at - c.start, c.duration, id)] : [x])));
      }
      if (!hits) fail(`No clip to split at ${o.at}s`);
      return done(q);
    }
    case 'deleteClips': {
      let q = p;
      for (const id of o.clips) {
        const { track, clip } = getClip(q, id);
        q = setTrack(q, track.id, track.clips.filter(c => c.id !== id).map(c => (o.ripple && c.start >= clipEnd(clip) ? { ...c, start: c.start - clip.duration } : c)));
      }
      return done(dropEmpty(q, p));
    }
    case 'cutRanges': {
      const total = projectFrames(p);
      const rs = o.ranges.map(([a, b]) => [Math.max(0, fr(p, num(a, 'range start'))), Math.min(total, fr(p, num(b, 'range end')))] as [number, number]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
      if (!rs.length) fail('None of the ranges cover any part of the timeline');
      const merged: [number, number][] = [];
      for (const r of rs) { const l = merged.at(-1); if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]); else merged.push([...r]); }
      const shift = (f: number) => merged.reduce((s, [a, b]) => s + Math.max(0, Math.min(f, b) - a), 0);
      const tracks = p.tracks.map(t => ({ ...t, clips: t.clips.flatMap(c => {
        let parts: [number, number][] = [[c.start, clipEnd(c)]];
        for (const [a, b] of merged) parts = parts.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, Math.max(x, a)], [Math.min(y, b), y]]) as [number, number][]).filter(([x, y]) => y > x);
        return parts.map(([x, y], i) => { const k = slice(p, c, x - c.start, y - c.start, i === 0 ? c.id : newId('c')); return { ...k, start: x - shift(x) }; });
      }) }));
      return done(dropEmpty({ ...p, tracks }, p));
    }
    case 'closeGaps': {
      let at = 0;
      return done(setTrack(p, getTrack(p, o.track).id, getTrack(p, o.track).clips.map(c => { const k = { ...c, start: at }; at += c.duration; return k; })));
    }
    case 'addTrack': { const [q, id] = addTrack(p, o.kind === 'audio' ? 'audio' : 'visual', o.id, o.name); created.push(id); return done(q); }
    case 'updateTrack': {
      const t = getTrack(p, o.track);
      const next = { ...t, name: o.name ?? t.name, muted: o.muted ?? t.muted, hidden: o.hidden ?? t.hidden };
      let tracks = p.tracks.map(x => (x.id === t.id ? next : x));
      if (o.position !== undefined) {
        const same = tracks.filter(x => x.kind === t.kind && x.id !== t.id); same.splice(Math.max(0, Math.min(same.length, o.position)), 0, next);
        tracks = t.kind === 'visual' ? [...same, ...tracks.filter(x => x.kind === 'audio')] : [...tracks.filter(x => x.kind === 'visual'), ...same];
      }
      return done({ ...p, tracks });
    }
    case 'deleteTrack': getTrack(p, o.track); return done({ ...p, tracks: p.tracks.filter(t => t.id !== o.track) });
    case 'setTransition': return done(mapClip(p, o.clip, c => {
      if (kindOf(c.type) !== 'visual') fail('Transitions go on visual clips. Use fadeIn and fadeOut for audio.');
      if (o.type === null) { const { transition: _, ...r } = c; return r; }
      return { ...c, transition: { type: o.type, duration: num(o.duration ?? 0.6, 'duration', 0.05, 10), params: checkParams(p, 'transition', o.type, o.params) } };
    }));
    case 'addEffect': {
      let q = p;
      const params = checkParams(p, 'effect', o.type, o.params);
      if (!o.clips?.length) fail('addEffect needs at least one clip id');
      for (const id of o.clips) { const fx = o.id && o.clips.length === 1 ? o.id : newId('fx'); created.push(fx); q = mapClip(q, id, c => (kindOf(c.type) === 'visual' ? { ...c, effects: [...c.effects, { id: fx, type: o.type, enabled: true, params }] } : fail('Effects go on visual clips'))); }
      return done(q);
    }
    case 'updateEffect': return done(mapClip(p, o.clip, c => {
      const e = c.effects.find(x => x.id === o.effect) ?? fail(`Clip "${c.id}" has no effect "${o.effect}"`);
      return { ...c, effects: c.effects.map(x => (x === e ? { ...e, enabled: o.enabled ?? e.enabled, params: { ...e.params, ...checkParams(p, 'effect', e.type, o.params) } } : x)) };
    }));
    case 'removeEffect': return done(mapClip(p, o.clip, c => {
      if (!c.effects.some(x => x.id === o.effect)) fail(`Clip "${c.id}" has no effect "${o.effect}"`);
      return { ...c, effects: c.effects.filter(x => x.id !== o.effect), keyframes: Object.fromEntries(Object.entries(c.keyframes).filter(([k]) => !k.startsWith(o.effect + '.'))) };
    }));
    case 'setKeyframes': return done(mapClip(p, o.clip, c => {
      const basic = ['x', 'y', 'scale', 'rotation', 'opacity', 'volume'];
      if (!basic.includes(o.prop)) {
        const [fx, param] = o.prop.split('.'); const e = c.effects.find(x => x.id === fx);
        const q = e && findShader(p, 'effect', e.type)?.params.find(x => x.name === param);
        if (q?.type !== 'number') fail(`Cannot animate "${o.prop}". Use ${basic.join(', ')} or "<effectId>.<number parameter>".`);
      }
      const { [o.prop]: _, ...rest } = c.keyframes;
      if (!o.keys.length) return { ...c, keyframes: rest };
      const keys = o.keys.map(k => ({ t: num(k.t, 't', 0), v: num(k.v, 'v'), ...(k.ease ? { ease: k.ease } : {}) })).sort((a, b) => a.t - b.t);
      return { ...c, keyframes: { ...rest, [o.prop]: keys } };
    }));
    case 'addCaptions': {
      const cues = o.srt ? parseSrt(o.srt) : o.words ? cuesFromWords(o.words, o.maxWords) : o.cues ?? fail('addCaptions needs cues, words or srt');
      if (!cues.length) fail('There are no captions in that input');
      const style = TEXT_STYLES.find(s => s.id === (o.style ?? 'caption')) ?? fail(`No text style "${o.style}". Available: ${TEXT_STYLES.map(x => x.id).join(', ')}`);
      let q = p; const id = 'captions';
      if (!q.tracks.some(t => t.id === id)) [q] = addTrack(q, 'visual', id, 'Captions');
      else if (o.replace !== false) q = setTrack(q, id, []);
      const existing = getTrack(q, id).clips, clips: Clip[] = [...existing];
      let last = 0; const stop = p.tracks.reduce((m, t) => (t.id === id ? m : t.clips.reduce((n, c) => Math.max(n, clipEnd(c)), m)), 0);
      for (const cue of [...cues].sort((a, b) => a.start - b.start)) {
        const start = Math.max(last, fr(p, num(cue.start, 'cue start', 0))), full = fr(p, num(cue.end, 'cue end', 0)), end = stop ? Math.min(full, stop) : full;
        if (end <= start) continue; // Also leaves out captions after the last clip, which would only add black.
        last = end;
        const base = applySettings(p, { id: newId('cap'), type: 'text', name: '', start, duration: end - start, in: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: 'contain', blend: 'normal', effects: [], keyframes: {}, text: { ...DEFAULT_TEXT } }, { textStyle: style.id, text: { ...o.text, content: cue.text } });
        if (cue.words?.length) base.words = cue.words.map(w => ({ text: w.text, start: w.start - start / p.fps, end: w.end - start / p.fps }));
        if (existing.some(c => c.start < end && clipEnd(c) > start)) fail(`A caption already covers ${cue.start}s. Use replace:true.`);
        clips.push(base); created.push(base.id);
      }
      if (!created.length) fail('Every caption in that input is after the end of the video');
      return done(setTrack(q, id, clips));
    }
    case 'setProject': {
      const q = { ...p };
      if (o.name !== undefined) q.name = String(o.name).slice(0, 200) || 'Untitled video';
      if (o.width !== undefined) q.width = Math.round(num(o.width, 'width', 16, 7680) / 2) * 2;
      if (o.height !== undefined) q.height = Math.round(num(o.height, 'height', 16, 7680) / 2) * 2;
      if (o.background !== undefined) q.background = color(o.background, 'background');
      if (o.fps !== undefined && o.fps !== p.fps) {
        q.fps = num(o.fps, 'fps', 1, 120); const k = q.fps / p.fps;
        // Round both edges, not the length, so clips that touched still touch.
        q.tracks = p.tracks.map(t => ({ ...t, clips: t.clips.map(c => { const s = Math.round(c.start * k); return { ...c, start: s, duration: Math.max(1, Math.round(clipEnd(c) * k) - s) }; }) }));
      }
      return done(q);
    }
    case 'addMedia': if (p.media.some(m => m.id === o.media.id)) fail('That media is already here'); created.push(o.media.id); return done({ ...p, media: [...p.media, o.media] });
    case 'removeMedia': {
      if (!p.media.some(m => m.id === o.media)) fail(`No media "${o.media}"`);
      return done({ ...p, media: p.media.filter(m => m.id !== o.media), tracks: p.tracks.map(t => ({ ...t, clips: t.clips.filter(c => c.mediaId !== o.media) })) });
    }
    case 'defineShader': {
      const d = o.def;
      if (!/^[a-z][a-z0-9-]{1,40}$/.test(d.id)) fail('id must be lower-case letters, digits and dashes');
      if (!['effect', 'transition', 'generator'].includes(d.kind)) fail('kind must be effect, transition or generator');
      const reserved = new Set(['uv', 'time', 'resolution', 'ratio', 'progress', 'pass', 'src', 'src_', 'from_', 'to_']);
      for (const q of d.params) if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(q.name) || reserved.has(q.name)) fail(`"${q.name}" cannot be a parameter name`);
      const need = { effect: 'effect', transition: 'transition', generator: 'generate' }[d.kind];
      if (!new RegExp(`vec4\\s+${need}\\s*\\(`).test(d.glsl)) fail(`The shader must define vec4 ${need}(vec2 uv)`);
      return done({ ...p, extensions: [...p.extensions.filter(x => !(x.kind === d.kind && x.id === d.id)), d] });
    }
    case 'removeShader': return done({ ...p, extensions: p.extensions.filter(x => !(x.kind === o.kind && x.id === o.id)) });
    default: return fail(`Unknown operation "${(o as { op: string }).op}"`);
  }
}

/** Layers that an edit emptied go away; the first visual and first audio track always stay. */
function dropEmpty(q: Project, before: Project): Project {
  const keep = new Set([q.tracks.find(t => t.kind === 'visual')?.id, q.tracks.find(t => t.kind === 'audio')?.id]);
  return { ...q, tracks: q.tracks.filter(t => t.clips.length || keep.has(t.id) || !before.tracks.find(b => b.id === t.id)?.clips.length) };
}

/** All or nothing: if any operation fails, nothing changes and the error says which one. */
export function applyOps(p: Project, ops: Op[]): { project: Project; created: string[][] } {
  let project = p; const created: string[][] = [];
  ops.forEach((o, i) => {
    try { const r = applyOp(project, o); project = r.project; created.push(r.created); }
    catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      throw new OpError(ops.length > 1 ? `Operation ${i + 1} of ${ops.length} (${o?.op}): ${m} Nothing was changed.` : m);
    }
  });
  return { project, created };
}
