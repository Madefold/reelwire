import { evaluateLayer } from '../../core/evaluate.ts';
import { uses } from '../../core/fonts.ts';
import type { Op } from '../../core/ops.ts';
import { clipEnd, findClip, newFileId, newId, type Clip, type Media, type ShaderDef } from '../../core/types.ts';
import { chooseFiles } from '../actions.ts';
import { ed } from '../editor.ts';
import { readMedia, storeMedia } from '../storage.ts';

/** What people do to clips from a key, a button or the right-click menu. */

const CLIPS = 'application/x-reelwire-clips';
interface Held { fps: number; clips: { clip: Clip; track: string }[]; media: Media[]; extensions: ShaderDef[] }
let held: Held | null = null;
export const inHand = () => held;

function hold(): Held | null {
  const p = ed.project, clips = ed.selection.flatMap(id => { const f = findClip(p, id); return f ? [{ clip: f.clip, track: f.track.id }] : []; }); if (!clips.length) return null;
  const looks = new Set(clips.flatMap(({ clip: c }) => [...c.effects.map(e => `effect ${e.type}`), `transition ${c.transition?.type}`, `generator ${c.generator?.type}`]));
  return { fps: p.fps, clips, media: p.media.filter(m => clips.some(({ clip: c }) => uses(c, m))), extensions: p.extensions.filter(x => looks.has(`${x.kind} ${x.id}`)) };
}
const words = (h: Held) => h.clips.map(({ clip: c }) => c.text?.content ?? c.name).join('\n');
/** Goes through the browser's clipboard, so clips can be pasted in another tab, and whatever was copied last is what gets pasted. */
export function onCopy(e: ClipboardEvent) {
  if (getSelection()?.toString()) return; const h = hold(); if (!h) return; held = h; e.preventDefault();
  e.clipboardData?.setData(CLIPS, JSON.stringify(h)); e.clipboardData?.setData('text/plain', words(h)); if (e.type === 'cut') ed.remove(false, 'Cut');
}
/** Clips in the clipboard, or null when something else was copied after them. Some clipboards keep nothing but the text. */
export function clipsIn(e: ClipboardEvent): Held | null { const d = e.clipboardData, s = d?.getData(CLIPS); if (s) try { return JSON.parse(s) as Held; } catch { /* written by something else */ } return !d?.types.length || (held && d.getData('text/plain') === words(held)) ? held : null; }
/** From a menu. The browser only lets a page write to the clipboard while it handles a copy, so one is asked for. */
export function copy(cut = false) { held = hold(); const before = ed.history.project; document.execCommand(cut ? 'cut' : 'copy'); if (cut && held && ed.history.project === before) ed.remove(false, 'Cut'); }

/** Brings the files, fonts and effects along that this project does not have yet. Null when that is not possible any more. */
async function along({ media, extensions }: Pick<Held, 'media' | 'extensions'>): Promise<Op[] | null> {
  const here = ed.history, ops: Op[] = [];
  for (const m of media) if (!ed.project.media.some(x => x.id === m.id || (m.family && x.family === m.family))) { const f = await readMedia(m.id); if (ed.history !== here) return null; if (!f) { ed.toast(`"${m.name}" is no longer in this browser, so its clips cannot be pasted.`, true); return null; } ed.give(m, f); ops.push({ op: 'addMedia', media: m }); }
  for (const d of extensions) if (!ed.project.extensions.some(x => x.kind === d.kind && x.id === d.id)) ops.push({ op: 'defineShader', def: d }); return ops;
}
export async function paste(from: Held | null = held) {
  if (!from) return; const n = from.clips.length, ops = await along(from); if (!ops) return;
  const made = ed.do([...ops, ...ed.step([{ op: 'pasteClips', clips: from.clips, at: ed.time(), fps: from.fps }])], n > 1 ? `Paste ${n} clips` : 'Paste'); if (made) ed.select(made.at(-1)!);
}
/** Everything about how a clip looks, but not what it shows or when. */
export async function pasteLook() {
  const all = held, from = all?.clips[0]?.clip, to = ed.selection.flatMap(id => findClip(ed.project, id)?.clip ?? []).filter(c => c.type !== 'audio'); if (!all || !from || from.type === 'audio' || !to.length) return;
  const words = to.filter(c => c.type === 'text').map(c => c.id), ops = await along({ media: words.length ? all.media.filter(m => m.kind === 'font' && uses(from, m)) : [], extensions: all.extensions }); if (!ops) return;
  const { x, y, scale, rotation, opacity, fit, blend } = from; ops.push({ op: 'updateClips', clips: to.map(c => c.id), set: { x, y, scale, rotation, opacity, fit, blend, animIn: from.animIn ?? null, animOut: from.animOut ?? null } });
  if (from.text && words.length) { const { content: _, ...style } = from.text; ops.push({ op: 'updateClips', clips: words, set: { text: style } }); }
  for (const c of to) { for (const e of c.effects) ops.push({ op: 'removeEffect', clip: c.id, effect: e.id }); for (const e of from.effects) ops.push({ op: 'addEffect', clips: [c.id], type: e.type, params: e.params, enabled: e.enabled }); }
  ed.do(ops, 'Paste look');
}

const under = (c: Clip) => c.start < ed.frame && clipEnd(c) > ed.frame;
/** The clip the orange line cuts through: a selected one, else the main track, else any. */
export function atLine(): Clip | null {
  const p = ed.project, chosen = ed.selection.map(id => findClip(p, id)?.clip).find(c => c && under(c)); if (chosen) return chosen; if (ed.selection.length) return null;
  return p.tracks.find(t => t.id === ed.mainId)?.clips.find(under) ?? p.tracks.flatMap(t => t.clips).find(under) ?? null;
}
/** Throws away what is before or after the orange line. */
export function trimTo(side: 'start' | 'end') {
  const c = atLine(); if (!c) return ed.toast('Move the orange line over a clip to cut its start or end away.'); const ripple = ed.magnet && ed.isMain(c.id);
  if (ed.do(ed.step([{ op: 'trimClip', clip: c.id, [side]: ed.time(), ripple }]), side === 'start' ? 'Cut the start away' : 'Cut the end away') && side === 'start' && ripple) ed.seek(c.start);
}
/** Goes to the next or previous place where something starts or ends. */
export function toCut(way: 1 | -1) {
  const marks = [0, ed.length - 1, ...ed.project.tracks.flatMap(t => (t.id === 'captions' ? [] : t.clips.flatMap(c => [c.start, clipEnd(c)])))].filter(f => f >= 0 && f < ed.length && (way > 0 ? f > ed.frame : f < ed.frame)); if (marks.length) ed.seek(way > 0 ? Math.min(...marks) : Math.max(...marks));
}

export const hasSound = (c: Clip) => c.type === 'audio' || (c.type === 'video' && !!ed.project.media.find(m => m.id === c.mediaId)?.hasAudio);
/** Puts the sound of a video on a track of its own. */
export function detach(c: Clip) {
  const id = newId('c'), s = (f: number) => f / ed.project.fps, keys = c.keyframes.volume;
  if (ed.do([{ op: 'addClip', id, type: 'audio', media: c.mediaId, at: s(c.start), duration: s(c.duration), in: c.in, speed: c.speed, keepPitch: c.keepPitch, volume: c.volume, duck: c.duck, clean: c.clean, fadeIn: c.fadeIn, fadeOut: c.fadeOut }, ...(keys ? [{ op: 'setKeyframes', clip: id, prop: 'volume', keys } as Op, { op: 'setKeyframes', clip: c.id, prop: 'volume', keys: [] } as Op] : []), { op: 'updateClips', clips: [c.id], set: { volume: 0 } }], 'Detach sound')) ed.select([id]);
}
/** Holds the picture at the orange line for two seconds. */
export async function freeze(c: Clip) {
  const here = ed.history, p = ed.project, at = ed.time(), layer = evaluateLayer(p, c, ed.frame), m = p.media.find(x => x.id === c.mediaId); if (!m) return;
  const blob = await ed.work.call('picture', m.id, layer.sourceTime), name = `${m.name.replace(/\.[^.]+$/, '')} still.png`, file = new File([blob], name, { type: 'image/png' }); if (ed.history !== here) return;
  const still: Media = { id: newFileId(), name, kind: 'image', duration: 0, width: m.width, height: m.height, stored: '' }, id = newId('c'), track = findClip(ed.project, c.id)?.track.id; still.stored = still.id; if (!track) return;
  ed.give(still, file); void storeMedia(still.id, file).catch(() => {});
  const { x, y, scale, rotation, opacity } = layer, look: Op[] = layer.effects.map((e, i) => ({ op: 'addEffect', clips: [id], id: `${id}_${i}`, type: e.def.id, params: e.params }));
  if (ed.do([{ op: 'addMedia', media: still }, ...ed.step([{ op: 'addClip', id, media: still.id, track, at, duration: 2, insert: 'exact', x, y, scale, rotation, opacity, fit: c.fit, blend: c.blend }]), ...look], 'Freeze frame')) ed.select([id]);
}
export async function replace(c: Clip) {
  const [file] = await chooseFiles(c.type === 'audio' ? 'audio/*,video/*' : 'video/*,image/*,.mkv', false), [m] = file ? await ed.addFiles([{ name: file.name, file }], { place: false }) : []; if (!m || !findClip(ed.project, c.id)) return;
  const main = ed.isMain(c.id) && ed.magnet; ed.do(ed.step([{ op: 'updateClips', clips: [c.id], set: { media: m.id } }, ...(main ? [{ op: 'closeGaps', track: ed.mainId! } as Op] : [])]), `Replace with ${m.name}`);
}
