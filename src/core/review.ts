import { transitionWindow } from './evaluate.ts';
import { clipEnd, projectFrames, type Project } from './types.ts';
import type { Op } from './ops.ts';

export interface Span { start: number; end: number }

/** Keep only interior pauses. Never infer that a silent opening or ending is disposable. */
export function pauses(p: Project, rms: Float32Array, db: number): Span[] {
  const threshold = 10 ** (db / 20), pad = Math.ceil(.15 * p.fps);
  const protectedSpans: Span[] = [];
  for (const track of p.tracks) track.clips.forEach((c, i) => {
    if (c.type === 'text') protectedSpans.push({ start: c.start, end: clipEnd(c) });
    const tr = transitionWindow(p, track.clips[i - 1], c);
    if (tr) protectedSpans.push({ start: tr[0], end: tr[1] });
    for (const edge of [c.start, clipEnd(c)]) protectedSpans.push({ start: edge - pad, end: edge + pad });
  });
  protectedSpans.sort((a,b) => a.start - b.start);
  const result: Span[] = [];
  let last = -1, cursor = 0;
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] < threshold) continue;
    if (last >= 0 && i - last - 1 >= 25) {
      let start = Math.ceil((last + 1) * p.fps / 50) + pad;
      const end = Math.floor(i * p.fps / 50) - pad;
      while (cursor < protectedSpans.length && protectedSpans[cursor].end <= start) cursor++;
      for (let j = cursor; j < protectedSpans.length && protectedSpans[j].start < end; j++) {
        const span = protectedSpans[j];
        if (span.start > start) result.push({ start, end: span.start });
        start = Math.max(start, span.end);
      }
      if (end > start) result.push({ start, end });
    }
    last = i;
  }
  return result;
}

/** Share the time budget proportionally. Round cumulative totals to avoid drift. */
export function allocate(spans: Span[], frames: number): Span[] {
  const total = spans.reduce((n,s) => n + s.end - s.start, 0);
  const target = Math.max(0, Math.min(total, Math.round(frames)));
  let available = 0, used = 0;
  return spans.map(s => {
    const size = s.end - s.start;
    available += size;
    const count = Math.round(available * target / total) - used;
    used += count;
    const start = s.start + Math.floor((size - count) / 2);
    return { start, end: start + count };
  }).filter(s => s.end > s.start);
}

export interface Finding { frame: number; label: string; detail: string; earlier?: number; fix?: Op }
export function review(p: Project, cps = 17): Finding[] {
  const findings: Finding[] = [], main = p.tracks.find(t => t.kind === 'visual');
  let edge = 0;
  for (const c of main?.clips ?? []) {
    if (c.start > edge) findings.push({ frame: edge, label: 'Main track gap', detail: (c.start - edge) + ' frames' });
    if (c.duration <= 3) findings.push({ frame: c.start, label: 'Flash cut', detail: c.name + ' · ' + c.duration + ' frames' });
    edge = clipEnd(c);
  }
  const stop = projectFrames(p);
  if (edge && edge < stop) findings.push({ frame: edge, label: 'Main track ends early', detail: (stop - edge) + ' frames remaining' });
  const seen = new Map<string,number>();
  const captions = p.tracks.find(t => t.id === 'captions')?.clips ?? [];
  captions.forEach((c,i) => {
    const detail = c.text?.content.trim() ?? '';
    const key = detail.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu, ' ').trim();
    const earlier = seen.get(key);
    if (earlier !== undefined && (key.split(' ').length >= 3 || [...key].length >= 12))
      findings.push({ frame: c.start, label: 'Repeated line', earlier, detail });
    seen.set(key, c.start);
    const chars = [...detail.replace(/\s+/g,' ')].length;
    const needed = Math.ceil(chars * p.fps / cps);
    if (needed <= c.duration) return;
    const end = c.start + needed;
    const fix: Op | undefined = end <= (captions[i+1]?.start ?? stop) && end <= stop
      ? { op: 'trimClip', clip: c.id, end: end / p.fps } : undefined;
    findings.push({ frame: c.start, label: Math.ceil(chars * p.fps / c.duration) + ' characters/s', detail, fix });
  });
  return findings.sort((a,b) => a.frame - b.frame);
}
