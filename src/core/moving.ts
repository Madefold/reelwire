import type { Media } from './types.ts';

// Pictures that move. GIF, WebP and PNG files say how long each of their frames is shown.

/** Browsers show frames that claim to be shorter than this for a tenth of a second, and files are made with that in mind. */
const SHORTEST = 0.011;

const word = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));
function* gif(b: Uint8Array, v: DataView) {
  const table = (flags: number) => (flags & 128 ? 6 << (flags & 7) : 0); let i = 13 + table(b[10]), wait = 0;
  const skip = () => { while (b[i]) i += b[i] + 1; i++; };
  while (i < b.length) {
    const kind = b[i++];
    if (kind === 0x21) { if (b[i++] === 0xf9) wait = v.getUint16(i + 2, true) / 100; skip(); }
    else if (kind === 0x2c) { i += 9; i += table(b[i - 1]) + 1; skip(); if (i > b.length) return; yield wait; wait = 0; }
    else return;
  }
}
function* webp(b: Uint8Array, v: DataView) { for (let i = 12; i + 8 <= b.length;) { const size = v.getUint32(i + 4, true); if (word(b, i) === 'ANMF') yield (v.getUint16(i + 20, true) + b[i + 22] * 65536) / 1000; i += 8 + size + (size % 2); } }
function* png(b: Uint8Array, v: DataView) {
  let moves = false;
  for (let i = 8; i + 8 <= b.length; i += 12 + v.getUint32(i)) { const kind = word(b, i + 4); if (kind === 'acTL') moves = true; else if (kind === 'fcTL' && moves) yield v.getUint16(i + 28) / (v.getUint16(i + 30) || 100); }
}

/** The kind of a moving picture and how many seconds each of its frames is shown. Null when nothing moves. */
export function movingFrames(b: Uint8Array): { type: string; times: number[] } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), times: number[] = [], start = word(b, 0);
  const [type, read] = start === 'GIF8' ? (['image/gif', gif] as const) : start === 'RIFF' && word(b, 8) === 'WEBP' ? (['image/webp', webp] as const) : start === '\x89PNG' ? (['image/png', png] as const) : [];
  try { if (read) for (const t of read(b, v)) times.push(t < SHORTEST ? 0.1 : t); } catch { /* the file ends too early: what was read counts */ }
  return type && times.length > 1 ? { type, times } : null;
}

/** Which frame is on after `t` seconds. The picture starts again when it is over. */
export function frameOn(times: number[], t: number): number {
  const round = times.reduce((a, b) => a + b, 0); let left = t % round; if (left < 0) left += round;
  // Half a millisecond is less than any frame lasts, and more than sums of fractions are off.
  for (let i = 0; i < times.length; i++) { left -= times[i]; if (left < -5e-4) return i; } return 0;
}

/** Seconds a file is placed for by itself. A moving picture gets whole rounds. */
export const usualLength = (m: Media) => (m.kind !== 'image' ? m.duration : m.duration ? m.duration * Math.ceil(3 / m.duration - 1e-6) : 4);
