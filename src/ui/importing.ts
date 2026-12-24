import { parseSrt, readText } from '../core/captions.ts';
import type { Op } from '../core/ops.ts';
import { shape } from '../core/recorded.ts';
import { clipEnd, findClip, newFileId, newId, type Media } from '../core/types.ts';
import type { Editor } from './editor.ts';
import { offerRoom } from './sound/sound.ts';
import * as store from './storage.ts';

export interface Incoming { name: string; file: File; storedId?: string }
export interface Placing { place?: boolean; at?: number; track?: string; by?: string }
export const SUBTITLES = /\.(srt|vtt)$/i;

/** Drawings have no pixels of their own, and the video engine cannot read them. They become a picture that is sharp up to 2K. */
async function drawSvg(f: File): Promise<File> {
  const bad = () => new Error(`"${f.name}" is not a drawing this browser can read`), el = new DOMParser().parseFromString(await f.text(), 'image/svg+xml').documentElement; if (el.nodeName !== 'svg') throw bad();
  const own = (k: string) => { const v = el.getAttribute(k) ?? ''; return /%$/.test(v.trim()) ? 0 : parseFloat(v) || 0; }, box = (el.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number), w = own('width') || box[2] || 300, h = own('height') || box[3] || 150, k = 2048 / Math.max(w, h), c = document.createElement('canvas');
  if (!el.hasAttribute('viewBox')) el.setAttribute('viewBox', `0 0 ${w} ${h}`); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); el.setAttribute('width', String(c.width)); el.setAttribute('height', String(c.height));
  const img = new Image(), url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(el)], { type: 'image/svg+xml' }));
  try { img.src = url; await img.decode(); c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); } catch { throw bad(); } finally { URL.revokeObjectURL(url); }
  return new File([await new Promise<Blob>((ok, no) => c.toBlob(b => (b ? ok(b) : no(bad())), 'image/png'))], f.name, { type: 'image/png' });
}

/** Puts the captions of a subtitle file on the timeline and says how many there are. */
export async function addSubtitles(ed: Editor, name: string, file: Blob, by?: string): Promise<number> {
  const srt = readText(new Uint8Array(await file.arrayBuffer())), all = parseSrt(srt).length; if (!all) throw new Error(`"${name}" has no captions in it`);
  const made = ed.run([{ op: 'addCaptions', srt }], `Import ${name}`, by)[0].length, late = all - made;
  if (late > 0) ed.toast(`${late} ${late === 1 ? 'caption was' : 'captions were'} after the end of the video, so ${late === 1 ? 'it was' : 'they were'} left out.`); return made;
}

/** Adds files to the library, and to the timeline when `place` is set or the timeline is still empty. */
export async function addFiles(ed: Editor, files: Incoming[], o: Placing = {}): Promise<Media[]> {
  const here = ed.history, added: Media[] = [], bad: string[] = [], empty = !ed.length, at = { audio: o.at, visual: o.at }; ed.importing++; ed.emit();
  try {
    for (const { name, file: given, storedId } of files) {
      try {
        if (SUBTITLES.test(name)) { await addSubtitles(ed, name, given, o.by); continue; }
        const file = /\.svg$/i.test(name) || given.type === 'image/svg+xml' ? await drawSvg(given) : given, { note, ...info } = await ed.view.call('probe', file, name);
        if (ed.history !== here) break; // Another project was opened while this file was being read.
        const font = info.kind === 'font', twin = font ? ed.project.media.find(m => m.family === info.family) : undefined; if (twin && !ed.missing.has(twin.id)) { added.push(twin); if (!o.by) ed.toast(`${twin.family} is in this project already.`); continue; }
        const lost = twin ?? ed.project.media.find(m => ed.missing.has(m.id) && m.name === name && Math.abs(m.duration - info.duration) < 0.2), m: Media = lost ?? { ...info, id: storedId ?? newFileId(), stored: '' }; if (!lost) m.stored = m.id;
        ed.give(m, file); added.push(m);
        if (!storedId || lost) void store.storeMedia(m.id, file).catch((e: Error) => ed.toast(`${e.name === 'QuotaExceededError' ? 'There is not enough browser storage to keep' : 'This browser could not keep'} "${name}". It works now, but you will need to import it again after a reload.`, true));
        if (lost) { ed.send(ed.frame); ed.emit(); continue; }
        const add: Op = { op: 'addMedia', media: m }, label = `Import ${name}`; if (note) ed.toast(note);
        if (font || !(o.place ?? empty)) { ed.run([add], label, o.by); continue; }
        // Sound dropped on a picture track goes to a free sound track, and the other way round.
        const kind = m.kind === 'audio' ? 'audio' : 'visual', id = newId('c'), start = at[kind], track = ed.project.tracks.find(t => t.id === o.track)?.kind === kind ? o.track : undefined;
        const put: Op = { op: 'addClip', id, media: m.id, ...(start !== undefined ? { at: start, track, insert: !!track } : {}) }, first = shape(ed.project, m, name);
        try { ed.run([add, ...first, ...(track === ed.mainId ? ed.step([put]) : [put])], label, o.by); } catch (e) { ed.run([add], label, o.by); throw new Error(`"${name}" is in the library, but could not go on the timeline there. ${(e as Error).message}`); }
        const c = findClip(ed.project, id)?.clip; if (c && start !== undefined) at[kind] = clipEnd(c) / ed.project.fps;
      } catch (e) { bad.push((e as Error).message); }
    }
  } finally { ed.importing--; ed.emit(); }
  if (empty && ed.length && !o.by && !localStorage.getItem('reelwire.hint')) { localStorage.setItem('reelwire.hint', '1'); ed.toast('Drag the ends of a clip to trim it. Split cuts it in two at the orange line.', false, { label: 'Got it', run: () => {} }); }
  if (!o.by && added.some(m => m.kind === 'audio')) void offerRoom(ed);
  if (bad.length) { if (o.by) throw new Error(bad.join(' ')); ed.toast(bad.join(' '), true); }
  return added;
}
