import { fontsOf } from './fonts.ts';
import { findShader, listShaders } from './registry.ts';
import { DEFAULT_TEXT, type Clip, type Ease, type Media, type Param, type ParamValue, type Project, type ShaderDef, type ShaderKind, type TextProps, type Word } from './types.ts';
import type { Op } from './ops.ts';

/** Checks on everything that goes into a project. Agents make the odd typing mistake, and a clear answer lets them fix it by themselves. */

export class OpError extends Error {
  /** The same thing for a person, who never sees clip ids or operation names. */
  plain?: string;
  constructor(message: string, plain?: string) { super(message); this.plain = plain; }
}
export const fail = (m: string, plain?: string): never => { throw new OpError(m, plain); };
export const num = (v: unknown, name: string, min = -Infinity, max = Infinity): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fail(`${name} must be a number`);
  if (v < min || v > max) return fail(`${name} must be between ${min} and ${max}, got ${v}`);
  return v;
};
const HEX = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i;
export const color = (v: unknown, name: string): string => (typeof v === 'string' && HEX.test(v) ? v : fail(`${name} must be a hex colour like #ff8800`));
const bool = (v: unknown, name: string): boolean => (typeof v === 'boolean' ? v : fail(`${name} must be true or false`));
export const oneOf = <T extends string>(v: unknown, name: string, list: readonly T[]): T => (list.includes(v as T) ? (v as T) : fail(`${name} must be ${list.slice(0, -1).join(', ')} or ${list.at(-1)}`));
export const ids = (v: unknown, op: string): string[] => (Array.isArray(v) && v.length && v.every(x => typeof x === 'string') ? [...new Set(v as string[])] : fail(`${op} needs at least one clip id, as clips:["id"]`));

/** What each animatable setting may be, whether it is set once or by keyframes. */
export const LIMITS = { x: [-3, 3], y: [-3, 3], scale: [0, 20], rotation: [-3600, 3600], opacity: [0, 1], volume: [0, 10] } as const satisfies Partial<Record<keyof Clip, readonly [number, number]>>;
export const EASES: readonly Ease[] = ['linear', 'in', 'out', 'inOut', 'back', 'hold'];

const SETTINGS = 'name media in speed keepPitch volume duck clean fadeIn fadeOut x y scale rotation opacity fit blend text textStyle generator animIn animOut';
export const FIELDS: Record<Op['op'], string> = {
  addClip: `id type track at duration out insert words ${SETTINGS}`, updateClips: 'clips set', moveClip: 'clip at track insert', moveClips: 'moves', inStep: 'ops', trimClip: 'clip start end ripple', split: 'at clips', deleteClips: 'clips ripple', duplicateClips: 'clips at', pasteClips: 'clips at fps',
  cutRanges: 'ranges through', moveRange: 'from to at through', closeGaps: 'track', addTrack: 'kind id name', updateTrack: 'track name muted hidden position', deleteTrack: 'track', setTransition: 'clip type duration params', addEffect: 'clips type id params enabled', updateEffect: 'clip effect params enabled',
  removeEffect: 'clip effect', setKeyframes: 'clip prop keys', addCaptions: 'cues words srt style text replace maxWords', regroupCaptions: 'maxWords', setProject: 'name width height fps background', addMedia: 'media', updateMedia: 'media set', removeMedia: 'media', defineShader: 'def', removeShader: 'kind id',
};
function known(o: object, allowed: string, what: string, noun = 'field') {
  const list = allowed.split(' '), bad = Object.entries(o).find(([k, v]) => v !== undefined && !list.includes(k));
  if (bad) fail(`${what} has no ${noun} "${bad[0]}". It takes: ${list.join(', ')}`);
}
/** Catches misspelt fields, which would otherwise be ignored without a word. */
export function checkFields(o: Op) { const allowed = FIELDS[o.op]; if (allowed) known(o, `op ${allowed}`, o.op); }
export const checkSettings = (s: object) => known(s, SETTINGS, 'set');

/** What may change about a file. Everything else is a fact about it. */
export function checkMedia(s: Partial<Media>): Partial<Media> {
  known(s, 'name words heard language', 'set'); const out: Partial<Media> = {};
  if (s.name !== undefined) out.name = String(s.name).slice(0, 200) || fail('A file needs a name'); if (s.words !== undefined) out.words = checkWords(s.words); if (s.language !== undefined) out.language = String(s.language).slice(0, 20);
  if (s.heard !== undefined) out.heard = Array.isArray(s.heard) ? s.heard.map(([a, b], i) => [num(a, `heard[${i}]`, 0), num(b, `heard[${i}]`, 0)] as [number, number]) : fail('heard must be a list of [start, end]');
  return out;
}

const TEXT: { [K in keyof TextProps]: (v: unknown, name: string, p: Project) => unknown } = {
  content: (v, n) => (typeof v === 'string' ? v : fail(`${n} must be text`)), font: (v, _, p) => (fontsOf(p).includes(v as string) ? v : fail(`No font "${v}". Available: ${fontsOf(p).join(', ')}`)),
  size: (v, n) => num(v, n, 0.5, 100), color, background: (v, n) => v === null || color(v, n), highlight: (v, n) => v === null || color(v, n), strokeColor: color, strokeWidth: (v, n) => num(v, n, 0, 100),
  align: (v, n) => oneOf(v, n, ['left', 'center', 'right']), weight: (v, n) => num(v, n, 100, 900), italic: bool, uppercase: bool, shadow: bool, lineHeight: (v, n) => num(v, n, 0.4, 4), letterSpacing: (v, n) => num(v, n, -0.5, 3), maxWidth: (v, n) => num(v, n, 0.02, 3), spoken: (v, n) => oneOf(v, n, ['color', 'box', 'grow', 'fill', 'appear']),
};
export function checkText(p: Project, t: Partial<TextProps>) {
  known(t, Object.keys(DEFAULT_TEXT).join(' '), 'text', 'setting');
  for (const [k, v] of Object.entries(t)) if (v !== undefined) TEXT[k as keyof TextProps](v, `text.${k}`, p);
}
export function checkWords(list: unknown): Word[] {
  if (!Array.isArray(list)) return fail('words must be a list of {text, start, end}');
  return list.map((w, i) => { if (typeof w?.text !== 'string') fail(`words[${i}].text must be text`); if (typeof w.start !== 'number') fail(`words[${i}].start must be a number`); return { text: w.text, start: num(w.start, `words[${i}].start`), end: num(w.end, `words[${i}].end`) }; });
}

const param = (q: Param, v: unknown) => (q.type === 'number' ? num(v, q.name, q.min, q.max) : q.type === 'color' ? color(v, q.name) : bool(v, q.name));
export function checkParams(p: Project, kind: ShaderKind, type: string, params: Record<string, ParamValue> = {}): Record<string, ParamValue> {
  const def = findShader(p, kind, type) ?? fail(`No ${kind} "${type}". Available: ${listShaders(p, kind).map(d => d.id).join(', ')}`);
  for (const [k, v] of Object.entries(params)) param(def.params.find(x => x.name === k) ?? fail(`${kind} "${type}" has no parameter "${k}". It has: ${def.params.map(x => x.name).join(', ') || 'none'}`), v);
  return params;
}
export function checkShader(d: ShaderDef): ShaderDef {
  if (typeof d?.id !== 'string' || !/^[a-z][a-z0-9-]{1,40}$/.test(d.id)) fail('id must be lower-case letters, digits and dashes');
  oneOf(d.kind, 'kind', ['effect', 'transition', 'generator']);
  const reserved = new Set(['uv', 'time', 'resolution', 'ratio', 'progress', 'pass', 'src', 'src_', 'from_', 'to_']), seen = new Set<string>();
  for (const q of d.params) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(q.name) || reserved.has(q.name)) fail(`"${q.name}" cannot be a parameter name`);
    if (seen.has(q.name)) fail(`Two parameters are called "${q.name}"`); seen.add(q.name);
    oneOf(q.type, `${q.name}.type`, ['number', 'color', 'bool']); param(q, q.default);
  }
  const need = { effect: 'effect', transition: 'transition', generator: 'generate' }[d.kind];
  if (typeof d.glsl !== 'string' || !new RegExp(`vec4\\s+${need}\\s*\\(`).test(d.glsl)) fail(`The shader must define vec4 ${need}(vec2 uv)`);
  return d;
}
