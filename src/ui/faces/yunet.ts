/** Reads what the face model YuNet says. It looks at the picture in squares of 8, 16 and 32 pixels and answers for each of them. */

/** A face: its centre and size as fractions of the picture, and how sure the model is. */
export interface Face { x: number; y: number; w: number; h: number; sure: number; /** The corners of the mouth, as fractions of the picture. */ mouth: [number, number, number, number] }
/** The numbers of the model by name, such as "cls_8" and "bbox_32". */
export type Answer = Record<string, Float32Array>;

const STRIDES = [8, 16, 32], SURE = 0.6, SAME = 0.3;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** Both sides of a picture must be a multiple of 32. The longer one is `most` at most. */
export function modelSize(w: number, h: number, most: number): [number, number] { const k = most / Math.max(w, h), side = (v: number) => Math.max(32, Math.round((v * k) / 32) * 32); return [side(w), side(h)]; }

/** The model wants blue, green and red as three separate pictures, 0 to 255. */
export function planes(rgba: Uint8ClampedArray, out: Float32Array): Float32Array {
  const n = rgba.length / 4; for (let i = 0, j = 0; i < n; i++, j += 4) { out[i] = rgba[j + 2]; out[n + i] = rgba[j + 1]; out[2 * n + i] = rgba[j]; } return out;
}

/** The faces in a picture of `w` x `h` pixels, the surest first. */
export function readFaces(a: Answer, w: number, h: number, least = SURE): Face[] {
  const found: Face[] = [];
  for (const s of STRIDES) {
    const cls = a[`cls_${s}`], obj = a[`obj_${s}`], box = a[`bbox_${s}`], kps = a[`kps_${s}`], cols = Math.floor(w / s);
    for (let i = 0; i < cls.length; i++) {
      const sure = Math.sqrt(clamp(cls[i]) * clamp(obj[i])); if (sure < least) continue; const c = i % cols, r = Math.floor(i / cols), at = (k: number) => [((kps[i * 10 + k * 2] + c) * s) / w, ((kps[i * 10 + k * 2 + 1] + r) * s) / h];
      found.push({ x: ((c + box[i * 4]) * s) / w, y: ((r + box[i * 4 + 1]) * s) / h, w: (Math.exp(box[i * 4 + 2]) * s) / w, h: (Math.exp(box[i * 4 + 3]) * s) / h, sure, mouth: [...at(3), ...at(4)] as Face['mouth'] });
    }
  }
  // Squares next to each other find the same face. Only the surest answer stays.
  found.sort((x, y) => y.sure - x.sure); const out: Face[] = []; for (const f of found) if (!out.some(o => overlap(o, f) > SAME)) out.push(f); return out;
}
/** How much two faces cover each other: 0 not at all, 1 exactly. */
export function overlap(a: Pick<Face, 'x' | 'y' | 'w' | 'h'>, b: Pick<Face, 'x' | 'y' | 'w' | 'h'>): number {
  const side = (p: number, m: number, q: number, n: number) => Math.max(0, Math.min(p + m / 2, q + n / 2) - Math.max(p - m / 2, q - n / 2)), both = side(a.x, a.w, b.x, b.w) * side(a.y, a.h, b.y, b.h); return both / (a.w * a.h + b.w * b.h - both || 1);
}
