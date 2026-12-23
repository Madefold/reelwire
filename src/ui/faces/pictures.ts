/** Comparing small pictures: has the shot changed, and whose mouth moves. Pictures are RGBA, as a canvas gives them. */

const light = (px: ArrayLike<number>, i: number) => px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
const mean = (a: ArrayLike<number>) => { let n = 0; for (let i = 0; i < a.length; i++) n += a[i]; return n / (a.length || 1); };

/** The brightness of a picture in 32 x 18 fields. */
export function coarse(px: ArrayLike<number>, w: number, h: number, cols = 32, rows = 18): Float32Array {
  const out = new Float32Array(cols * rows), step = Math.max(1, Math.floor(w / cols / 5));
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { let v = 0, n = 0; for (let y = Math.floor((r * h) / rows); y < ((r + 1) * h) / rows; y += step) for (let x = Math.floor((c * w) / cols); x < ((c + 1) * w) / cols; x += step) { v += light(px, (y * w + x) * 4); n++; } out[r * cols + c] = v / n; }
  return out;
}
/** How far two coarse pictures are apart, 0 to 255. */
export function apart(a: Float32Array, b: Float32Array): number { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; }
/** Another camera or another place. Fast moves stay under 20, cuts start at 45. In dark pictures everything is closer together. */
export function newShot(a: Float32Array, b: Float32Array): boolean { const d = apart(a, b); return d > 28 || (d > 8 && d > 0.35 * Math.max(mean(a), mean(b))); }

/** How much a small part of the picture moved, whatever the light does: 0 is not at all, and a mouth that talks reaches 0.1 to 1. */
export function stir(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length / 4, x = new Float32Array(n), y = new Float32Array(n); for (let i = 0; i < n; i++) { x[i] = light(a, i * 4); y[i] = light(b, i * 4); }
  const mx = mean(x), my = mean(y); let moved = 0, shape = 0; for (let i = 0; i < n; i++) { moved += Math.abs(x[i] - mx - y[i] + my); shape += Math.abs(x[i] - mx); }
  // More than this is a cut between the two pictures, and says nothing about the mouth.
  const v = moved / (shape + 2 * n); return v > 2 ? 0 : Math.min(1, v);
}
