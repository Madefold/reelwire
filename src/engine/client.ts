import type { Box } from './compositor.ts';
import type { Api } from './worker.ts';

export type EngineEvent = { ev: 'frame'; frame: number; exact: boolean; boxes?: Box[] } | { ev: 'ended' } | { ev: 'lost' } | { ev: 'back' } | { ev: 'error'; message: string } | { ev: 'progress'; job: number; done: number } | { ev: 'remover'; done: number };

/** Said when a part of the app is not there: it was not stored yet and there is no connection, or a newer version took its place. */
export const GONE = 'A part of Reelwire could not be loaded. Check the connection and reload the page. Your work is saved.';
const plain = (m: string) => (/imported module|module script/i.test(m) ? GONE : m);

/** Typed calls into an engine worker. */
export class Engine {
  private w: Worker;
  private n = 0;
  private waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  onevent: (e: EngineEvent) => void = () => {};
  constructor() {
    this.w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.w.onmessage = e => { const d = e.data; if (d.ev) return this.onevent(d); const p = this.waiting.get(d.id); this.waiting.delete(d.id); if (d.e !== undefined) p?.no(new Error(plain(d.e))); else p?.ok(d.r); };
    this.w.onerror = e => this.onevent({ ev: 'error', message: e.message || GONE });
  }
  call<K extends keyof Api>(m: K, ...a: Parameters<Api[K]>): Promise<Awaited<ReturnType<Api[K]>>> { return this.send(m, a, []); }
  attach(c: OffscreenCanvas) { return this.send('attach', [c], [c]); }
  glance(id: string, list: { t: number; image: ImageBitmap; w: number; h: number }[]) { return this.send('glance', [id, list], list.map(g => g.image)); }
  private send(m: string, a: unknown[], t: Transferable[]): Promise<any> { const id = ++this.n; return new Promise((ok, no) => { this.waiting.set(id, { ok, no }); this.w.postMessage({ id, m, a }, t); }); }
  close() { this.w.terminate(); }
}
