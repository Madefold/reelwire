import type { Op } from '../core/ops.ts';
import { sampleMusic, sampleOps } from '../core/sample.ts';
import { clipEnd, newId, projectFrames, type Clip, type ShaderKind } from '../core/types.ts';
import { ed } from './editor.ts';
import { croppable } from './faces/faces.ts';
import { follow } from './faces/Follow.tsx';
import { isBackup, openBackup } from './projects/backup.ts';
import { offerRoom } from './sound/sound.ts';

export const ACCEPT = 'video/*,audio/*,image/*,.mkv,.srt,.vtt';
export function chooseFiles(accept = ACCEPT, multiple = true): Promise<File[]> {
  return new Promise(ok => { const i = document.createElement('input'); i.type = 'file'; i.multiple = multiple; i.accept = accept; i.oncancel = () => ok([]); i.onchange = () => ok([...i.files!]); i.click(); });
}
/** Files from outside. A backup opens as a project, everything else goes into the library. */
export function bring(files: File[], o: Parameters<typeof ed.addFiles>[1] = {}) { const backup = files.find(f => isBackup(f.name)), rest = files.filter(f => !isBackup(f.name)); if (backup) openBackup(backup); if (rest.length) void ed.addFiles(rest.map(file => ({ name: file.name, file })), o); }
export async function pickFiles(o: Parameters<typeof ed.addFiles>[1] = {}) { bring(await chooseFiles(), o); }
export async function loadSample() {
  const [m] = await ed.addFiles([{ name: 'Night market loop.wav', file: new File([sampleMusic()], 'loop.wav', { type: 'audio/wav' }) }], { place: false });
  ed.do(sampleOps(m?.id), 'Open the sample'); ed.seek(Math.round(ed.project.fps * 1.6));
}

/** What a dragged library item carries. */
export type Item = { kind: 'media'; id: string } | { kind: 'text'; style: string } | { kind: 'generator'; id: string } | { kind: 'adjustment' } | { kind: 'transition' | 'effect'; id: string };
export const MIME = 'application/x-reelwire';
/** The browser hides the data of a drag until the drop, so the item in flight is kept here. */
export const dragging: { item: Item | null } = { item: null };

/** Text lasts four seconds, but does not make the video longer: near the end it gets what is left, or the last seconds. */
function textTime(at: number): { at: number; duration: number } {
  const end = ed.time(ed.length), left = end - at; return !end || at >= end || left >= 4 ? { at, duration: 4 } : left >= 1 ? { at, duration: left } : { at: Math.max(0, end - 4), duration: Math.min(4, end) };
}
export function itemOps(i: Item, at: number | undefined, track?: string): { ops: Op[]; id: string; label: string } | null {
  const id = newId('c'), place = { id, ...(at !== undefined ? { at } : {}), ...(track ? { track, insert: true } : {}) };
  if (i.kind === 'media') { const m = ed.project.media.find(x => x.id === i.id)!; return { id, label: `Add ${m.name}`, ops: [{ op: 'addClip', media: i.id, ...place }] }; }
  if (i.kind === 'text') return { id, label: 'Add text', ops: [{ op: 'addClip', type: 'text', textStyle: i.style, text: { content: i.style === 'caption' || i.style === 'caption-box' ? 'A line of speech' : 'Your text' }, ...place, ...textTime(at ?? ed.time()) }] };
  if (i.kind === 'generator') return { id, label: 'Add background', ops: [{ op: 'addClip', generator: { type: i.id }, ...place }] };
  if (i.kind === 'adjustment') return { id, label: 'Add adjustment layer', ops: [{ op: 'addClip', type: 'adjustment', ...place, at: at ?? ed.time() }] };
  return null;
}
export function addItem(i: Item, at?: number, track?: string) { const r = itemOps(i, at, track); if (r && ed.do(track === ed.mainId ? ed.step(r.ops) : r.ops, r.label)) { ed.select([r.id], i.kind !== 'media'); if (i.kind === 'text') editText(); if (i.kind === 'media') void offerRoom(ed); const c = ed.project.tracks.flatMap(t => t.clips).find(x => x.id === r.id); if (c && (ed.frame < c.start || ed.frame >= clipEnd(c))) ed.seek(c.start + Math.min(c.duration - 1, Math.round(ed.project.fps * 0.6))); } }

/** Puts the cursor in the selected text with everything marked, so typing replaces it. */
export function editText() { ed.set({ side: 'adjust' }); setTimeout(() => { const t = document.querySelector<HTMLTextAreaElement>('.adjust textarea'); t?.focus(); t?.select(); }, 0); }

export function applyShader(kind: ShaderKind, id: string, to?: Clip | null) {
  if (kind === 'generator') return addItem({ kind: 'generator', id });
  if (kind === 'effect') { const c = to ?? ed.target(); if (!c) return ed.toast('Select a clip first, then pick an effect.'); if (ed.do([{ op: 'addEffect', clips: [c.id], type: id }], `Add ${id}`)) ed.select([c.id], true); return; }
  const c = to ?? cutNear(); if (!c) return ed.toast('Transitions go between two clips. Add a second clip to the main track first.');
  if (ed.do([{ op: 'setTransition', clip: c.id, type: id, duration: c.transition?.duration ?? 0.6 }], `Add ${id} transition`)) { ed.select([c.id], true); const d = Math.round(((c.transition?.duration ?? 0.6) / 2) * ed.project.fps); ed.seek(Math.max(0, c.start - d - 6)); void ed.play(); setTimeout(() => { if (ed.playing) ed.pause(); }, 1500); }
}
/** The clip after the cut closest to the playhead, on the selected clip's track or the main one. */
export function cutNear(): Clip | null {
  const cutsOf = (t: typeof ed.project.tracks[number] | undefined) => (t?.clips ?? []).filter((c, i, a) => i > 0 && c.start - clipEnd(a[i - 1]) <= 1);
  const sel = ed.project.tracks.find(x => x.kind === 'visual' && x.id !== 'captions' && x.clips.some(c => ed.selection.includes(c.id))), selCuts = cutsOf(sel);
  const cuts = selCuts.length ? selCuts : cutsOf(ed.project.tracks.find(x => x.id === ed.mainId)), on = cuts.find(c => ed.selection.includes(c.id));
  return on ?? cuts.sort((a, b) => Math.abs(a.start - ed.frame) - Math.abs(b.start - ed.frame))[0] ?? null;
}
export const hasContent = () => projectFrames(ed.project) > 0;

/** After a shape change, shots that no longer match get black bars. One click fills the frame instead. */
export function offerFill() {
  const p = ed.project, shape = p.width / p.height, ids = p.tracks.find(t => t.id === ed.mainId)?.clips.filter(c => { const m = p.media.find(x => x.id === c.mediaId); return c.fit === 'contain' && m?.width && m.height && Math.abs(m.width / m.height / shape - 1) > 0.02; }).map(c => c.id) ?? [];
  if (ids.length) ed.toast('Your video leaves empty bars in this shape.', false, { label: 'Fill the frame', run: () => {
    const left = ids.filter(id => ed.project.tracks.some(t => t.clips.some(c => c.id === id))); if (!left.length || !ed.do([{ op: 'updateClips', clips: left, set: { fit: 'cover' } }], 'Fill the frame')) return;
    // Filling the frame cuts off the sides, so whoever talks should be in what is left.
    if (croppable(left).length) follow(left, true);
  } });
}
