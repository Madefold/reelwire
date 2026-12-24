/**
 * The sums around the noise model (DeepFilterNet 3): sound is cut into overlapping pieces, each piece into its frequencies. The model says
 * how much of 32 bands is voice, and for the lower 4.8 kHz how to put each frequency together from five neighbouring pieces. It listens to
 * both sides as one, and the answer is used for each side alike, so whoever stands on the left stays on the left.
 */
export const SIZE = 960, HOP = SIZE / 2;
const BINS = HOP + 1, BANDS = 32, DEEP = 96, ORDER = 5, BEFORE = 2, SLOW = 0.99;

const WINDOW = Float32Array.from({ length: SIZE }, (_, i) => Math.sin((Math.PI / 2) * Math.sin((Math.PI * (i + 0.5)) / SIZE) ** 2));
const COS = Float64Array.from({ length: SIZE }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE)), SIN = Float64Array.from({ length: SIZE }, (_, i) => Math.sin((2 * Math.PI * i) / SIZE));
/** How many frequencies each band has. Ears tell low tones apart better than high ones. */
export const WIDTHS = (() => {
  const Q = 9.265, W = 24.7 * Q, top = Q * Math.log(1 + 24000 / W), out: number[] = []; let last = 0, over = 0;
  for (let i = 1; i <= BANDS; i++) { const f = Math.round((W * (Math.exp((i * top) / BANDS / Q) - 1)) / 50); let n = f - last - over; if (n < 2) { over = 2 - n; n = 2; } else over = 0; out.push(n); last = f; }
  out[BANDS - 1] += BINS - out.reduce((a, b) => a + b, 0); return out;
})();
const BAND = WIDTHS.flatMap((n, b) => Array<number>(n).fill(b));

let xr = new Float64Array(SIZE), xi = new Float64Array(SIZE), yr = new Float64Array(SIZE), yi = new Float64Array(SIZE);
/** Fourier transform of `xr` and `xi`, in place. `way` is 1 there and -1 back. */
function transform(way: 1 | -1) {
  for (let n = SIZE, s = 1, i = 0; n > 1; i++) {
    const r = [4, 4, 4, 5, 3][i], m = n / r, b = s * m;
    for (let p = 0; p < m; p++) {
      if (r === 4) {
        const c1 = COS[p * s], d1 = way * SIN[p * s], c2 = COS[2 * p * s], d2 = way * SIN[2 * p * s], c3 = COS[3 * p * s], d3 = way * SIN[3 * p * s];
        for (let q = 0, a = s * p, to = s * 4 * p; q < s; q++, a++, to++) {
          const e = xr[a] + xr[a + 2 * b], f = xi[a] + xi[a + 2 * b], g = xr[a] - xr[a + 2 * b], h = xi[a] - xi[a + 2 * b], u = xr[a + b] + xr[a + 3 * b], v = xi[a + b] + xi[a + 3 * b], w = way * (xi[a + b] - xi[a + 3 * b]), z = way * (xr[a + 3 * b] - xr[a + b]);
          yr[to] = e + u; yi[to] = f + v; const re1 = g + w, im1 = h + z, re2 = e - u, im2 = f - v, re3 = g - w, im3 = h - z;
          yr[to + s] = re1 * c1 + im1 * d1; yi[to + s] = im1 * c1 - re1 * d1; yr[to + 2 * s] = re2 * c2 + im2 * d2; yi[to + 2 * s] = im2 * c2 - re2 * d2; yr[to + 3 * s] = re3 * c3 + im3 * d3; yi[to + 3 * s] = im3 * c3 - re3 * d3;
        }
      } else for (let j = 0; j < r; j++) {
        const t = p * j * s, C = COS[t], D = way * SIN[t];
        for (let q = 0; q < s; q++) {
          let re = 0, im = 0; for (let k = 0; k < r; k++) { const x = (((j * k) % r) * SIZE) / r, c = COS[x], d = way * SIN[x], u = xr[q + s * p + b * k], v = xi[q + s * p + b * k]; re += u * c + v * d; im += v * c - u * d; }
          yr[q + s * (r * p + j)] = re * C + im * D; yi[q + s * (r * p + j)] = im * C - re * D;
        }
      }
    }
    [xr, yr] = [yr, xr]; [xi, yi] = [yi, xi]; n = m; s *= r;
  }
}
/** For tests. */
export function fourier(re: ArrayLike<number>, im: ArrayLike<number>, way: 1 | -1 = 1): [Float64Array, Float64Array] { xr.set(re); xi.set(im); transform(way); return [xr.slice(), xi.slice()]; }

/** A stretch of sound as frequencies. Left is the real part and right the imaginary one, so both are done at once. */
export class Spectrum {
  readonly count: number;
  private re: Float32Array;
  private im: Float32Array;
  constructor(l: Float32Array, r: Float32Array) {
    const n = (this.count = Math.ceil(l.length / HOP) + 1); this.re = new Float32Array(n * SIZE); this.im = new Float32Array(n * SIZE);
    for (let t = 0; t < n; t++) { for (let i = 0, at = (t - 1) * HOP; i < SIZE; i++, at++) { xr[i] = ((l[at] ?? 0) * WINDOW[i]) / SIZE; xi[i] = ((r[at] ?? 0) * WINDOW[i]) / SIZE; } transform(1); this.re.set(xr, t * SIZE); this.im.set(xi, t * SIZE); }
  }
  /** What the model wants to see: how loud each band is, and the lower frequencies, both compared with the last second. */
  features(): { bands: Float32Array; low: Float32Array } {
    const n = this.count, bands = new Float32Array(n * BANDS), low = new Float32Array(2 * n * DEEP), mean = Float32Array.from({ length: BANDS }, (_, i) => -60 - (30 * i) / (BANDS - 1)), unit = Float32Array.from({ length: DEEP }, (_, i) => 0.001 - (0.0009 * i) / (DEEP - 1));
    for (let t = 0; t < n; t++) {
      const at = t * SIZE, sum = new Float64Array(BANDS);
      for (let k = 0; k < BINS; k++) {
        const o = at + ((SIZE - k) % SIZE), a = this.re[at + k], b = this.im[at + k], c = this.re[o], d = this.im[o], re = (a + c + b + d) / 4, im = (b - d + c - a) / 4, e = re * re + im * im; sum[BAND[k]] += e;
        if (k < DEEP) { unit[k] = Math.sqrt(e) * (1 - SLOW) + unit[k] * SLOW; const g = 1 / Math.sqrt(unit[k]); low[t * DEEP + k] = re * g; low[(n + t) * DEEP + k] = im * g; }
      }
      for (let b = 0; b < BANDS; b++) { const v = 10 * Math.log10(sum[b] / WIDTHS[b] + 1e-10); mean[b] = v * (1 - SLOW) + mean[b] * SLOW; bands[t * BANDS + b] = (v - mean[b]) / 40; }
    }
    return { bands, low };
  }
  /** Keeps what the model takes for a voice. `gains` has 32 numbers for each piece, `mix` five complex ones for each of its lower frequencies. */
  keep(gains: Float32Array, mix: Float32Array) {
    const n = this.count, re = new Float32Array(n * SIZE), im = new Float32Array(n * SIZE);
    for (let t = 0; t < n; t++) for (let k = 0; k < BINS; k++) {
      const at = t * SIZE, o = (SIZE - k) % SIZE;
      if (k >= DEEP) { const g = gains[t * BANDS + BAND[k]]; re[at + k] = this.re[at + k] * g; im[at + k] = this.im[at + k] * g; if (o !== k) { re[at + o] = this.re[at + o] * g; im[at + o] = this.im[at + o] * g; } continue; }
      let a = 0, b = 0, c = 0, d = 0;
      for (let i = 0; i < ORDER; i++) {
        const f = (t + i - BEFORE) * SIZE; if (f < 0 || f >= n * SIZE) continue; const w = 2 * ((i * n + t) * DEEP + k), u = mix[w], v = mix[w + 1];
        a += this.re[f + k] * u - this.im[f + k] * v; b += this.im[f + k] * u + this.re[f + k] * v; c += this.re[f + o] * u + this.im[f + o] * v; d += this.im[f + o] * u - this.re[f + o] * v;
      }
      re[at + k] = a; im[at + k] = b; if (k) { re[at + o] = c; im[at + o] = d; }
    }
    this.re = re; this.im = im;
  }
  /** Back to sound. */
  sound(): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
    const n = this.count, l = new Float32Array((n - 1) * HOP), r = new Float32Array((n - 1) * HOP);
    for (let t = 0; t < n; t++) { xr.set(this.re.subarray(t * SIZE, (t + 1) * SIZE)); xi.set(this.im.subarray(t * SIZE, (t + 1) * SIZE)); transform(-1); for (let i = 0, at = (t - 1) * HOP; i < SIZE; i++, at++) if (at >= 0 && at < l.length) { l[at] += xr[i] * WINDOW[i]; r[at] += xi[i] * WINDOW[i]; } }
    return [l, r];
  }
}
