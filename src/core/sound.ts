import { sounds, speaking } from './hearing.ts';
import { merge, missing, type Range } from './ranges.ts';
import type { Clip, Media, Project } from './types.ts';

/** When somebody speaks in a file, in seconds. The words say it best; where nobody has listened yet, the loudness has to do. */
export function speech(m: Media, levels?: Float32Array): Range[] {
  const words = (m.words ?? []).map((w): Range => [w.start, w.end]); return merge([...words, ...(levels?.length && sounds(levels) === 'voice' ? missing(speaking(levels), m.heard ?? []) : [])], 0.3);
}

/** The file whose sound a clip plays, unless its volume is zero. */
export const audible = (p: Project, c: Clip): Media | undefined => { const m = p.media.find(x => x.id === c.mediaId); return m && (c.type === 'audio' || (c.type === 'video' && m.hasAudio)) && (c.volume > 0 || !!c.keyframes.volume?.length) ? m : undefined; };
/** Somebody speaks in a clip that is not one of these, so there is something to make room for. */
export const voiced = (p: Project, ids: string[], spoken: (m: Media) => Range[]): boolean => p.tracks.some(t => !t.muted && t.clips.some(c => { const m = c.duck || ids.includes(c.id) ? undefined : audible(p, c); return !!m && spoken(m).length > 0; }));

const known = new WeakMap<Project, Range[]>();
/** When somebody speaks on the timeline, in seconds. Clips that make room for voices are not asked. Files say it in `talk`. */
export function talk(p: Project): Range[] {
  let out = known.get(p); if (out) return out; const all: Range[] = [];
  for (const t of p.tracks) if (!t.muted) for (const c of t.clips) {
    if (c.duck) continue; const start = c.start / p.fps, end = start + c.duration / p.fps;
    for (const [a, b] of audible(p, c)?.talk ?? []) { const x = Math.max(start, start + (a - c.in) / c.speed), y = Math.min(end, start + (b - c.in) / c.speed); if (y > x) all.push([x, y]); }
  }
  known.set(p, (out = merge(all, PAUSE))); return out;
}
/** Seconds: a pause that is not worth coming back for, and how long going down and coming back take. */
const PAUSE = 1.4, DOWN = 0.4, UP = 1, HOLD = 0.2;
/** How loud a sound that makes room is at a moment, from 0 to 1. It steps back shortly before a voice begins, by `db` decibels. */
export function room(list: Range[], t: number, db: number): number {
  let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m][0] <= t) lo = m + 1; else hi = m; }
  const last = list[lo - 1], next = list[lo], ease = (x: number) => { const v = Math.max(0, Math.min(1, x)); return v * v * (3 - 2 * v); };
  const there = Math.max(last ? ease(1 - (t - last[1] - HOLD) / UP) : 0, next ? ease(1 - (next[0] - 0.05 - t) / DOWN) : 0); return 10 ** ((-db * there) / 20);
}

/** How long a sound of this length fades out where it does not come to an end of its own, in seconds. */
export const fadeFor = (length: number) => Math.round(Math.min(1.5, length / 3) * 10) / 10;

/** What a good voice reaches in finished videos, in LUFS. Video sites turn everything down to about this. */
const TARGET = -16;
/** The volume at which something of this loudness is as loud as everything else. Null when there is nothing to hear. */
export function matched(lufs: number, most: number): number | null { return lufs < -60 ? null : Math.round(Math.min(most, Math.max(0.05, 10 ** ((TARGET - lufs) / 20))) * 100) / 100; }

/** Loudness the way ears and broadcasters measure it (ITU-R BS.1770). `power` is what a tenth of a second carries, both sides together. Pauses do not count. */
export function loudnessOf(power: number[]): number {
  const all: number[] = [], lufs = (v: number) => -0.691 + 10 * Math.log10(Math.max(1e-12, v)), mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length); for (let i = 0; i + 4 <= power.length; i++) all.push(mean(power.slice(i, i + 4))); if (!all.length) return lufs(mean(power));
  const some = all.filter(v => lufs(v) > -70), edge = lufs(mean(some)) - 10; return some.length ? lufs(mean(some.filter(v => lufs(v) > edge))) : -120;
}
