import type { Project } from '../core/types.ts';

export type Format = 'mp4' | 'webm' | 'gif' | 'mp3' | 'wav';
export type Quality = 'draft' | 'good' | 'best';
/** Bits for every pixel of every frame. */
const BITS = { draft: 0.05, good: 0.1, best: 0.2 };
/** A GIF holds each picture for whole hundredths of a second. Seven of them is as smooth as its size allows. */
export const GIF = { hold: 70, side: 480 };
export const soundOnly = (f: Format) => f === 'mp3' || f === 'wav';
export const SOUND_BITS = { mp3: 192000, wav: 1536000, video: 192000 };

export const videoBits = (width: number, height: number, fps: number, q: Quality = 'good') => Math.round(width * height * fps * BITS[q] * (fps > 40 ? 0.75 : 1));
export function outputSize(p: Project, height?: number) { const k = height ? height / Math.min(p.width, p.height) : 1, even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2); return { width: even(p.width), height: even(p.height) }; }
/** Roughly how large a file will be, in bytes. */
export function guessBytes(p: Project, o: { format: Format; height?: number; quality?: Quality; audio?: boolean }, seconds: number): number {
  if (o.format === 'mp3' || o.format === 'wav') return (SOUND_BITS[o.format] * seconds) / 8; const { width, height } = outputSize(p, o.height);
  return o.format === 'gif' ? (width * height * 0.45 * seconds * 1000) / GIF.hold : ((videoBits(width, height, p.fps, o.quality) + (o.audio === false ? 0 : SOUND_BITS.video)) * seconds) / 8;
}
