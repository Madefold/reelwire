/** Draws people with a few soft ellipses, close enough to real ones for the face finder, so that no picture of anybody is needed in tests. */

export type Rgb = [number, number, number];
/** RGBA pixels, the way a canvas gives them. */
export interface Paper { px: Uint8ClampedArray; w: number; h: number }
export interface Person { /** The middle of the head and half its height, in pixels. */ x: number; y: number; s: number; /** How far the mouth is open, 0 to 1. */ open?: number; skin?: Rgb; hair?: Rgb; shirt?: Rgb }

export function paper(w: number, h: number, [r, g, b]: Rgb): Paper { const px = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < px.length; i += 4) { px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255; } return { px, w, h }; }
/** An ellipse whose edge fades out over `soft` of its radius. */
export function blob(p: Paper, cx: number, cy: number, rx: number, ry: number, color: Rgb, soft = 0.08, alpha = 1): void {
  for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(p.h, cy + ry); y++) for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(p.w, cx + rx); x++) {
    const d = Math.hypot((x - cx) / rx, (y - cy) / ry); if (d >= 1) continue; const a = alpha * Math.min(1, (1 - d) / soft), i = (y * p.w + x) * 4; for (let k = 0; k < 3; k++) p.px[i + k] += (color[k] - p.px[i + k]) * a;
  }
}
export function draw(p: Paper, { x, y, s, open = 0, skin = [214, 168, 140], hair = [52, 36, 28], shirt = [40, 62, 96] }: Person): void {
  const dark = skin.map(v => v * 0.62) as Rgb, light = skin.map(v => Math.min(255, v * 1.12)) as Rgb, at = (dx: number, dy: number, rx: number, ry: number, c: Rgb, soft?: number, a?: number) => blob(p, x + dx * s, y + dy * s, rx * s, ry * s, c, soft, a);
  at(0, 2.35, 1.75, 1.25, shirt, 0.06); at(0, 1.05, 0.34, 0.5, dark, 0.1); at(0, -0.22, 0.86, 0.95, hair);
  for (const e of [-1, 1]) at(e * 0.74, 0.02, 0.13, 0.22, dark, 0.2);
  at(0, 0, 0.74, 1, skin, 0.05); at(0, -0.45, 0.5, 0.35, light, 0.9, 0.7); at(0, 0.98, 0.5, 0.2, dark, 0.9, 0.5);
  for (const e of [-1, 1]) { at(e * 0.36, 0.28, 0.26, 0.24, light, 0.9, 0.5); at(e * 0.7, 0.2, 0.2, 0.7, dark, 0.9, 0.45); }
  at(0, -0.92, 0.66, 0.34, hair, 0.2);
  for (const e of [-1, 1]) {
    at(e * 0.3, -0.12, 0.22, 0.15, dark, 0.9, 0.6); at(e * 0.3, -0.33, 0.21, 0.05, hair, 0.5, 0.95); at(e * 0.3, -0.12, 0.14, 0.065, [240, 238, 232], 0.2); at(e * 0.3, -0.12, 0.062, 0.066, [60, 40, 28], 0.2); at(e * 0.3, -0.12, 0.03, 0.03, [10, 8, 8], 0.2);
    at(e * 0.3, -0.185, 0.16, 0.03, [50, 30, 25], 0.6, 0.9); at(e * 0.09, 0.28, 0.05, 0.035, [90, 50, 42], 0.6, 0.9); at(e * 0.13, 0.2, 0.07, 0.16, dark, 0.9, 0.45);
  }
  at(0, 0.12, 0.06, 0.24, light, 0.9, 0.7); at(0, 0.53, 0.27, 0.075 + 0.09 * open, [170, 84, 80], 0.25);
  if (open > 0.05) at(0, 0.54, 0.2, 0.015 + 0.1 * open, [48, 16, 18], 0.25); else at(0, 0.53, 0.24, 0.015, [90, 38, 38], 0.5);
}
