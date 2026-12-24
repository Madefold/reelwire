import { useEffect, useMemo, useRef, useState } from 'react';
import { allocate, pauses, review } from '../core/review.ts';
import { applyOps, type Op } from '../core/ops.ts';
import type { Project } from '../core/types.ts';
import { ed, timecode, useEd } from './editor.ts';
import { Picker } from './pop.tsx';

function jump(frame: number) {
  if (ed.playing) ed.pause();
  ed.seek(frame);
}

function Runtime({ p, frames, rms }: { p: Project; frames: number; rms: Float32Array }) {
  const fps = p.fps, [db, threshold] = useState(-42);
  const spans = useMemo(() => pauses(p, rms, db), [p, rms, db]);
  const [keep, protect] = useState(new Set<number>());
  const [input, target] = useState('');
  const desired = input ? Math.round(Number(input) * fps) : 0;
  const valid = Number.isFinite(desired) && (!input || desired > 0 && desired < frames);
  const cuts = allocate(spans.filter(s => !keep.has(s.start)), valid ? frames - desired : 0);
  const saved = cuts.reduce((sum,s) => sum + s.end - s.start, 0);
  const after = frames - saved;
  const operation: Op = { op: 'cutRanges', ranges: cuts.map(s => [s.start / fps, s.end / fps]) };
  const audio = useRef<AudioContext | null>(null);
  const [listening, listen] = useState<number>();
  function stop() {
    const ctx = audio.current;
    audio.current = null;
    if (ctx) void ctx.close();
  }
  useEffect(() => { listen(undefined); return stop; }, [db, keep, input, ed.playing]);
  async function hear(join: number) {
    stop();
    if (listening === join) { listen(undefined); return; }
    const ctx = audio.current = new AudioContext({ sampleRate: 48000 });
    listen(join);
    try {
      await ctx.resume();
      if (ctx !== audio.current) return;
      const preview = ed.lean(applyOps(p, [operation]).project);
      const start = Math.max(0, Math.round(join / fps * 48000) - 48000);
      const end = Math.min(Math.round(after / fps * 48000), Math.round(join / fps * 48000) + 48000);
      const channels = await ed.work.call('audition', preview, start, end - start);
      if (ctx !== audio.current) return;
      const buffer = ctx.createBuffer(2, end - start, 48000);
      channels.forEach((channel, i) => buffer.copyToChannel(channel, i));
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.onended = () => { if (ctx === audio.current) { stop(); listen(undefined); } };
      source.start();
    } catch (err) {
      if (ctx === audio.current) { stop(); listen(undefined); ed.toast((err as Error).message, true); }
    }
  }
  let index = 0, removed = 0;
  function apply() {
    if (ed.project !== p || !cuts.length) return;
    jump(cuts[0].start);
    if (ed.do([operation], 'Tighten pauses')) {
      ed.toast('Removed ' + (saved / fps).toFixed(2) + ' s across all tracks. Undo restores the full edit.');
    }
  }
  return <>
    <label>Quiet below {db} dB<input type="range" min="-60" max="-20" value={db} onChange={ev => { threshold(+ev.target.value); protect(new Set()); }} /></label>
    {!spans.length ? <p className="note">No eligible pauses. Check for continuous music, muted sound or captions covering the pauses.</p> : <>
      <label>Target seconds<input type="text" inputMode="decimal" value={input} placeholder="Shortest" onChange={ev => target(ev.target.value)} /></label>
      <div className="runtime"><strong>{timecode(frames, fps)} → {timecode(after, fps)}</strong>
        <div className="cutmap">{cuts.map(s => <i key={s.start} style={{ left: s.start / frames * 100 + '%', width: (s.end - s.start) / frames * 100 + '%' }} />)}</div>
        {!valid ? 'Enter a shorter positive runtime.' : desired && after > desired ? 'Target out of reach. Showing shortest available.' : (saved / fps).toFixed(2) + ' s saved · ' + cuts.length + ' cuts'}
      </div>
      <p className="note">Uncheck to keep a pause. Click a time for the original or Hear for the edited audio. Changing the threshold resets your choices.</p>
      <div className="pauses">{spans.map(s => {
        const cut = cuts[index]?.start < s.end ? cuts[index++] : undefined;
        const join = cut ? cut.start - removed : -1;
        if (cut) removed += cut.end - cut.start;
        return <div key={s.start}><input type="checkbox" aria-label={'Include pause at ' + timecode(s.start,fps)} checked={!keep.has(s.start)} onChange={() => {
          const next = new Set(keep);
          if (next.has(s.start)) next.delete(s.start); else next.add(s.start);
          protect(next);
        }} />
        <button className="link" onClick={() => jump(Math.max(0, s.start - fps / 2))}>{timecode(s.start,fps)}</button>
        {cut && <button className="link" disabled={ed.playing} onClick={() => hear(join)}>{listening === join ? 'Stop' : 'Hear'}</button>}
        <span>{cut ? '−' + ((cut.end-cut.start)/fps).toFixed(2) + ' s' : 'Keep'}</span></div>;
      })}</div>
      <p className="note">Cuts ripple across all tracks, including overlays and music. Undo restores them together.</p>
      <button className="btn primary wide" disabled={!saved} onClick={apply}>Apply {cuts.length} {cuts.length === 1 ? 'cut' : 'cuts'} to all tracks</button>
    </>}
  </>;
}

export function Review() {
  const e = useEd(), p = e.project, frames = e.length;
  const [scan, setScan] = useState<{ project: Project; rms: Float32Array }>();
  const [busy, scanning] = useState(false), [speed, setSpeed] = useState(17);
  const issues = useMemo(() => review(p, speed), [p, speed]);
  const fixes = issues.flatMap(item => item.fix ? [item.fix] : []);
  async function analyse() {
    scanning(true);
    try {
      const rms = await ed.work.call('loudness', 0, frames / p.fps);
      setScan({ project: p, rms });
    } catch (err) { ed.toast((err as Error).message, true); }
    finally { scanning(false); }
  }
  if (!frames) return <p className="note">Add footage to review the edit.</p>;
  return <div className="review">
    <h2>Fit to time</h2>
    <p className="note">Find pauses of 0.5 s or longer in the mix. Keep at least 0.15 s on each side and skip text and transitions.</p>
    {p.media.some(m => e.missing.has(m.id) && p.tracks.some(t => t.clips.some(c => c.mediaId === m.id))) ?
      <p className="error">Relink missing footage before checking pauses.</p> : scan?.project === p ? <Runtime p={p} frames={frames} rms={scan.rms} /> :
      <button className="btn wide" disabled={busy} onClick={analyse}>{busy ? 'Listening…' : scan ? 'Rescan after changes' : 'Find pauses'}</button>}
    <hr />
    <h2>Timeline checks · {issues.length}</h2>
    <p className="note">Check main track gaps, cuts up to three frames, repeated caption lines and reading speed.</p>
    <div className="line"><span>Characters per second</span><Picker label="Characters per second" value={String(speed)} options={[12, 15, 17, 20, 25].map(n => ({ id: String(n), name: String(n) }))} onChange={v => setSpeed(+v)} /></div>
    {!p.tracks.some(t => t.id === 'captions' && t.clips.length) && <button className="link" onClick={() => e.set({ lib: 'captions' })}>Add captions for dialogue checks</button>}
    {!!fixes.length && <><p className="note">Extend into free space without moving the next line. Only captions with enough room qualify.</p>
      <button className="btn wide" onClick={() => e.do(fixes, 'Extend rushed captions')}>Extend {fixes.length} rushed {fixes.length === 1 ? 'caption' : 'captions'}</button></>}
    {issues.map((item,i) => <article key={i}>
      <button onClick={() => jump(item.frame)}><span>{timecode(item.frame,p.fps)}</span>{item.label}</button>
      <p>{item.detail}</p>
      {item.earlier !== undefined && <button className="link" onClick={() => jump(item.earlier!)}>Compare at {timecode(item.earlier,p.fps)}</button>}
    </article>)}
  </div>;
}
