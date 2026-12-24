import type { Box } from './compositor.ts';
import type { Api } from './worker.ts';

export type EngineEvent = { ev: 'frame'; frame: number; exact: boolean; boxes?: Box[] } | { ev: 'ended' } | { ev: 'lost' } | { ev: 'back' } | { ev: 'error'; message: string } | { ev: 'progress'; job: number; done: number } | { ev: 'remover'; done: number };

/** Typed calls into an engine worker. */
export class Engine {
  private w: Worker;
  private n = 0;
  private waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  onevent: (e: EngineEvent) => void = () => {};
  constructor() {
    this.w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.w.onmessage = e => { const d = e.data; if (d.ev) return this.onevent(d); const p = this.waiting.get(d.id); this.waiting.delete(d.id); if (d.e !== undefined) p?.no(new Error(d.e)); else p?.ok(d.r); };
    this.w.onerror = e => this.onevent({ ev: 'error', message: e.message || 'The video engine stopped' });
  }
  call<K extends keyof Api>(m: K, ...a: Parameters<Api[K]>): Promise<Awaited<ReturnType<Api[K]>>> { return this.send(m, a, []); }
  attach(c: OffscreenCanvas) { return this.send('attach', [c], [c]); }
  glance(id: string, list: { t: number; image: ImageBitmap; w: number; h: number }[]) { return this.send('glance', [id, list], list.map(g => g.image)); }
  private send(m: string, a: unknown[], t: Transferable[]): Promise<any> { const id = ++this.n; return new Promise((ok, no) => { this.waiting.set(id, { ok, no }); this.w.postMessage({ id, m, a }, t); }); }
  close() { this.w.terminate(); }
}
