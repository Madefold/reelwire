import { AudioReader, type MediaPool, type Piece } from '../media.ts';

type Sides = [Float32Array, Float32Array];
/** The name of our own worker, so that nobody takes it for one that a stuck encoder left behind. */
export const OWN = 'reelwire';
/** The model in its own worker. One is enough for everything in this engine, and it goes away when nobody has needed it for a while. */
class Remover {
  /** The model is on this computer, so waiting for it takes less than a second. */
  ready = false;
  onload: (done: number) => void = () => {};
  private w: Worker | null = null;
  private n = 0;
  private waiting = new Map<number, { ok: (v: Sides) => void; no: (e: Error) => void }>();
  private rest: ReturnType<typeof setTimeout> | undefined;
  private loading: Promise<void> | null = null;
  private send(l?: Float32Array, r?: Float32Array): Promise<Sides> {
    clearTimeout(this.rest); this.rest = setTimeout(() => { if (!this.waiting.size) this.stop(); }, 120000);
    if (!this.w) {
      this.w = new Worker(new URL('./clean.worker.ts', import.meta.url), { type: 'module', name: OWN });
      this.w.onmessage = e => { const { id, l, r, e: bad, done } = e.data; if (done !== undefined) return this.onload(done); const p = this.waiting.get(id); this.waiting.delete(id); if (bad !== undefined) p?.no(new Error(bad)); else p?.ok([l, r]); };
      this.w.onerror = () => { const all = [...this.waiting.values()]; this.waiting.clear(); this.stop(); for (const p of all) p.no(new Error('The noise remover stopped. Try again.')); };
    }
    const id = ++this.n; return new Promise((ok, no) => { this.waiting.set(id, { ok, no }); this.w!.postMessage({ id, l, r }, l && r ? [l.buffer, r.buffer] : []); });
  }
  private stop() { this.w?.terminate(); this.w = null; this.loading = null; }
  load(): Promise<void> { return (this.loading ??= this.send().then(() => { this.ready = true; }, e => { this.loading = null; throw e; })); }
  async run(l: Float32Array, r: Float32Array): Promise<Sides> { await this.load(); return this.send(l, r); }
}
export const remover = new Remover();

const RATE = 48000, BLOCK = 4 * RATE, /** The model hears this much of what came before, or it would have to get used to the room again in every block. */ BEFORE = 2 * RATE, AFTER = 4800, JOIN = 960, KEEP = 6;
interface Block { raw: Sides; clean: Sides }

/** Files without their background noise, four seconds at a time. The same blocks whether the sound is played, jumped into or exported, so it is always the same sound. */
export class Cleaner {
  private pool: MediaPool;
  private blocks = new Map<string, Promise<Block>>();
  private readers = new Map<string, { reader: AudioReader; last: Promise<unknown> }>();
  constructor(pool: MediaPool) { this.pool = pool; }
  private block(id: string, k: number): Promise<Block> {
    const key = `${id}|${k}`; let b = this.blocks.get(key); if (b) { this.blocks.delete(key); this.blocks.set(key, b); return b; }
    b = this.make(id, k); this.blocks.set(key, b); b.catch(() => this.blocks.delete(key)); if (this.blocks.size > KEEP) this.blocks.delete(this.blocks.keys().next().value!); return b;
  }
  private async make(id: string, k: number): Promise<Block> {
    let r = this.readers.get(id); if (!r) this.readers.set(id, (r = { reader: new AudioReader(this.pool, id), last: Promise.resolve() })); const { reader } = r, from = k * BLOCK - BEFORE, n = BEFORE + BLOCK + AFTER, l = new Float32Array(n), rr = new Float32Array(n);
    const read = r.last.then(() => reader.read(l, rr, from / RATE, n, 1, RATE)); r.last = read.catch(() => {}); await read;
    const part = (x: Float32Array) => x.slice(BEFORE, BEFORE + BLOCK + JOIN), raw: Sides = [part(l), part(rr)], [a, b] = await remover.run(l, rr); return { raw, clean: [part(a), part(b)] };
  }
  /** The sound of a file from a moment on. `amount` is how much of the noise goes, from 0 to 1. */
  async *pieces(id: string, amount: number, from: number): AsyncGenerator<Piece, void, unknown> {
    const { audio } = await this.pool.open(id); if (!audio) return; const end = (await audio.computeDuration()) * RATE; let before: Block | null = null;
    for (let k = Math.floor((from * RATE) / BLOCK); k * BLOCK < end; k++) {
      const b = await this.block(id, k); if ((k + 1) * BLOCK < end) void this.block(id, k + 1).catch(() => {});
      const [l, r] = [0, 1].map(c => { const x = new Float32Array(BLOCK), y = b.clean[c], z = b.raw[c]; for (let i = 0; i < BLOCK; i++) x[i] = z[i] + (y[i] - z[i]) * amount; if (before) for (let i = 0; i < JOIN; i++) x[i] = x[i] * (i / JOIN) + (before.raw[c][BLOCK + i] + (before.clean[c][BLOCK + i] - before.raw[c][BLOCK + i]) * amount) * (1 - i / JOIN); return x; });
      before = b; yield { at: k * BLOCK, l, r };
    }
  }
  /** Lets go of the files. What was cleaned stays, so playing it again starts at once. */
  rest() { for (const r of this.readers.values()) r.reader.close(); this.readers.clear(); }
  drop(id: string) { this.readers.get(id)?.reader.close(); this.readers.delete(id); for (const key of [...this.blocks.keys()]) if (key.startsWith(`${id}|`)) this.blocks.delete(key); }
}
