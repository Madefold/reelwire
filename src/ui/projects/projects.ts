import { copyOf, projectFrames } from '../../core/types.ts';
import { ed } from '../editor.ts';
import * as store from '../storage.ts';

const PICTURE = { w: 400, h: 225, most: 80 }, pictures = new Map<string, { at: number; image: ImageBitmap | null }>();
/** What a project looks like, or how it looked before its last changes. */
export const picture = (s: store.Saved) => pictures.get(s.id)?.image ?? undefined;
let wanted: store.Saved[] = [], drawing = false;
/** Draws the pictures that are missing, one after the other, as long as the list is open. */
export async function draw(list: store.Saved[]) {
  wanted = list; if (drawing) return; drawing = true;
  try {
    for (let s: store.Saved | undefined; ed.dialog === 'projects' && (s = wanted.find(x => pictures.get(x.id)?.at !== x.updated));) {
      const p = s.project, long = projectFrames(p), k = Math.min(PICTURE.w / p.width, PICTURE.h / p.height); let image: ImageBitmap | null = null;
      // The very first picture is often black.
      if (long) try { image = (await ed.lend(p, () => ed.work.call('thumbs', [{ project: p, frame: Math.floor(Math.min(long * 0.1, p.fps * 3)) }], Math.round(p.width * k), Math.round(p.height * k))))[0]; } catch (e) { console.warn('Picture:', e); }
      pictures.get(s.id)?.image?.close(); pictures.delete(s.id); pictures.set(s.id, { at: s.updated, image }); if (pictures.size > PICTURE.most) { const [id, old] = pictures.entries().next().value!; old.image?.close(); pictures.delete(id); } ed.emit();
    }
  } finally { drawing = false; }
}

export async function duplicate(s: store.Saved) { await store.saveProject(copyOf(s.project)); }
/** Deletes a project after asking. The files that no other project uses go with it. */
export async function remove(s: store.Saved): Promise<boolean> {
  if (!(await ed.free(s.id))) { ed.toast(`"${s.name}" is open in another tab. Close it there first.`, true); return false; }
  if (!(await ed.ask({ title: `Delete "${s.name}"?`, text: 'This cannot be undone. Your own video files stay where they are.', action: 'Delete', bad: true }))) return false;
  if (s.id === ed.project.id) await ed.create(); await store.removeProject(s.id); await store.sweepMedia(ed.project.media.map(m => m.id)); return true;
}
