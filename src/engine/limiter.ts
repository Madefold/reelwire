/** Loudest value that leaves the mixer. A little below full, because MP3 and AAC add to the peaks. */
const TOP = 10 ** (-1 / 20), STEP = 64, AHEAD = 4, LET_GO = 1 - Math.exp(-STEP / (0.12 * 48000));
type Sides = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];

/** Turns loud moments down just before they would be cut off, and lets go again slowly. Everything else stays exactly as it is. */
export class Limiter {
  private source: (start: number, n: number) => Promise<Sides>;
  /** Sound that was mixed and is not checked yet, and sound that is ready. */
  private raw: Sides = [new Float32Array(0), new Float32Array(0)];
  private done: Sides = [new Float32Array(0), new Float32Array(0)];
  /** The next sample to hand out, and the next one to mix. */
  private at = NaN;
  private mixed = 0;
  private held = 1;
  constructor(source: (start: number, n: number) => Promise<Sides>) { this.source = source; }
  reset() { this.at = NaN; }
  async read(start: number, n: number): Promise<Sides> {
    if (start !== this.at) { this.raw = [new Float32Array(0), new Float32Array(0)]; this.done = [new Float32Array(0), new Float32Array(0)]; this.at = this.mixed = start; this.held = 1; }
    const steps = Math.max(0, Math.ceil((n - this.done[0].length) / STEP)), need = (steps + AHEAD + 1) * STEP - this.raw[0].length; this.at = start + n;
    if (steps) {
      const fresh = await this.source(this.mixed, need); this.mixed += need; this.raw = join(this.raw, fresh); const ready = this.raw.map(x => x.slice(0, steps * STEP)) as Sides, top = this.peaks(steps + AHEAD + 1);
      const wish = (k: number) => { let g = 1; for (let j = 0; j <= AHEAD; j++) { const v = top[k + j] ?? 1; g = Math.min(g, v + ((1 - v) * j) / (AHEAD + 1)); } return g; };
      for (let k = 0, now = this.next(this.held, wish(0)); k < steps; k++) {
        const then = this.next(now, wish(k + 1)), a = Math.min(this.held, now), b = Math.min(now, then); if (a < 1 || b < 1) for (const x of ready) for (let i = 0; i < STEP; i++) x[k * STEP + i] *= a + ((b - a) * i) / STEP;
        this.held = now; now = then;
      }
      this.raw = this.raw.map(x => x.slice(steps * STEP)) as Sides; this.done = join(this.done, ready);
    }
    const out = this.done.map(x => x.slice(0, n)) as Sides; this.done = this.done.map(x => x.slice(n)) as Sides; return out;
  }
  private next(held: number, wish: number) { const g = Math.min(wish, held + (1 - held) * LET_GO); return g > 0.9999 ? Math.min(wish, 1) : g; }
  /** How far each step has to be turned down. */
  private peaks(n: number) { const [l, r] = this.raw; return Array.from({ length: n }, (_, k) => { let m = TOP; for (let i = k * STEP; i < (k + 1) * STEP; i++) { const a = Math.abs(l[i]), b = Math.abs(r[i]); if (a > m) m = a; if (b > m) m = b; } return TOP / m; }); }
}
const join = (a: Sides, b: Sides) => a.map((x, c) => { if (!x.length) return b[c]; const o = new Float32Array(x.length + b[c].length); o.set(x); o.set(b[c], x.length); return o; }) as Sides;
