import { expect } from 'vitest';
import { applyOps, type Op } from '../src/core/ops.ts';
import { clipEnd, emptyProject, findClip, type Project } from '../src/core/types.ts';

/** A project with one video, one song and one picture imported and nothing on the timeline. */
export const base = (): Project => ({ ...emptyProject(), media: [
  { id: 'v', name: 'v.mp4', kind: 'video', duration: 20, width: 1920, height: 1080, fps: 30, hasAudio: true, stored: null },
  { id: 'a', name: 'a.mp3', kind: 'audio', duration: 60, stored: null }, { id: 'i', name: 'i.png', kind: 'image', duration: 0, width: 10, height: 10, stored: null }] });
export const run = (p: Project, ...ops: Op[]) => applyOps(p, ops).project;
export const main = (p: Project) => p.tracks[0].clips.map(c => [c.id, c.start / p.fps, clipEnd(c) / p.fps, +c.in.toFixed(3)]);
export const clip = (p: Project, id: string) => findClip(p, id)!.clip;
/** What every project must be after any edit: whole frames, no overlaps, nothing past the end of its file. */
export const sane = (p: Project) => { for (const t of p.tracks) t.clips.forEach((c, i) => { expect(c.duration).toBeGreaterThan(0); expect(Number.isInteger(c.start) && Number.isInteger(c.duration)).toBe(true); if (i) expect(c.start).toBeGreaterThanOrEqual(clipEnd(t.clips[i - 1])); const m = p.media.find(x => x.id === c.mediaId); if (m && m.kind !== 'image') expect(c.in + (c.duration / p.fps) * c.speed).toBeLessThanOrEqual(m.duration + 1 / p.fps); }); };
/** The same row of numbers each time, between -1 and 1. */
export const noise = (n: number, seed = 1) => { let s = seed; return Float32Array.from({ length: n }, () => ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1); };
