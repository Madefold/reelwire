import { cuesFromWords, parseSrt, retime, type Cue } from './captions.ts';
import { LOW, WIDE } from './cover.ts';
import { EASES, LIMITS, checkFields, checkMedia, checkParams, checkSettings, checkShader, checkText, checkWords, color, fail, ids, num, oneOf, OpError } from './checks.ts';
import { follow } from './follow.ts';
import { fontsOf, uses } from './fonts.ts';
import { usualLength } from './moving.ts';
import { ANIMATIONS, TEXT_STYLES, findShader, type TextStyle } from './registry.ts';
import { copyClip, halves, isCaption, slice, squeeze, titleOf, wordsOf } from './slice.ts';
import {
  DEFAULT_TEXT, clipEnd, emptyProject, findClip, newId, projectFrames,
  type AnimInstance, type Blend, type Clip, type ClipType, type Ease, type Fit, type Media, type ParamValue, type Project, type ShaderDef, type ShaderKind, type TextProps, type Track, type Word,
} from './types.ts';

export { OpError };

/** Everything that can happen to a project. Times are seconds. The interface and the agents use exactly these. */
export interface ClipSettings {
  name?: string; media?: string; in?: number; speed?: number; keepPitch?: boolean; volume?: number; duck?: number | null; clean?: number | null; fadeIn?: number; fadeOut?: number;
  x?: number; y?: number; scale?: number; rotation?: number; opacity?: number; fit?: Fit; blend?: Blend;
  text?: Partial<TextProps> | string; textStyle?: string;
  generator?: { type?: string; params?: Record<string, ParamValue> };
  animIn?: AnimInstance | null; animOut?: AnimInstance | null;
}
export type Op =
  | ({ op: 'addClip'; id?: string; type?: ClipType; track?: string; at?: number; duration?: number; out?: number; insert?: boolean | 'exact'; words?: Word[] } & ClipSettings)
  | { op: 'updateClips'; clips: string[]; set: ClipSettings }
  | { op: 'moveClip'; clip: string; at?: number; track?: string; insert?: boolean }
  | { op: 'moveClips'; moves: { clip: string; at: number; track?: string }[] }
  | { op: 'inStep'; ops: Op[] }
  | { op: 'trimClip'; clip: string; start?: number; end?: number; ripple?: boolean }
  | { op: 'split'; at: number; clips?: string[] }
  | { op: 'deleteClips'; clips: string[]; ripple?: boolean }
  | { op: 'duplicateClips'; clips: string[]; at?: number }
  | { op: 'pasteClips'; clips: { clip: Clip; track: string }[]; at?: number; fps?: number }
  | { op: 'cutRanges'; ranges: [number, number][]; through?: string[] }
  | { op: 'moveRange'; from: number; to: number; at: number; through?: string[] }
  | { op: 'closeGaps'; track: string }
  | { op: 'addTrack'; kind: 'visual' | 'audio'; id?: string; name?: string }
  | { op: 'updateTrack'; track: string; name?: string; muted?: boolean; hidden?: boolean; position?: number }
  | { op: 'deleteTrack'; track: string }
  | { op: 'setTransition'; clip: string; type: string | null; duration?: number; params?: Record<string, ParamValue> }
  | { op: 'addEffect'; clips: string[]; type: string; id?: string; params?: Record<string, ParamValue>; enabled?: boolean }
  | { op: 'updateEffect'; clip: string; effect: string; params?: Record<string, ParamValue>; enabled?: boolean }
  | { op: 'removeEffect'; clip: string; effect: string }
  | { op: 'setKeyframes'; clip: string; prop: string; keys: { t: number; v: number; ease?: Ease }[] }
  | { op: 'addCaptions'; cues?: Cue[]; words?: Word[]; srt?: string; style?: string; text?: Partial<TextProps>; replace?: boolean; maxWords?: number }
  | { op: 'regroupCaptions'; maxWords: number }
  | { op: 'setProject'; name?: string; width?: number; height?: number; fps?: number; background?: string }
  | { op: 'addMedia'; media: Media }
  | { op: 'updateMedia'; media: string; set: Partial<Pick<Media, 'name' | 'words' | 'heard' | 'language'>> }
  | { op: 'removeMedia'; media: string }
  | { op: 'defineShader'; def: ShaderDef }
  | { op: 'removeShader'; kind: ShaderKind; id: string };

export const secs = (p: Project, f: number) => Math.round((f / p.fps) * 1000) / 1000;
const fr = (p: Project, s: number) => Math.round(s * p.fps);

function getTrack(p: Project, id: string): Track {
  return p.tracks.find(t => t.id === id) ?? fail(`No track "${id}". Tracks: ${p.tracks.map(t => t.id).join(', ')}`);
}
function getClip(p: Project, id: string) { return findClip(p, id) ?? fail(`No clip "${id}". Read the project again for current ids.`, 'That clip is no longer there.'); }
function setTrack(p: Project, id: string, clips: Clip[]): Project {
  return { ...p, tracks: p.tracks.map(t => (t.id === id ? { ...t, clips: [...clips].sort((a, b) => a.start - b.start) } : t)) };
}
function mapClip(p: Project, id: string, fn: (c: Clip) => Clip): Project {
  const { track } = getClip(p, id);
  return setTrack(p, track.id, track.clips.map(c => (c.id === id ? fn(c) : c)));
}
const overlapping = (t: Track, start: number, end: number, except?: string) => t.clips.find(c => c.id !== except && c.start < end && clipEnd(c) > start);
/** Count complete frames, allowing for small timestamp rounding errors. */
export const sourceLength = (seconds: number, fps: number) => Math.max(1, Math.floor(seconds * fps + 1e-3));
/** How many frames a clip may still grow to the right before its source runs out. */
export function sourceFrames(p: Project, c: Clip): number {
  const m = p.media.find(x => x.id === c.mediaId);
  if (!m || m.kind === 'image') return Infinity;
  return sourceLength((m.duration - c.in) / c.speed, p.fps);
}
const kindOf = (t: ClipType): Track['kind'] => (t === 'audio' ? 'audio' : 'visual');

/** Puts a clip on a track, pushing later clips right when `insert` is set. Refuses to overlap silently. */
function place(p: Project, trackId: string, clip: Clip, insert?: boolean | 'exact'): Project {
  const t = getTrack(p, trackId);
  if (t.kind !== kindOf(clip.type)) fail(`${/^[aeiou]/.test(clip.type) ? 'An' : 'A'} ${clip.type} clip cannot go on the ${t.kind} track "${t.id}"`, t.kind === 'audio' ? 'Pictures and text cannot go on a sound track.' : 'Sound goes on a sound track, below the pictures.');
  // An explicit playhead insert keeps both sides of the source and ripples this track only.
  if (insert === 'exact') {
    const at = clip.start;
    const parts = t.clips.flatMap(c => {
      if (clipEnd(c) <= at) return [c];
      if (c.start >= at) return [{ ...c, start: c.start + clip.duration }];
      const [left, right] = halves(p, c, at - c.start, newId('c'), isCaption(c, t.id));
      return [...(left ? [left] : []), ...(right ? [{ ...right, start: clipEnd(clip) }] : [])];
    });
    return setTrack(p, trackId, [...parts, clip]);
  }
  const hit = overlapping(t, clip.start, clipEnd(clip), clip.id);
  if (!hit) return setTrack(p, trackId, [...t.clips.filter(c => c.id !== clip.id), clip]);
  if (!insert) return fail(`${secs(p, clip.start)}s to ${secs(p, clipEnd(clip))}s on track "${t.id}" overlaps clip "${hit.id}" (${secs(p, hit.start)}s to ${secs(p, clipEnd(hit))}s). Use insert:true to push later clips right, pick another time, or leave out "track" to use a free one.`, 'There is already something at that place.');
  // Land on the nearest edge of the clip we hit, then push everything after it.
  const at = clip.start > hit.start + hit.duration / 2 ? clipEnd(hit) : hit.start;
  const others = t.clips.filter(c => c.id !== clip.id);
  const next = Math.min(...others.filter(c => c.start >= at).map(c => c.start), Infinity);
  const push = Math.max(0, at + clip.duration - next);
  return setTrack(p, trackId, [...others.map(c => (c.start >= at ? { ...c, start: c.start + push } : c)), { ...clip, start: at }]);
}

/**
 * Puts clips down together and never refuses. On the main track they go in as one block at the nearest cut and later clips
 * move right. On other tracks they take a free layer when the place is taken.
 */
function placeGroup(p: Project, group: { clip: Clip; track: string }[]): Project {
  const mainId = p.tracks.find(t => t.kind === 'visual')?.id, by = new Map<string, Clip[]>(); let q = p;
  for (const g of [...group].sort((a, b) => a.clip.start - b.clip.start)) by.set(g.track, [...(by.get(g.track) ?? []), g.clip]);
  const free = (t: Track, clips: Clip[]) => clips.every(c => !overlapping(t, c.start, clipEnd(c))), wanted = by.get(mainId!) ?? []; let landed = wanted;
  if (wanted.length) {
    const t = getTrack(q, mainId!);
    if (!free(t, wanted) || !apart(wanted)) {
      const a = wanted[0].start, hit = overlapping(t, a, clipEnd(wanted[0])); let at = hit ? (a > hit.start + hit.duration / 2 ? clipEnd(hit) : hit.start) : a; const first = at;
      landed = wanted.map(c => { const start = at; at += c.duration; return { ...c, start }; });
      const next = Math.min(...t.clips.filter(c => c.start >= first).map(c => c.start)), push = Math.max(0, at - next);
      q = setTrack(q, t.id, t.clips.map(c => (c.start >= first ? { ...c, start: c.start + push } : c)));
    }
    q = setTrack(q, mainId!, [...getTrack(q, mainId!).clips, ...landed]);
  }
  for (const [id, clips] of by) if (id !== mainId) {
    // Whatever sat above a moved main clip stays above it.
    const moved = clips.map(c => { let i = wanted.findLastIndex(w => w.start <= c.start); if (i < 0) i = 0; return wanted.length ? { ...c, start: Math.max(0, c.start + landed[i].start - wanted[i].start) } : c; });
    let t = q.tracks.find(x => x.id === id && x.kind === kindOf(clips[0].type)), all: Clip[] | null = null;
    if (t && free(t, moved) && apart(moved)) all = [...t.clips, ...moved]; else if (t?.id === 'captions') all = fitCaptions([...t.clips, ...moved]);
    if (!all) {
      const list = apart(moved) ? [moved] : moved.map(c => [c]), from = kindOf(clips[0].type) === 'visual' ? 1 + q.tracks.findIndex(x => x.id === mainId) : 0;
      for (const part of list) { let to = q.tracks.find((x, i) => i >= from && x.kind === kindOf(part[0].type) && x.id !== 'captions' && free(x, part)); if (!to) { const [next, made] = addTrack(q, kindOf(part[0].type)); q = next; to = getTrack(q, made); } q = setTrack(q, to.id, [...to.clips, ...part]); }
    } else q = setTrack(q, t!.id, all);
  }
  return q;
}
const apart = (clips: Clip[]) => clips.every((c, i) => !i || clipEnd(clips[i - 1]) <= c.start);
/** Captions that only overlap at the edges: the earlier one ends sooner. Null when one would cover another. */
function fitCaptions(clips: Clip[]): Clip[] | null {
  const list = [...clips].sort((a, b) => a.start - b.start);
  for (let i = 0; i + 1 < list.length; i++) { const room = list[i + 1].start - list[i].start; if (room < list[i].duration) { if (room < 3) return null; list[i] = { ...list[i], duration: room }; } }
  return list;
}

function freeTrack(p: Project, kind: Track['kind'], start: number, end: number, above?: string): [Project, string] {
  const from = above ? p.tracks.findIndex(t => t.id === above) + 1 : 0;
  // Never among the captions: making new captions would delete it.
  const found = p.tracks.find((t, i) => i >= from && t.kind === kind && t.id !== 'captions' && !overlapping(t, start, end));
  if (found) return [p, found.id];
  return addTrack(p, kind);
}
function addTrack(p: Project, kind: Track['kind'], id = newId(kind === 'audio' ? 'aud' : 'vis'), name?: string): [Project, string] {
  if (p.tracks.some(t => t.id === id)) fail(`Track "${id}" already exists`);
  const count = p.tracks.filter(t => t.kind === kind).length + 1;
  const track: Track = { id, kind, name: name ?? (kind === 'audio' ? `Audio ${count}` : `Layer ${count}`), muted: false, hidden: false, clips: [] };
  const visuals = p.tracks.filter(t => t.kind === 'visual'), audio = p.tracks.filter(t => t.kind === 'audio'), captions = visuals.findIndex(t => t.id === 'captions');
  if (kind === 'audio') audio.push(track); else visuals.splice(captions < 0 ? visuals.length : captions, 0, track); // Captions stay on top.
  return [{ ...p, tracks: [...visuals, ...audio] }, id];
}

export function defaultParams(def: ShaderDef): Record<string, ParamValue> { return Object.fromEntries(def.params.map(q => [q.name, q.default])); }

/** Where a style puts its text, and how wide its lines may be. In a tall video both keep clear of what the apps show there. */
const tall = (p: Project) => p.height > p.width * 1.2, spot = (p: Project, s: TextStyle) => (tall(p) ? Math.min(s.y!, s.words ? LOW.captions : LOW.text) : s.y!);
const wide = (p: Project, s: TextStyle) => { const w = s.text.maxWidth ?? DEFAULT_TEXT.maxWidth; return s.words && tall(p) ? Math.min(w, WIDE) : w; };
/** Text that is still where its style put it goes where that style puts it in the new shape. */
function settle(p: Project, q: Project, c: Clip): Clip {
  const t = c.text, all = t && !c.keyframes.y ? TEXT_STYLES.filter(s => s.y !== undefined && spot(p, s) === c.y) : []; if (!t || !all.length) return c;
  const own = all.find(s => Object.entries(s.text).every(([k, v]) => k === 'maxWidth' || t[k as keyof TextProps] === v)) ?? all[0]; return { ...c, y: spot(q, own), ...(t.maxWidth === wide(p, own) ? { text: { ...t, maxWidth: wide(q, own) } } : {}) };
}
function applySettings(p: Project, clip: Clip, s: ClipSettings): Clip {
  const c = { ...clip };
  for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) if (s[k] !== undefined) c[k] = num(s[k], k, ...LIMITS[k]);
  for (const [k, most] of [['duck', 40], ['clean', 1]] as const) if (s[k] !== undefined) { if (s[k]) c[k] = num(s[k], k, 0, most); else delete c[k]; }
  if (s.fadeIn !== undefined) c.fadeIn = num(s.fadeIn, 'fadeIn', 0, 60);
  if (s.fadeOut !== undefined) c.fadeOut = num(s.fadeOut, 'fadeOut', 0, 60);
  if (s.fit !== undefined) c.fit = oneOf(s.fit, 'fit', ['contain', 'cover', 'blur', 'none']);
  if (s.blend !== undefined) c.blend = oneOf(s.blend, 'blend', ['normal', 'add', 'multiply', 'screen']);
  if (s.media !== undefined || s.in !== undefined) {
    const m = p.media.find(x => x.id === (s.media ?? c.mediaId)) ?? fail(s.media === undefined ? `"${c.id}" is a ${c.type} clip and has no file` : `No media "${s.media}". Imported: ${p.media.map(x => x.id).join(', ') || 'nothing yet'}`);
    if (!c.mediaId || m.kind === 'font' || (m.kind === 'audio') !== (c.type === 'audio') && !(c.type === 'audio' && m.hasAudio)) return fail(`"${m.name}" cannot take the place of a ${c.type} clip`, 'Pick a file of the same kind.');
    if (s.media !== undefined && s.media !== c.mediaId) { c.mediaId = m.id; c.name = m.name; c.in = 0; if (c.type !== 'audio') c.type = m.kind; if (c.type === 'image') c.speed = 1; }
    if (s.in !== undefined) c.in = m.kind === 'image' ? 0 : num(s.in, 'in', 0, Math.max(0, m.duration - 1 / p.fps));
    c.duration = Math.min(c.duration, sourceFrames(p, c));
  }
  if (s.keepPitch !== undefined) { if (s.keepPitch) delete c.keepPitch; else c.keepPitch = false; }
  if (s.speed !== undefined && s.speed !== c.speed) {
    if (c.type !== 'video' && c.type !== 'audio' && !(c.type === 'image' && p.media.find(m => m.id === c.mediaId)?.duration)) fail('Only video, sound and pictures that move have a speed');
    const span = c.duration * c.speed;
    c.speed = num(s.speed, 'speed', 0.1, 16);
    c.duration = Math.max(1, Math.round(span / c.speed));
  }
  if (s.text !== undefined || s.textStyle !== undefined) {
    if (c.type !== 'text') fail(`"${c.id}" is a ${c.type} clip and has no text`);
    const style = s.textStyle === undefined ? undefined : TEXT_STYLES.find(x => x.id === s.textStyle) ?? fail(`No text style "${s.textStyle}". Available: ${TEXT_STYLES.map(x => x.id).join(', ')}`);
    const patch = typeof s.text === 'string' ? { content: s.text } : s.text ?? {}; checkText(p, patch);
    const base = style ? { ...DEFAULT_TEXT, content: c.text!.content, ...style.text, maxWidth: wide(p, style) } : c.text!;
    c.text = { ...base, ...patch };
    // Text that was moved by hand stays where it is.
    if (style?.y !== undefined && s.y === undefined && (!c.y || TEXT_STYLES.some(x => x.y !== undefined && [x.y, spot(p, x)].includes(c.y)))) c.y = spot(p, style);
    if (patch.content !== undefined) { c.name = titleOf(patch.content); if (clip.words && patch.content !== clip.text?.content) { const w = retime(clip.words, patch.content); if (w.length) c.words = w; else delete c.words; } }
  }
  if (s.name !== undefined) c.name = String(s.name).slice(0, 200);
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

/** A clip that comes from outside, such as the clipboard, put together again step by step so that everything on it is checked. */
function remake(p: Project, c: Clip, fps: number): Clip {
  const { id: _, mediaId: media, start, duration, effects = [], keyframes = {}, transition, ...set } = c, id = 'pasted', s = num(start, 'start', 0) / fps;
  const q = applyOps({ ...p, tracks: emptyProject().tracks }, [
    { op: 'addClip', id, media, at: s, duration: num(duration, 'duration') / fps, ...set }, ...effects.map((e): Op => ({ op: 'addEffect', clips: [id], id: e.id, type: e.type, params: e.params, enabled: e.enabled })),
    ...Object.entries(keyframes).map(([prop, keys]): Op => ({ op: 'setKeyframes', clip: id, prop, keys })), ...(transition ? [{ op: 'setTransition', clip: id, ...transition } as Op] : [])]);
  return findClip(q.project, id)!.clip;
}

export function applyOp(p: Project, o: Op): { project: Project; created: string[] } {
  const created: string[] = [];
  const done = (project: Project) => ({ project, created });
  checkFields(o);
  switch (o.op) {
    case 'addClip': {
      const media = o.media === undefined ? undefined : p.media.find(m => m.id === o.media) ?? fail(`No media "${o.media}". Imported: ${p.media.map(m => m.id).join(', ') || 'nothing yet'}`);
      if (media?.kind === 'font') return fail(`"${media.name}" is a font. Use it in a text, as text:{font:"${media.family}"}`);
      const type: ClipType = o.type ?? media?.kind ?? (o.text !== undefined ? 'text' : o.generator ? 'generator' : fail('addClip needs a type or a media id'));
      if ((type === 'video' || type === 'audio' || type === 'image') && !media) fail(`A ${type} clip needs a media id`);
      if (type === 'audio' && media!.kind === 'image') fail('An image has no sound');
      if (type !== 'audio' && media && type !== media.kind) fail(`"${media.name}" is ${media.kind === 'audio' ? 'sound' : `a ${media.kind}`}, so it cannot be a ${type} clip`);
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
      const { speed: _s, media: _m, in: _i, ...rest } = o;
      clip = applySettings(p, clip, rest as ClipSettings);
      if (o.words) { if (type !== 'text') fail('Only text clips carry words'); clip.words = checkWords(o.words); }
      clip.speed = num(speed, 'speed', 0.1, 16);
      const max = sourceFrames(p, clip);
      if (max !== Infinity && from >= media!.duration) fail(`in (${from}s) is past the end of "${media!.name}" (${media!.duration}s)`);
      const wanted = o.duration ?? (o.out !== undefined ? (num(o.out, 'out', 0) - from) / speed : max === Infinity ? (media ? usualLength(media) : 4) : max / p.fps);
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
      checkSettings(o.set ?? {}); let q = p;
      for (const id of ids(o.clips, o.op)) {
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
    case 'moveClips': {
      if (!Array.isArray(o.moves) || !o.moves.length) fail('moveClips needs moves:[{clip, at, track?}]');
      const group = o.moves.map(m => { const { track, clip } = getClip(p, m.clip), to = m.track ?? track.id; if (getTrack(p, to).kind !== track.kind) fail(`"${m.clip}" cannot go on the ${getTrack(p, to).kind} track "${to}"`); return { clip: { ...clip, start: fr(p, num(m.at, 'at', 0)) }, track: to }; }), moved = new Set(o.moves.map(m => m.clip));
      return done(dropEmpty(placeGroup({ ...p, tracks: p.tracks.map(t => ({ ...t, clips: t.clips.filter(c => !moved.has(c.id)) })) }, group), p));
    }
    case 'inStep': {
      const r = applyOps(p, Array.isArray(o.ops) ? o.ops : fail('inStep needs ops:[...], the operations on the main track')), { moved, gone } = follow(p, r.project), out = new Set([...gone, ...moved.map(m => m.clip.id)]);
      created.push(...r.created.flat()); if (!out.size) return done(r.project);
      return done(dropEmpty(placeGroup({ ...r.project, tracks: r.project.tracks.map(t => (t.clips.some(c => out.has(c.id)) ? { ...t, clips: t.clips.filter(c => !out.has(c.id)) } : t)) }, moved), p));
    }
    case 'duplicateClips': {
      const found = ids(o.clips, o.op).map(id => getClip(p, id)), taken = new Set(o.clips), from = Math.min(...found.map(f => f.clip.start)), at = o.at === undefined ? Math.max(...found.map(f => clipEnd(f.clip))) : fr(p, num(o.at, 'at', 0));
      const others = (p.tracks.find(t => t.kind === 'visual')?.clips ?? []).filter(c => !taken.has(c.id));
      // Clips that were between the copied ones are not copied, so their room is not either.
      const skip = (f: number) => others.reduce((s, c) => s + (c.start >= from && clipEnd(c) <= f ? c.duration : 0), 0);
      const copies = found.map(({ clip, track }) => ({ clip: { ...copyClip(clip), start: at + clip.start - from - skip(clip.start) }, track: track.id }));
      created.push(...copies.map(c => c.clip.id)); return done(placeGroup(p, copies));
    }
    case 'pasteClips': {
      if (!Array.isArray(o.clips) || !o.clips.length) fail('pasteClips needs clips:[{clip, track}]');
      const made = o.clips.map(x => ({ clip: remake(p, x.clip, o.fps ?? p.fps), track: x.track })), from = Math.min(...made.map(m => m.clip.start)), at = o.at === undefined ? from : fr(p, num(o.at, 'at', 0));
      const group = made.map(m => ({ clip: { ...copyClip(m.clip), start: at + m.clip.start - from }, track: m.track })); created.push(...group.map(g => g.clip.id)); return done(placeGroup(p, group));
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
      let q = p, whole = 0;
      for (const t of p.tracks) {
        const c = t.clips.find(x => x.start < at && clipEnd(x) > at && (!o.clips?.length || o.clips.includes(x.id)));
        if (!c) continue;
        const id = newId('c'), [left, right] = halves(p, c, at - c.start, id, isCaption(c, t.id));
        // Nobody wants an empty caption, so one without words on both sides stays whole.
        if (!left || !right) { whole++; continue; }
        created.push(id); q = setTrack(q, t.id, t.clips.flatMap(x => (x.id === c.id ? [left, right] : [x])));
      }
      if (!created.length) fail(whole ? `The caption at ${o.at}s has all its words on one side of that time` : `No clip to split at ${o.at}s`, whole ? 'All the words of this caption are on one side of the orange line.' : 'Move the orange line over a clip to split it.');
      return done(q);
    }
    case 'deleteClips': {
      let q = p;
      for (const id of ids(o.clips, o.op)) {
        const { track, clip } = getClip(q, id);
        q = setTrack(q, track.id, track.clips.filter(c => c.id !== id).map(c => (o.ripple && c.start >= clipEnd(clip) ? { ...c, start: c.start - clip.duration } : c)));
      }
      return done(dropEmpty(q, p));
    }
    case 'cutRanges': {
      if (!Array.isArray(o.ranges) || !o.ranges.every(r => Array.isArray(r) && r.length === 2)) fail('cutRanges needs ranges:[[start, end], ...] in seconds');
      const total = projectFrames(p), through = new Set(o.through);
      const rs = o.ranges.map(([a, b]) => [Math.max(0, fr(p, num(a, 'range start'))), Math.min(total, fr(p, num(b, 'range end')))] as [number, number]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
      if (!rs.length) fail('None of the ranges cover any part of the timeline');
      const merged: [number, number][] = [];
      for (const r of rs) { const l = merged.at(-1); if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]); else merged.push([...r]); }
      const shift = (f: number) => merged.reduce((s, [a, b]) => s + Math.max(0, Math.min(f, b) - a), 0);
      const tracks = p.tracks.map(t => ({ ...t, clips: t.clips.flatMap(c => {
        // Only footage and speech are cut into pieces. A title, a picture or a song that plays through simply gets shorter.
        if ((c.type !== 'video' && c.type !== 'audio') || through.has(c.id)) { const k = squeeze(p, c, merged, isCaption(c, t.id)); return k ? [{ ...k, start: c.start - shift(c.start) }] : []; }
        let parts: [number, number][] = [[c.start, clipEnd(c)]];
        for (const [a, b] of merged) parts = parts.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, Math.max(x, a)], [Math.min(y, b), y]]) as [number, number][]).filter(([x, y]) => y > x);
        return parts.map(([x, y], i) => { const k = slice(p, c, x - c.start, y - c.start, i === 0 ? c.id : newId('c')); return { ...k, start: x - shift(x) }; });
      }) }));
      return done(dropEmpty({ ...p, tracks }, p));
    }
    case 'moveRange': {
      const total = projectFrames(p), a = Math.max(0, fr(p, num(o.from, 'from'))), b = Math.min(total, fr(p, num(o.to, 'to'))), at = Math.max(0, Math.min(total, fr(p, num(o.at, 'at')))), through = new Set(o.through);
      if (b <= a) fail('The range has no length'); if (at > a && at < b) fail('at must be outside of the range that moves'); if (at === a || at === b) return done(p);
      // Two stretches that touch change places. Nothing else on the timeline moves.
      const [x, y, z] = at < a ? [at, a, b] : [a, b, at], by = (f: number) => (f < x || f >= z ? 0 : f < y ? z - y : x - y);
      return done({ ...p, tracks: p.tracks.map(t => { const clips = t.clips.flatMap(c => {
        if (through.has(c.id) || clipEnd(c) <= x || c.start >= z || (c.type !== 'video' && c.type !== 'audio' && c.start <= x && clipEnd(c) >= z)) return [c];
        // Music that is longer than what moves plays on under it.
        if (c.type === 'audio' && c.start <= x && clipEnd(c) >= z && !p.media.find(m => m.id === c.mediaId)?.words?.length) return [c];
        let parts: Clip[] = [c]; for (const cut of [x, y, z]) parts = parts.flatMap(k => { if (cut <= k.start || cut >= clipEnd(k)) return [k]; const [l, r] = halves(p, k, cut - k.start, newId('c'), isCaption(k, t.id)); return !l || !r ? [k] : [l, r]; });
        return parts.map(k => ({ ...k, start: k.start + by(k.start) }));
      }).sort((m, n) => m.start - n.start); return { ...t, clips: clips.map((c, i) => (clips[i + 1] && clipEnd(c) > clips[i + 1].start ? { ...c, duration: clips[i + 1].start - c.start } : c)).filter(c => c.duration > 0) }; }) });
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
      const params = checkParams(p, 'effect', o.type, o.params), list = ids(o.clips, o.op);
      for (const id of list) {
        const fx = o.id && list.length === 1 ? o.id : newId('fx'); created.push(fx);
        q = mapClip(q, id, c => { if (kindOf(c.type) !== 'visual') fail('Effects go on visual clips', 'Effects change the picture, and this clip has only sound.'); if (c.effects.some(e => e.id === fx)) fail(`The effect id "${fx}" is taken on clip "${id}"`); return { ...c, effects: [...c.effects, { id: fx, type: o.type, enabled: o.enabled ?? true, params }] }; });
      }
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
      let name: string = o.prop, range: readonly [number | undefined, number | undefined] = LIMITS[o.prop as keyof typeof LIMITS];
      if (!range) {
        const [fx, param] = String(o.prop).split('.'), e = c.effects.find(x => x.id === fx), q = e && findShader(p, 'effect', e.type)?.params.find(x => x.name === param);
        if (q?.type !== 'number') return fail(`Cannot animate "${o.prop}". Use ${Object.keys(LIMITS).join(', ')} or "<effectId>.<number parameter>".`);
        name = param; range = [q.min, q.max];
      }
      const { [o.prop]: _, ...rest } = c.keyframes;
      if (!Array.isArray(o.keys)) fail('setKeyframes needs keys:[{t, v, ease?}]');
      if (!o.keys.length) return { ...c, keyframes: rest };
      // A key may lie before the clip's start: that is where it goes when a clip is split or trimmed.
      const keys = o.keys.map(k => ({ t: num(k.t, 't'), v: num(k.v, name, ...range), ...(k.ease ? { ease: oneOf(k.ease, 'ease', EASES) } : {}) })).sort((a, b) => a.t - b.t);
      return { ...c, keyframes: { ...rest, [o.prop]: keys } };
    }));
    case 'addCaptions': {
      const style = TEXT_STYLES.find(s => s.id === (o.style ?? 'caption')) ?? fail(`No text style "${o.style}". Available: ${TEXT_STYLES.map(x => x.id).join(', ')}`);
      const cues = o.srt ? parseSrt(o.srt) : o.words ? cuesFromWords(o.words, num(o.maxWords ?? style.words ?? 5, 'maxWords', 1, 30)) : o.cues ?? fail('addCaptions needs cues, words or srt');
      if (!cues.length) fail('There are no captions in that input');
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
    case 'regroupCaptions': {
      const t = p.tracks.find(x => x.id === 'captions'); if (!t?.clips.length) return fail('There are no captions yet. Make them with addCaptions.', 'There are no captions yet.');
      const from = t.clips.flatMap(c => wordsOf(p, c).map(() => c)), words = t.clips.flatMap(c => wordsOf(p, c).map(w => ({ text: w.text, start: c.start / p.fps + w.start, end: c.start / p.fps + w.end }))), stop = clipEnd(t.clips.at(-1)!); let i = 0, last = 0;
      const clips = cuesFromWords(words, num(o.maxWords, 'maxWords', 1, 30)).flatMap(cue => {
        const like = from[i], start = Math.max(last, fr(p, cue.start)), end = Math.min(stop, Math.max(start + 1, fr(p, cue.end))); i += cue.words!.length; if (end <= start) return []; last = end;
        return [{ ...copyClip(like), id: newId('cap'), name: titleOf(cue.text), start, duration: end - start, keyframes: {}, text: { ...like.text!, content: cue.text }, words: cue.words!.map(w => ({ text: w.text, start: w.start - start / p.fps, end: w.end - start / p.fps })) }];
      });
      created.push(...clips.map(c => c.id)); return done(setTrack(p, t.id, clips));
    }
    case 'setProject': {
      const q = { ...p };
      if (o.name !== undefined) q.name = String(o.name).slice(0, 200) || 'Untitled video';
      if (o.width !== undefined) q.width = Math.round(num(o.width, 'width', 16, 7680) / 2) * 2;
      if (o.height !== undefined) q.height = Math.round(num(o.height, 'height', 16, 7680) / 2) * 2;
      if (o.background !== undefined) q.background = color(o.background, 'background');
      if (q.width !== p.width || q.height !== p.height) q.tracks = p.tracks.map(t => ({ ...t, clips: t.clips.map(c => settle(p, q, c)) }));
      if (o.fps !== undefined && o.fps !== p.fps) {
        q.fps = num(o.fps, 'fps', 1, 120); const k = q.fps / p.fps;
        // Round both edges, not the length, so clips that touched still touch.
        q.tracks = q.tracks.map(t => ({ ...t, clips: t.clips.map(c => { const s = Math.round(c.start * k); return { ...c, start: s, duration: Math.max(1, Math.round(clipEnd(c) * k) - s) }; }) }));
      }
      return done(q);
    }
    case 'addMedia':
      if (p.media.some(m => m.id === o.media.id)) fail('That media is already here'); if (o.media.kind === 'font' && fontsOf(p).includes(o.media.family ?? fail('A font needs a name, as family'))) fail(`The font "${o.media.family}" is here already`);
      created.push(o.media.id); return done({ ...p, media: [...p.media, o.media] });
    case 'updateMedia': { const m = p.media.find(m => m.id === o.media) ?? fail(`No media "${o.media}"`), set = checkMedia(o.set ?? {}); return done({ ...p, media: p.media.map(x => (x === m ? { ...m, ...set } : x)) }); }
    case 'removeMedia': {
      const m = p.media.find(m => m.id === o.media) ?? fail(`No media "${o.media}"`), rest = (c: Clip): Clip[] => (!uses(c, m) ? [c] : c.text ? [{ ...c, text: { ...c.text, font: DEFAULT_TEXT.font } }] : []);
      return done({ ...p, media: p.media.filter(x => x !== m), tracks: p.tracks.map(t => ({ ...t, clips: t.clips.flatMap(rest) })) });
    }
    case 'defineShader': {
      const d = checkShader(o.def);
      return done({ ...p, extensions: [...p.extensions.filter(x => !(x.kind === d.kind && x.id === d.id)), d] });
    }
    case 'removeShader': {
      const d = p.extensions.find(x => x.kind === o.kind && x.id === o.id) ?? fail(`This project has no ${o.kind} "${o.id}" of its own`), clips = p.tracks.flatMap(t => t.clips); let q = p;
      if (o.kind === 'generator' && clips.some(c => c.generator?.type === o.id)) fail(`"${d.name}" is still on the timeline. Delete its clips first.`, `"${d.name}" is still on the timeline. Delete it there first.`);
      for (const c of clips) {
        if (o.kind === 'transition' && c.transition?.type === o.id) q = applyOp(q, { op: 'setTransition', clip: c.id, type: null }).project;
        if (o.kind === 'effect') for (const f of c.effects) if (f.type === o.id) q = applyOp(q, { op: 'removeEffect', clip: c.id, effect: f.id }).project;
      }
      return done({ ...q, extensions: q.extensions.filter(x => x !== d) });
    }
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
      throw new OpError(ops.length > 1 ? `Operation ${i + 1} of ${ops.length} (${o?.op}): ${m} Nothing was changed.` : m, e instanceof OpError ? e.plain : undefined);
    }
  });
  return { project, created };
}
