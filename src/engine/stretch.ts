/** Fills both channels with source samples from `from` on. */
export type Pull = (l: Float32Array, r: Float32Array, from: number, n: number) => Promise<boolean>;

const HALF = 1024, REACH = 512, FADE = Float32Array.from({ length: HALF }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / HALF));

/**
 * Plays sound faster or slower without changing its pitch. Overlapping pieces of 43 ms are taken from the source at the
 * new pace, and each is moved by up to 11 ms so that it carries on the wave of the piece before it.
 */
export class Stretch {
  private pull: Pull;
  private speed: number;
  /** Source sound in memory: left, right, and their sum for comparing. */
  private buf = [new Float32Array(0), new Float32Array(0), new Float32Array(0)];
  private base = 0;
  private len = 0;
  private any = false;
  /** Where the last piece was taken, its fading half, and the last finished half. */
  private at = 0;
  private tail = [new Float32Array(HALF), new Float32Array(HALF)];
  private out = [new Float32Array(HALF), new Float32Array(HALF)];
  private block = NaN;
  constructor(pull: Pull, speed: number) { this.pull = pull; this.speed = speed; }

  /** `start` counts samples from the start of the clip, `origin` is the source sample heard there. */
  async read(l: Float32Array, r: Float32Array, start: number, n: number, origin: number): Promise<boolean> {
    for (let i = 0; i < n;) {
      const b = Math.floor((start + i) / HALF), skip = start + i - b * HALF, m = Math.min(HALF - skip, n - i);
      if (b !== this.block) { if (b !== this.block + 1) await this.piece(b - 1, origin, false); await this.piece(b, origin, true); this.block = b; }
      l.set(this.out[0].subarray(skip, skip + m), i); r.set(this.out[1].subarray(skip, skip + m), i); i += m;
    }
    return this.any;
  }
  private async piece(k: number, origin: number, follow: boolean) {
    const want = Math.round(origin + (k * HALF + HALF) * this.speed - HALF), next = this.at + HALF;
    await this.ensure(follow ? Math.min(next, want - REACH) : want, Math.max(follow ? next + HALF : 0, want + REACH + 2 * HALF));
    const at = follow ? this.match(next, want) : want, o = at - this.base;
    for (const c of [0, 1]) { const s = this.buf[c], t = this.tail[c], u = this.out[c]; for (let j = 0; j < HALF; j++) { u[j] = t[j] + s[o + j] * FADE[j]; t[j] = s[o + HALF + j] * (1 - FADE[j]); } }
    this.at = at;
  }
  /** The place near `want` that looks most like what would have come next. */
  private match(next: number, want: number): number {
    const m = this.buf[2], a = next - this.base; let best = want, top = 0;
    const score = (p: number, step: number) => { const b = p - this.base; let dot = 0, e = 1e-9; for (let j = 0; j < HALF; j += step) { const v = m[b + j]; dot += m[a + j] * v; e += v * v; } return dot / Math.sqrt(e); };
    for (let d = -REACH; d <= REACH; d += 4) { const s = score(want + d, 4); if (s > top) { top = s; best = want + d; } }
    if (!top) return want;
    const near = best; top = 0; for (let p = Math.max(want - REACH, near - 4); p <= Math.min(want + REACH, near + 4); p++) { const s = score(p, 1); if (s > top) { top = s; best = p; } }
    return best;
  }
  private async ensure(from: number, to: number) {
    if (from < this.base || from > this.base + this.len) { this.base = from; this.len = 0; }
    if (to <= this.base + this.len) return;
    const drop = from - this.base, n = Math.max(to - this.base - this.len, 4096), size = this.len - drop + n;
    this.buf = this.buf.map(b => { const x = size > b.length ? new Float32Array(size * 2) : b; x.set(b.subarray(drop, this.len)); return x; });
    this.base = from; this.len -= drop;
    const [l, r, m] = this.buf.map(b => b.subarray(this.len, this.len + n)); l.fill(0); r.fill(0); if (await this.pull(l, r, this.base + this.len, n)) this.any = true;
    for (let i = 0; i < n; i++) m[i] = l[i] + r[i]; this.len += n;
  }
}
