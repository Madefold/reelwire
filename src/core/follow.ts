import { isCaption, remap, type Where } from './slice.ts';
import { clipEnd, type Clip, type Project } from './types.ts';

/** Sounds up to this long, such as a whoosh or a spoken line, belong to a shot. Longer ones are music and stay where they are. */
const SOUND = 10;

/**
 * Titles, captions and short sounds belong to the shot they start on. Given the project before and after an edit of the main
 * track, this says where they go now, and which captions have lost all their words.
 */
export function follow(before: Project, after: Project): { moved: { clip: Clip; track: string }[]; gone: string[] } {
  const was = before.tracks.find(t => t.kind === 'visual')?.clips ?? [], now = after.tracks.find(t => t.kind === 'visual')?.clips ?? [], fps = before.fps;
  const moved: { clip: Clip; track: string }[] = [], gone: string[] = []; if (was === now || !was.length) return { moved, gone };
  const old = new Set(was.map(c => c.id)), byId = new Map(now.map(c => [c.id, c]));
  /** Where a deleted shot would have been: at the start of the next one that is left. */
  const join = (i: number) => { for (const c of was.slice(i + 1)) if (byId.has(c.id)) return byId.get(c.id)!.start; return now.length ? clipEnd(now.at(-1)!) : 0; };
  const where: Where = f => {
    const i = was.findLastIndex(c => c.start <= f); if (i < 0) return { at: f, on: '' }; const a = was[i], b = byId.get(a.id);
    if (f >= clipEnd(a)) return { at: (b ? clipEnd(b) : join(i)) + f - clipEnd(a), on: `after ${a.id}` };
    if ((a.type !== 'video' && a.type !== 'audio') || (b && b.mediaId !== a.mediaId)) return b ? { at: b.start + Math.min(f - a.start, b.duration - 1), on: b.id } : null;
    const source = a.in + ((f - a.start) / fps) * a.speed, on = (c: Clip) => c.start + ((source - c.in) / c.speed) * fps, holds = (c: Clip) => { const x = on(c); return x > c.start - 0.5 && x < clipEnd(c) - 1e-6; };
    if (b && holds(b)) return { at: on(b), on: b.id };
    const part = now.find(c => !old.has(c.id) && c.mediaId === a.mediaId && holds(c)); return part ? { at: on(part), on: part.id } : null;
  };
  const places = new Map(before.tracks.slice(1).flatMap(t => t.clips.map(c => [c.id, c.start])));
  for (const t of after.tracks) if (t.clips !== now) for (const c of t.clips) {
    if (places.get(c.id) !== c.start || (c.type === 'audio' && c.duration > SOUND * fps)) continue; // new, moved by the edit itself, or music
    if (isCaption(c, t.id)) { const next = remap(before, c, where); if (!next) gone.push(c.id); else if (next !== c) moved.push({ clip: next, track: t.id }); continue; }
    const start = Math.max(0, Math.round(where(c.start)?.at ?? join(was.findLastIndex(x => x.start <= c.start)))); if (start !== c.start) moved.push({ clip: { ...c, start }, track: t.id });
  }
  return { moved, gone };
}
