import { ANIMATIONS, findShader } from './registry.ts';
import { room, talk } from './sound.ts';
import { clipEnd, type Clip, type Ease, type Keyframe, type ParamValue, type Project, type ShaderDef } from './types.ts';

/** Works out what is on screen at a moment. Pure, so preview, export and tests cannot disagree. */

export function ease(kind: Ease | undefined, x: number): number {
  switch (kind) {
    case 'in': return x * x * x;
    case 'out': return 1 - (1 - x) ** 3;
    case 'inOut': return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
    case 'back': { const c = 1.70158; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; }
    case 'hold': return x < 1 ? 0 : 1;
    default: return x;
  }
}
export function sample(keys: Keyframe[] | undefined, t: number, base: number): number {
  if (!keys?.length) return base;
  if (t <= keys[0].t) return keys[0].v;
  for (let i = 1; i < keys.length; i++) if (t < keys[i].t) { const a = keys[i - 1], b = keys[i]; return a.v + (b.v - a.v) * ease(a.ease, (t - a.t) / Math.max(1e-6, b.t - a.t)); }
  return keys.at(-1)!.v;
}

export interface Layer {
  clip: Clip;
  /** Seconds since the clip started; may run past either end inside a transition. */
  t: number;
  /** Seconds into the source media. */
  sourceTime: number;
  x: number; y: number; scale: number; rotation: number; opacity: number;
  /** Fraction of the text to show, for the typewriter animation. */
  reveal: number;
  effects: { def: ShaderDef; params: Record<string, ParamValue> }[];
}
export type Item =
  | { kind: 'layer'; layer: Layer }
  | { kind: 'transition'; from: Layer | null; to: Layer; progress: number; def: ShaderDef; params: Record<string, ParamValue> };

export function evaluateLayer(p: Project, clip: Clip, frame: number): Layer {
  const t = (frame - clip.start) / p.fps, len = clip.duration / p.fps;
  const media = clip.mediaId ? p.media.find(m => m.id === clip.mediaId) : undefined;
  let sourceTime = clip.in + t * clip.speed;
  if (media && media.kind !== 'image') sourceTime = Math.min(Math.max(0, sourceTime), Math.max(0, media.duration - 0.5 / (media.fps || 30)));
  const k = clip.keyframes;
  const L: Layer = {
    clip, t, sourceTime, x: sample(k.x, t, clip.x), y: sample(k.y, t, clip.y), scale: sample(k.scale, t, clip.scale), rotation: sample(k.rotation, t, clip.rotation),
    opacity: sample(k.opacity, t, clip.opacity), reveal: 1, effects: [],
  };
  for (const e of clip.effects) {
    const def = e.enabled ? findShader(p, 'effect', e.type) : undefined;
    if (!def) continue;
    L.effects.push({ def, params: Object.fromEntries(def.params.map(q => { const base = e.params[q.name] ?? q.default; return [q.name, q.type === 'number' ? sample(k[`${e.id}.${q.name}`], t, base as number) : base]; })) });
  }
  if (clip.animIn && t < clip.animIn.duration) animate(L, clip.animIn.type, Math.max(0, t / clip.animIn.duration), false);
  if (clip.animOut && t > len - clip.animOut.duration) animate(L, clip.animOut.type, Math.max(0, (len - t) / clip.animOut.duration), true);
  return L;
}
/** q runs 0 (gone) to 1 (fully there). */
function animate(L: Layer, type: string, q: number, leaving: boolean) {
  if (!ANIMATIONS.some(a => a.id === type)) return;
  const e = ease('out', q), d = 1 - e, dir = leaving ? -1 : 1;
  switch (type) {
    case 'fade': L.opacity *= q; break;
    case 'rise': L.y += 0.12 * d * dir; L.opacity *= e; break;
    case 'drop': L.y -= 0.12 * d * dir; L.opacity *= e; break;
    case 'left': L.x -= 0.25 * d * dir; L.opacity *= e; break;
    case 'right': L.x += 0.25 * d * dir; L.opacity *= e; break;
    case 'zoom': L.scale *= 1 + 0.35 * d; L.opacity *= e; break;
    case 'pop': L.scale *= Math.max(0, leaving ? e : ease('back', q)); L.opacity *= Math.min(1, q * 3); break;
    case 'spin': L.rotation -= 90 * d * dir; L.scale *= e; L.opacity *= e; break;
    case 'type': L.reveal = Math.min(L.reveal, q); break;
  }
}

/** First and one-past-last frame of the transition into `clip`, given the clip that touches it on the left. */
export function transitionWindow(p: Project, prev: Clip | undefined, clip: Clip): [number, number] | null {
  if (!clip.transition) return null;
  const d = Math.max(2, Math.round(clip.transition.duration * p.fps));
  if (!prev || clipEnd(prev) !== clip.start) return [clip.start, clip.start + Math.min(d, clip.duration)];
  const half = Math.max(1, Math.min(Math.floor(d / 2), Math.floor(prev.duration / 2), Math.floor(clip.duration / 2)));
  return [clip.start - half, clip.start + half];
}

export function evaluate(p: Project, frame: number): Item[] {
  const items: Item[] = [];
  for (const track of p.tracks) {
    if (track.kind !== 'visual' || track.hidden) continue;
    const cs = track.clips;
    let lo = 0, hi = cs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (clipEnd(cs[m]) <= frame) lo = m + 1; else hi = m; }
    // Either the clip under the playhead or the next one may own a running transition.
    let shown = false;
    for (const i of [lo, lo + 1]) {
      const c = cs[i]; const w = c && transitionWindow(p, cs[i - 1], c);
      if (!w || frame < w[0] || frame >= w[1]) continue;
      const def = findShader(p, 'transition', c.transition!.type); if (!def) continue;
      const prev = cs[i - 1] && clipEnd(cs[i - 1]) === c.start ? cs[i - 1] : null;
      const params = Object.fromEntries(def.params.map(q => [q.name, c.transition!.params[q.name] ?? q.default]));
      items.push({ kind: 'transition', from: prev && evaluateLayer(p, prev, frame), to: evaluateLayer(p, c, frame), progress: (frame - w[0] + 0.5) / (w[1] - w[0]), def, params });
      shown = true; break;
    }
    if (!shown && cs[lo] && cs[lo].start <= frame) items.push({ kind: 'layer', layer: evaluateLayer(p, cs[lo], frame) });
  }
  return items;
}

/** Loudness of a clip at a moment, including fades and the cross-fade that goes with a visual transition. */
export function gainAt(p: Project, c: Clip, frame: number, windowIn: [number, number] | null, windowOut: [number, number] | null): number {
  const t = (frame - c.start) / p.fps, len = c.duration / p.fps;
  let g = sample(c.keyframes.volume, t, c.volume);
  if (c.fadeIn > 0) g *= Math.min(1, Math.max(0, t / c.fadeIn));
  if (c.fadeOut > 0) g *= Math.min(1, Math.max(0, (len - t) / c.fadeOut));
  if (c.duck) g *= room(talk(p), frame / p.fps, c.duck);
  if (windowIn) g *= Math.sin(Math.min(1, Math.max(0, (frame - windowIn[0]) / (windowIn[1] - windowIn[0]))) * Math.PI / 2);
  if (windowOut) g *= Math.cos(Math.min(1, Math.max(0, (frame - windowOut[0]) / (windowOut[1] - windowOut[0]))) * Math.PI / 2);
  return g;
}
