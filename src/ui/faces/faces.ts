import { follow, followOps, overhang, type Seen } from '../../core/framing.ts';
import { merge, missing, type Range } from '../../core/ranges.ts';
import { findClip, type Clip } from '../../core/types.ts';
import { GONE } from '../../engine/client.ts';
import { ed, type Job } from '../editor.ts';

/** The face finder in its own thread. It goes away when nobody needs it for a while. */
class Eye {
  private w: Worker | null = null;
  private n = 0;
  private waiting = new Map<number, { ok: (v: Seen[]) => void; no: (e: Error) => void; on: (done: number) => void }>();
  private idle: ReturnType<typeof setTimeout> | undefined;
  look(file: Blob, spans: Range[], step: number, on: (done: number) => void, signal?: AbortSignal): Promise<Seen[]> {
    signal?.throwIfAborted(); clearTimeout(this.idle); const id = ++this.n;
    if (!this.w) {
      const w = (this.w = new Worker(new URL('./faces.worker.ts', import.meta.url), { type: 'module' }));
      w.onerror = e => this.close(new Error(e.message || GONE));
      w.onmessage = ({ data: d }) => { const p = this.waiting.get(d.id); if (d.done !== undefined) return p?.on(d.done); this.waiting.delete(d.id); if (!this.waiting.size) this.idle = setTimeout(() => this.close(new Error('Closed')), 60000); if (d.error) p?.no(new Error(d.error)); else p?.ok(d.seen); };
    }
    const w = this.w; return new Promise((ok, no) => { this.waiting.set(id, { ok, no, on }); w.postMessage({ id, file, spans, step }); signal?.addEventListener('abort', () => { w.postMessage({ stop: id }); no(signal.reason as Error); }, { once: true }); });
  }
  close(why: Error) { clearTimeout(this.idle); this.w?.terminate(); this.w = null; for (const p of this.waiting.values()) p.no(why); this.waiting.clear(); }
}
const eye = new Eye();

/** What was seen in each file so far. Files do not change, so nobody has to look twice. */
const known = new Map<string, { seen: Seen[]; spans: Range[] }>();
export const seenIn = (media: string): Seen[] => known.get(media)?.seen ?? [];
function remember(media: string, spans: Range[], fresh: Seen[]) {
  const old = known.get(media) ?? { seen: [], spans: [] }, by = new Map<number, Seen>(); for (const s of [...old.seen, ...fresh]) { const k = Math.round(s.t * 1000), l = by.get(k); if (!l || l.cut === undefined) by.set(k, s); }
  known.set(media, { seen: [...by.values()].sort((a, b) => a.t - b.t), spans: merge([...old.spans, ...spans]) });
}

/** Looks for faces in the parts of the files that these clips show. `on` hears how far it is, 0 to 1. */
export async function look(clips: Clip[], fps: number, on: (done: number) => void = () => {}, signal?: AbortSignal): Promise<void> {
  const want = new Map<string, Range[]>(); for (const c of clips) if (c.type === 'video' && c.mediaId) want.set(c.mediaId, [...(want.get(c.mediaId) ?? []), [c.in, c.in + (c.duration / fps) * c.speed]]);
  const long = (r: Range[]) => r.reduce((n, [a, b]) => n + b - a, 0), todo = [...want].flatMap(([id, r]) => { const spans = missing(merge(r, 1), known.get(id)?.spans ?? [], 0.01), file = ed.files.get(id); return spans.length && file ? [{ id, file, spans, size: long(spans) }] : []; }), total = todo.reduce((n, t) => n + t.size, 0); let done = 0;
  // Five pictures a second are enough to follow somebody who walks. Very long videos get by with half of that.
  for (const t of todo) { remember(t.id, t.spans, await eye.look(t.file, t.spans, total > 900 ? 0.4 : 0.2, d => on((done + d * t.size) / total), signal)); done += t.size; on(done / total); }
}

/** The clips among these that would stick out of the frame when they fill it, so that somebody has to choose what is shown. */
export const croppable = (ids: string[]): Clip[] => ids.flatMap(id => { const c = findClip(ed.project, id)?.clip; return c && overhang(ed.project, c) ? [c] : []; });
/** Makes clips fill the frame and stay on whoever talks. */
export function followFaces(ids: string[], by?: string): Job {
  return ed.job('faces', 'Looking for faces', async j => {
    const here = ed.history, clips = croppable(ids); if (!clips.length) throw new Error('The whole picture is in view already'); const stop = new AbortController(); j.cancel = () => stop.abort(new Error('Cancelled'));
    await look(clips, ed.project.fps, d => { j.done = d; ed.emit(); }, stop.signal); if (ed.history !== here) throw new Error('Cancelled');
    const p = ed.project, ops = followOps(p, follow(p, croppable(ids), seenIn)); if (!ops.length) throw new Error('No face was found'); ed.run(ops, 'Follow the face', by); return 'The picture stays on the face now';
  });
}
