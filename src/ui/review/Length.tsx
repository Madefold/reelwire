import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { applyOps } from '../../core/ops.ts';
import { allocate, pauses, shorten, type Span } from '../../core/review.ts';
import { clipEnd, projectFrames, type Project } from '../../core/types.ts';
import { Section } from '../adjust.tsx';
import { Slider } from '../controls.tsx';
import { clock, ed, useEd } from '../editor.ts';
import { jump } from './look.ts';

const sum = (list: Span[]) => list.reduce((n, s) => n + s.end - s.start, 0);
/** Pauses are remembered by their place in the file, so that a choice outlives edits before them. */
function nameOf(p: Project, s: Span): string { for (const t of p.tracks) for (const c of t.clips) if (c.mediaId && c.start <= s.start && clipEnd(c) > s.start) return `${c.mediaId}@${Math.round((c.in + ((s.start - c.start) / p.fps) * c.speed) * 10)}`; return `@${s.start}`; }

/** Makes the video shorter by its pauses: all of them, or as far as somebody wants. */
export function Length() {
  const e = useEd(), p = useDeferredValue(e.project), { fps } = p, now = projectFrames(p), all = useMemo(() => pauses(p, ed.levels), [p, e.levels.size]);
  const [kept, keep] = useState<ReadonlySet<string>>(new Set()), [wish, want] = useState<number | null>(null), join = useJoin();
  const free = all.filter(s => !kept.has(nameOf(p, s))), least = now - sum(free), goal = Math.max(least, Math.min(now, wish ?? least)), cuts = allocate(free, now - goal);
  if (!all.length) return <Section title="Length" extra={<span className="span">{clock(now / fps)}</span>}><p className="note">There are no long pauses to shorten.</p></Section>;
  const cut = () => {
    if (ed.project !== p) return; join.stop(); const at = ed.frame; if (ed.playing) ed.pause(); if (!ed.do([shorten(p, cuts, ed.levels)], 'Shorten pauses')) return; want(null);
    ed.seek(at - sum(cuts.filter(s => s.start < at).map(s => ({ ...s, end: Math.min(s.end, at) })))); // The picture stays the same.
  };
  let gone = 0; const at = new Map(cuts.map(c => { const start = c.start - gone; gone += c.end - c.start; return [free.find(s => s.start <= c.start && s.end >= c.end)!, { start, size: c.end - c.start }]; }));
  return <Section title="Length" extra={<span className="span">{clock(now / fps)}{gone > 0 && <> to <b>{clock((now - gone) / fps)}</b></>}</span>}>
    <div className="cutmap" aria-hidden="true">{cuts.map(s => <i key={s.start} style={{ left: `${(s.start / now) * 100}%`, width: `${((s.end - s.start) / now) * 100}%` }} />)}</div>
    {free.length > 0 && <Slider label="New length" value={goal / fps} min={least / fps} max={now / fps} step={0.1} unit="s" onDraft={v => want(v * fps <= least + 1 ? null : Math.round(v * fps))} onCommit={() => {}} />}
    <button type="button" className="btn wide" disabled={!cuts.length} onClick={cut}>{cuts.length === 1 ? 'Shorten one pause' : `Shorten ${cuts.length || 'the'} pauses`}</button>
    <details className="pauses"><summary>Choose the pauses</summary><ul>{all.map(s => {
      const id = nameOf(p, s), c = at.get(s), t = clock(Math.floor(s.start / fps)), on = join.on === id;
      return <li key={s.start}><label><input type="checkbox" checked={!kept.has(id)} aria-label={`Shorten the pause at ${t}`} onChange={() => { const next = new Set(kept); if (!next.delete(id)) next.add(id); keep(next); }} /></label><button type="button" className="when" aria-label={`Go to ${t}`} onClick={() => jump(Math.max(0, s.start - Math.round(fps / 2)))}>{t}</button><span>{c ? `${(c.size / fps).toFixed(1)} s less` : 'Stays'}</span>{c && <button type="button" className="link" aria-label={on ? 'Stop' : `Hear the cut at ${t}`} onClick={() => (on ? join.stop() : void join.hear(id, applyOps(p, [shorten(p, cuts, ed.levels)]).project, c.start))}>{on ? 'Stop' : 'Hear'}</button>}</li>;
    })}</ul></details>
  </Section>;
}

const RATE = 48000;
/** Plays the second before and the second after a cut the way they will sound. The project does not change. */
function useJoin() {
  const [on, set] = useState<string | null>(null), ctx = useRef<AudioContext | null>(null), { playing } = useEd(), stop = () => { const c = ctx.current; ctx.current = null; set(null); if (c) void c.close(); };
  useEffect(() => stop, []); useEffect(() => { if (playing) stop(); }, [playing]);
  const hear = async (id: string, p: Project, frame: number) => {
    stop(); if (ed.playing) ed.pause(); const c = (ctx.current = new AudioContext({ sampleRate: RATE })), end = Math.round((projectFrames(p) / p.fps) * RATE), at = Math.round((frame / p.fps) * RATE), from = Math.max(0, at - RATE), size = Math.min(end, at + RATE) - from; set(id);
    try {
      const sides = await ed.work.call('audition', ed.lean(p), from, size); if (c !== ctx.current) return;
      const b = c.createBuffer(2, size, RATE), s = c.createBufferSource(); sides.forEach((x, i) => b.copyToChannel(x, i)); s.buffer = b; s.connect(c.destination); s.onended = () => { if (c === ctx.current) stop(); }; s.start();
    } catch (x) { if (c === ctx.current) { stop(); ed.toast((x as Error).message, true); } }
  };
  return { on, hear, stop };
}
