/** The whole project is plain JSON. Timeline positions are whole frames at the project fps; source positions are seconds. */

export type MediaKind = 'video' | 'audio' | 'image' | 'font';

export interface Media {
  id: string;
  name: string;
  kind: MediaKind;
  /** Seconds. Images have 0, unless they move: then it is how long one round takes. */
  duration: number;
  width?: number;
  height?: number;
  fps?: number;
  hasAudio?: boolean;
  /** The name texts use a font by. */
  family?: string;
  /** Its lightest and its boldest weight, when it has more than one. */
  weights?: [number, number];
  /** File name in the browser's private storage, or null when it could not be saved. */
  stored: string | null;
  /** When somebody speaks in it. Only the engine gets this, in place of the words. It is never saved. */
  talk?: [number, number][];
  /** What is said in it, timed in seconds of the file. Only the parts in `heard` were listened to. */
  words?: Word[];
  heard?: [number, number][];
  /** The language it is written in, such as "en", "hi" or "hi-Latn" for Hindi in Latin letters. */
  language?: string;
}

export type ClipType = 'video' | 'audio' | 'image' | 'text' | 'generator' | 'adjustment';
/** `blur` shows the whole picture in front of a soft copy of itself that fills the frame. */
export type Fit = 'contain' | 'cover' | 'blur' | 'none';
export type Blend = 'normal' | 'add' | 'multiply' | 'screen';
export type Ease = 'linear' | 'in' | 'out' | 'inOut' | 'back' | 'hold';

export interface Keyframe { t: number; v: number; ease?: Ease }
export interface Word { text: string; start: number; end: number }

export interface TextProps {
  content: string;
  font: string;
  /** Percent of the shorter side of the canvas. */
  size: number;
  color: string;
  background: string | null;
  align: 'left' | 'center' | 'right';
  weight: number;
  italic: boolean;
  uppercase: boolean;
  strokeColor: string;
  /** Percent of the font size. */
  strokeWidth: number;
  shadow: boolean;
  lineHeight: number;
  letterSpacing: number;
  /** Fraction of the canvas width before the text wraps. */
  maxWidth: number;
  /** Colour of the word being spoken, for captions that carry word timings. */
  highlight: string | null;
  /** How the spoken word stands out: its colour, a box behind it, a small jump, all words so far, or words that appear as they are said. */
  spoken: Spoken;
}
export type Spoken = 'color' | 'box' | 'grow' | 'fill' | 'appear';

export type ParamValue = number | string | boolean;
export interface EffectInstance { id: string; type: string; enabled: boolean; params: Record<string, ParamValue> }
export interface AnimInstance { type: string; duration: number }
export interface TransitionInstance { type: string; duration: number; params: Record<string, ParamValue> }

export interface Clip {
  id: string;
  type: ClipType;
  name: string;
  mediaId?: string;
  start: number;
  duration: number;
  in: number;
  speed: number;
  /** Voices keep their pitch at other speeds. Only stored when that is switched off. */
  keepPitch?: false;
  volume: number;
  /** How many decibels it steps back while somebody speaks in other clips. */
  duck?: number;
  /** How much of its background noise is taken away, from 0 to 1. */
  clean?: number;
  fadeIn: number;
  fadeOut: number;
  /** Offset of the centre from the canvas centre, as a fraction of canvas width and height. */
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  fit: Fit;
  blend: Blend;
  text?: TextProps;
  words?: Word[];
  generator?: { type: string; params: Record<string, ParamValue> };
  effects: EffectInstance[];
  animIn?: AnimInstance;
  animOut?: AnimInstance;
  /** Keys: x, y, scale, rotation, opacity, volume, or "<effectId>.<param>". Times are seconds from the clip start. */
  keyframes: Record<string, Keyframe[]>;
  /** How this clip arrives from the one before it on the same track. */
  transition?: TransitionInstance;
}

export interface Track {
  id: string;
  kind: 'visual' | 'audio';
  name: string;
  muted: boolean;
  hidden: boolean;
  /** Sorted by start, never overlapping. */
  clips: Clip[];
}

export interface Param {
  name: string;
  type: 'number' | 'color' | 'bool';
  default: ParamValue;
  min?: number;
  max?: number;
  step?: number;
}

export type ShaderKind = 'effect' | 'transition' | 'generator';

/** An effect, transition or generator is data: parameters plus a GLSL function. */
export interface ShaderDef {
  id: string;
  kind: ShaderKind;
  name: string;
  description: string;
  params: Param[];
  glsl: string;
  /** Effects may run several times over their own output; the shader reads `pass`. */
  passes?: number;
  author?: string;
}

export interface Project {
  version: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  background: string;
  media: Media[];
  /** Bottom of the picture first. */
  tracks: Track[];
  extensions: ShaderDef[];
  /** A short remembers the project and the words it was made from. */
  short?: { of: string; key: string };
}

export const DEFAULT_TEXT: TextProps = {
  content: 'Your text', font: 'Inter', size: 9, color: '#ffffff', background: null, align: 'center', weight: 700,
  italic: false, uppercase: false, strokeColor: '#000000', strokeWidth: 0, shadow: false, lineHeight: 1.15,
  letterSpacing: 0, maxWidth: 0.86, highlight: null, spoken: 'color',
};

export const FONTS = ['Inter', 'Poppins', 'Montserrat', 'Instrument Sans', 'Anton', 'Bebas Neue', 'Playfair Display', 'Caveat', 'Space Mono'] as const;

const dice = (n: number) => Math.floor(Math.random() * 36 ** n).toString(36).padStart(n, '0');
let counter = 0;
export function newId(prefix: string): string { counter = (counter + 1) % 1296; return `${prefix}_${dice(5)}${counter.toString(36).padStart(2, '0')}`; }
/** The files of all projects are stored side by side under their ids, so no two of them may ever share one. */
export const newFileId = () => `m_${dice(9)}`;

export function emptyProject(name = 'Untitled video'): Project {
  return {
    version: 1, id: newId('prj') + Date.now().toString(36), name, width: 1920, height: 1080, fps: 30, background: '#000000', media: [],
    tracks: [
      { id: 'main', kind: 'visual', name: 'Main', muted: false, hidden: false, clips: [] },
      { id: 'audio1', kind: 'audio', name: 'Audio 1', muted: false, hidden: false, clips: [] },
    ],
    extensions: [],
  };
}

/** A copy that goes its own way. The copy of a short still knows its long video, but the part it came from keeps the first one. */
export const copyOf = (p: Project, name = `${p.name} copy`): Project => ({ ...structuredClone(p), id: emptyProject().id, name, ...(p.short ? { short: { of: p.short.of, key: '' } } : {}) });

export const clipEnd = (c: Clip) => c.start + c.duration;
export const projectFrames = (p: Project) => p.tracks.reduce((m, t) => t.clips.reduce((n, c) => Math.max(n, clipEnd(c)), m), 0);
export function findClip(p: Project, id: string): { track: Track; clip: Clip } | null {
  for (const track of p.tracks) for (const clip of track.clips) if (clip.id === id) return { track, clip };
  return null;
}
