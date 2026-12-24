import { EASES, checkShader } from './checks.ts';
import { fontsOf } from './fonts.ts';
import type { Project } from './types.ts';

/** A project and all of its files in one archive, for another computer or for safe keeping. */
export const SUFFIX = '.reelwire', INDEX = 'reelwire.json';
export interface Backup { format: 'reelwire'; version: 1; /** Which file of the archive belongs to which media id. */ files: Record<string, string>; project: Project }

/** Gives every file a readable place of its own in the archive. */
export function pack(project: Project, has: (id: string) => boolean): Backup {
  const files: Record<string, string> = {}, taken = new Set<string>();
  for (const m of project.media) {
    if (!has(m.id)) continue; const clean = m.name.replace(/[/\\:*?"<>|\0-\x1f]/g, '_').replace(/^\.+/, '_').slice(-120) || 'file', dot = clean.lastIndexOf('.'), [stem, end] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, '']; let path = `media/${clean}`;
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `media/${stem} (${n})${end}`; taken.add(path.toLowerCase()); files[m.id] = path;
  }
  return { format: 'reelwire', version: 1, files, project };
}

// A backup may come from somebody else, so nothing in it is taken for granted.
type Check = (v: unknown, at: string) => void;
const wrong = (at: string): never => { throw new Error(`This backup cannot be read. Something is wrong with ${at}.`); };
const text: Check = (v, at) => void (typeof v === 'string' || wrong(at)), flag: Check = (v, at) => void (typeof v === 'boolean' || wrong(at)), number = (lo = -Infinity, hi = Infinity): Check => (v, at) => void ((typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi) || wrong(at)), whole = (lo: number): Check => (v, at) => void ((Number.isSafeInteger(v) && (v as number) >= lo) || wrong(at));
const one = (...of: unknown[]): Check => (v, at) => void (of.includes(v) || wrong(at)), maybe = (c: Check): Check => (v, at) => { if (v !== undefined) c(v, at); }, none = (c: Check): Check => (v, at) => { if (v !== null) c(v, at); };
const list = (c: Check): Check => (v, at) => { if (!Array.isArray(v)) return wrong(at); v.forEach((x, i) => c(x, `${at}[${i}]`)); }, table = (c: Check): Check => (v, at) => { if (!v || typeof v !== 'object' || Array.isArray(v)) return wrong(at); for (const [k, x] of Object.entries(v)) c(x, `${at}.${k}`); };
const shape = (of: Record<string, Check>): Check => (v, at) => { if (!v || typeof v !== 'object' || Array.isArray(v)) return wrong(at); for (const [k, c] of Object.entries(of)) c((v as Record<string, unknown>)[k], at ? `${at}.${k}` : k); };

const param: Check = (v, at) => void (['string', 'boolean'].includes(typeof v) || number()(v, at)), params = table(param), words = list(shape({ text, start: number(), end: number() })), effect = shape({ type: text, duration: number(0) }), second = number(0);
const PROJECT = shape({
  version: one(1), id: text, name: text, width: whole(2), height: whole(2), fps: number(1, 240), background: text, short: maybe(shape({ of: text, key: text })),
  media: list(shape({ id: text, name: text, kind: one('video', 'audio', 'image', 'font'), duration: second, width: maybe(second), height: maybe(second), fps: maybe(second), hasAudio: maybe(flag), family: maybe(text), weights: maybe(list(number(1, 1000))), stored: none(text), words: maybe(words), heard: maybe(list(list(second))), language: maybe(text) })),
  tracks: list(shape({ id: text, kind: one('visual', 'audio'), name: text, muted: flag, hidden: flag, clips: list(shape({
    id: text, type: one('video', 'audio', 'image', 'text', 'generator', 'adjustment'), name: text, mediaId: maybe(text), start: whole(0), duration: whole(1), in: second, speed: number(0.05, 32), keepPitch: maybe(one(false)), volume: number(0, 16), duck: maybe(number(0, 40)), clean: maybe(number(0, 1)), fadeIn: second, fadeOut: second,
    x: number(), y: number(), scale: number(0), rotation: number(), opacity: number(0, 1), fit: one('contain', 'cover', 'blur', 'none'), blend: one('normal', 'add', 'multiply', 'screen'), words: maybe(words), generator: maybe(shape({ type: text, params })), effects: list(shape({ id: text, type: text, enabled: flag, params })), animIn: maybe(effect), animOut: maybe(effect),
    keyframes: table(list(shape({ t: number(), v: number(), ease: maybe(one(...EASES)) }))), transition: maybe(shape({ type: text, duration: second, params })),
    text: maybe(shape({ content: text, font: text, size: second, color: text, background: none(text), align: one('left', 'center', 'right'), weight: number(1, 1000), italic: flag, uppercase: flag, strokeColor: text, strokeWidth: second, shadow: flag, lineHeight: second, letterSpacing: number(), maxWidth: second, highlight: none(text), spoken: one('color', 'box', 'grow', 'fill', 'appear') })),
  })) })),
  extensions: list((v, at) => { try { checkShader(v as Project['extensions'][number]); } catch { wrong(at); } }),
});

/** Reads what `pack` wrote, and says what is wrong when it is not what it should be. */
export function unpack(json: string): Backup {
  let b: Partial<Backup> & { version?: number }; try { b = JSON.parse(json); } catch { return wrong('its contents'); } if (b?.format !== 'reelwire') wrong('its contents');
  if (Number(b.version) > 1) throw new Error('This backup was made by a newer Reelwire. Update Reelwire to open it.');
  shape({ version: one(1), files: table(text), project: PROJECT })(b, ''); const p = b.project!, clips = p.tracks.flatMap(t => t.clips), ids = [...p.tracks, ...clips].map(x => x.id), media = new Set(p.media.map(m => m.id));
  const fonts = fontsOf(p); if (fonts.some(f => !f) || new Set(fonts).size !== fonts.length) wrong('its fonts');
  if (p.tracks[0]?.kind !== 'visual' || new Set(ids).size !== ids.length || media.size !== p.media.length) wrong('its tracks');
  for (const t of p.tracks) t.clips.forEach((c, i) => { const last = t.clips[i - 1]; if ((last && c.start < last.start + last.duration) || (['video', 'audio', 'image'].includes(c.type) ? !media.has(c.mediaId!) : c.type === 'text' ? !c.text : c.type === 'generator' && !c.generator)) wrong(`the clip "${c.name}"`); });
  return b as Backup;
}

/** The same project with other names for some of its files. */
export const renamed = (p: Project, ids: ReadonlyMap<string, string>): Project => (ids.size ? { ...p, media: p.media.map(m => (ids.has(m.id) ? { ...m, id: ids.get(m.id)!, stored: ids.get(m.id)! } : m)), tracks: p.tracks.map(t => ({ ...t, clips: t.clips.map(c => (c.mediaId && ids.has(c.mediaId) ? { ...c, mediaId: ids.get(c.mediaId)! } : c)) })) } : p);
