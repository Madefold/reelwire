import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Op } from '../core/ops.ts';
import { findShader } from '../core/registry.ts';
import { clipEnd, findClip, newId, projectFrames, type Clip, type Media, type Track } from '../core/types.ts';
import { MIME, addItem, applyShader, dragging, editText, itemOps, type Item } from './actions.ts';
import { agent } from './agent.ts';
import { IconButton, Modal } from './controls.tsx';
import { ed, timecode, useEd } from './editor.ts';
import { Icon } from './icons.tsx';

const HEAD = 124, RULER = 26, NEAR = 8;
const heightOf = (t: Track, main: boolean) => (main ? 62 : t.kind === 'audio' ? 48 : t.id === 'captions' ? 30 : 38);
const icons: Record<Clip['type'], string> = { video: 'media', audio: 'wave', image: 'pic', text: 'text', generator: 'pic', adjustment: 'effects' };

interface Ghost { track: string | null; kind: Track['kind']; at: number; len: number; edge: number | null; line: number | null }

function AddVideo({ frame, close, reveal }: { frame: number; close: () => void; reveal: (frame: number) => void }) {
  const e = useEd(), p = e.project, input = useRef<HTMLInputElement>(null);
  const [mode, choose] = useState<'insert' | 'end' | 'layer'>(frame ? 'insert' : 'end');
  const videos = p.media.filter(m => m.kind === 'video' && !e.missing.has(m.id));
  const choices = [
    ['insert', 'Insert at orange line', 'Split the main clip here and move the rest of this track right. Other tracks stay in place.'],
    ['end', 'Add to end', 'Continue after the last video on the main track.'],
    ['layer', 'Overlay at orange line', 'Play both videos together on separate tracks. Both audio tracks will play.'],
  ] as const;
  function place(media: Media) {
    if (ed.project.id !== p.id) return;
    const id = newId('c'), ops: Op[] = [];
    let track = ed.mainId;
    if (mode === 'layer') {
      track = newId('vis');
      ops.push({ op: 'addTrack', kind: 'visual', id: track });
    }
    ops.push({ op: 'addClip', media: media.id, id, track, at: mode === 'end' ? undefined : frame / p.fps,
      insert: mode === 'insert' ? 'exact' : false });
    if (!ed.do(ops, 'Add video · ' + media.name)) return;
    ed.select([id], mode === 'layer');
    reveal(findClip(ed.project, id)!.clip.start);
    close();
  }
  async function importVideo(file: File) {
    const [m] = await ed.addFiles([{ name: file.name, file }], { place: false });
    if (!m || !input.current?.closest('dialog')?.open) return;
    if (m.kind !== 'video') { ed.toast('Choose a video file.', true); return; }
    place(m);
  }
  return <Modal title="Add video" onClose={close}>
    <p className="note">Orange line · {timecode(frame, p.fps)}</p>
    <fieldset className="video-placement" disabled={!!e.importing}>
      <legend className="sr">Where to add the video</legend>
      {choices.map(([value, title, detail]) => <label key={value}>
        <input type="radio" name="placement" checked={mode === value} onChange={() => choose(value)} />
        <span><b>{title}</b><small>{detail}</small></span>
      </label>)}
    </fieldset>
    <input hidden ref={input} type="file" accept="video/*,.mkv,.mov,.webm" onChange={ev => {
      const file = ev.target.files?.[0]; ev.target.value = ''; if (file) void importVideo(file);
    }} />
    <button type="button" className="btn primary wide" disabled={!!e.importing} onClick={() => input.current?.click()}>
      <Icon name="plus" />{e.importing ? 'Reading video…' : 'Choose video from device'}
    </button>
    {!!videos.length && <><h3>Or use a video from Media</h3><div className="video-library">{videos.map(m =>
      <button type="button" key={m.id} disabled={!!e.importing} onClick={() => place(m)} title={m.name}>
        <Icon name="media" /><span>{m.name}</span><small>{timecode(Math.round(m.duration * p.fps), p.fps)}</small>
      </button>)}</div></>}
  </Modal>;
}

export function Timeline() {
  const e = useEd(), p = e.project, fps = p.fps, total = projectFrames(p), scroller = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null);
  const [addingAt, setAddingAt] = useState<number | null>(null);
  const [pps, setPps] = useState(60), ppf = pps / fps, live = useRef({ ppf, pps }); live.current = { ppf, pps };
  const [win, setWin] = useState({ x: 0, w: 1200 }), [ghost, setGhost] = useState<Ghost | null>(null), [moving, setMoving] = useState<string[]>([]), [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null), [line, setLine] = useState<number | null>(null);
  const visual = p.tracks.filter(t => t.kind === 'visual'), rows = [...visual].reverse().concat(p.tracks.filter(t => t.kind === 'audio')), main = visual[0]?.id;

  // Only what is near the visible part is drawn. The window moves in steps, so most scrolling draws nothing new.
  const measure = useCallback(() => { const s = scroller.current; if (!s) return; const x = Math.floor(s.scrollLeft / 300) * 300 - 300, w = Math.ceil(s.clientWidth / 300) * 300 + 900; setWin(o => (o.x === x && o.w === w ? o : { x, w })); }, []);
  useEffect(() => { measure(); const o = new ResizeObserver(measure); o.observe(scroller.current!); return () => o.disconnect(); }, [measure]);

  const pending = useRef<{ x: number; frame: number } | null>(null);
  const zoom = useCallback((to: number, atX?: number) => {
    const s = scroller.current!, x = atX ?? Math.max(0, Math.min(s.clientWidth - HEAD, ed.frame * live.current.ppf - s.scrollLeft)), frame = (s.scrollLeft + x) / live.current.ppf;
    const next = Math.max(0.5, Math.min(900, to)); pending.current = { x, frame }; setPps(next);
  }, []);
  useLayoutEffect(() => { const q = pending.current; if (q) { scroller.current!.scrollLeft = Math.max(0, q.frame * ppf - q.x); pending.current = null; } measure(); }, [pps]);
  const fit = useCallback(() => { const s = scroller.current!; const f = projectFrames(ed.project); if (!f) return; s.scrollLeft = 0; pending.current = { x: 0, frame: 0 }; setPps(Math.max(0.5, Math.min(240, (s.clientWidth - HEAD - 60) / (f / ed.project.fps)))); }, []);
  const had = useRef(''); useEffect(() => { if (total && had.current !== p.id) { had.current = p.id; fit(); } if (!total) had.current = ''; }, [total, p.id]);
  useEffect(() => {
    const s = scroller.current!, wheel = (ev: WheelEvent) => { if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); zoom(live.current.pps * Math.exp(-ev.deltaY * (ev.deltaMode ? 0.05 : 0.0022)), ev.clientX - s.getBoundingClientRect().left - HEAD); } else if (ev.shiftKey && !ev.deltaX) { ev.preventDefault(); s.scrollLeft += ev.deltaY; } };
    s.addEventListener('wheel', wheel, { passive: false }); const on = (ev: Event) => { const d = (ev as CustomEvent<string>).detail; if (d === 'fit') fit(); else zoom(live.current.pps * (d === 'in' ? 1.4 : 1 / 1.4)); }; addEventListener('reelwire:zoom', on); return () => { s.removeEventListener('wheel', wheel); removeEventListener('reelwire:zoom', on); };
  }, []);

  useEffect(() => ed.onFrame(f => {
    const s = scroller.current, h = head.current; if (!s || !h) return; const x = f * live.current.ppf; h.style.transform = `translateX(${x}px)`;
    if (ed.playing) { const v = x - s.scrollLeft, w = s.clientWidth - HEAD; if (v > w - 30 || v < 0) s.scrollLeft = Math.max(0, x - 40); }
  }), [ppf]);

  // --- geometry ---
  const frameAt = (cx: number) => { const r = scroller.current!.getBoundingClientRect(); return Math.max(0, (cx - r.left - HEAD + scroller.current!.scrollLeft) / live.current.ppf); };
  const rowAt = (cy: number): Track | 'above' | null => { const els = [...scroller.current!.querySelectorAll<HTMLElement>('[data-track]')]; for (const el of els) { const r = el.getBoundingClientRect(); if (cy >= r.top && cy < r.bottom) return ed.project.tracks.find(t => t.id === el.dataset.track) ?? null; } return els[0] && cy < els[0].getBoundingClientRect().top ? 'above' : null; };
  /** Pulls a clip's start or end onto the nearest edge, the playhead or zero. */
  const snap = (start: number, len: number, skip: string[], free: boolean): [number, number | null] => {
    if (!ed.snap || free) return [Math.round(start), null]; const marks = [0, ed.frame]; for (const t of ed.project.tracks) for (const c of t.clips) if (!skip.includes(c.id)) marks.push(c.start, clipEnd(c));
    let best = NEAR / live.current.ppf, at = Math.round(start), l: number | null = null; for (const m of marks) for (const o of len ? [0, len] : [0]) { const d = Math.abs(start + o - m); if (d < best) { best = d; at = m - o; l = m; } } return [Math.max(0, at), l];
  };
  /** Where a drop would land when the place is taken: the closest edge of the clip in the way. */
  const landing = (t: Track, at: number, len: number, skip: string[]): number | null => { const others = t.clips.filter(c => !skip.includes(c.id)), hit = others.find(c => c.start < at + len && clipEnd(c) > at); return hit ? (at > hit.start + hit.duration / 2 ? clipEnd(hit) : hit.start) : null; };
  const autoScroll = (cx: number) => { const s = scroller.current!, r = s.getBoundingClientRect(); if (cx > r.right - 40) s.scrollLeft += 12; else if (cx < r.left + HEAD + 30) s.scrollLeft -= 12; };

  // --- pointer work ---
  const track = (move: (ev: PointerEvent) => void, end: (ok: boolean) => void) => {
    const up = () => { off(); end(true); }, cancel = () => { off(); end(false); }, key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') cancel(); }, off = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', key); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', key);
  };
  const scrub = (ev: React.PointerEvent) => { if (ev.button) return; ev.preventDefault(); const go = (x: number) => ed.seek(ed.snap && !ev.altKey ? snap(frameAt(x), 0, [], false)[0] : frameAt(x)); ed.seek(frameAt(ev.clientX)); track(m => { autoScroll(m.clientX); go(m.clientX); }, () => {}); };

  const grab = useCallback((ev: React.PointerEvent, id: string, part: 'body' | 'start' | 'end') => {
    if (ev.button) return; ev.stopPropagation(); ev.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); const add = ev.shiftKey || ev.ctrlKey || ev.metaKey, was = ed.selection.includes(id);
    if (add) { ed.select(was ? ed.selection.filter(x => x !== id) : [...ed.selection, id]); if (part === 'body') return; } else if (!was) ed.select([id], true); else if (ed.side !== 'adjust') ed.set({ side: 'adjust' });
    const f0 = frameAt(ev.clientX), x0 = ev.clientX, found = findClip(ed.project, id)!, c0 = found.clip; let active = false;
    if (part !== 'body') {
      const ripple = ed.magnet && found.track.id === ed.mainId;
      track(m => {
        if (!active && Math.abs(m.clientX - x0) < 2) return; active = true; autoScroll(m.clientX); const edge = part === 'start' ? c0.start : clipEnd(c0), [f, l] = snap(edge + frameAt(m.clientX) - f0, 0, [id], m.altKey); setLine(l);
        const to = part === 'start' ? Math.min(f, clipEnd(c0) - 1) : Math.max(f, c0.start + 1); ed.draft([{ op: 'trimClip', clip: id, [part]: to / ed.project.fps, ripple }], 'Trim clip', part === 'end' ? Math.max(0, to - 1) : ripple ? c0.start : to);
      }, ok => { setLine(null); if (!active) return; if (ok) { ed.commit(); void ed.view.call('seek', ed.frame); } else ed.discard(); });
      return;
    }
    const ids = ed.selection.includes(id) ? [...ed.selection] : [id]; let g: Ghost | null = null;
    track(m => {
      if (!active && Math.hypot(m.clientX - x0, m.clientY - ev.clientY) < 4) return; if (!active) { active = true; setMoving(ids); } autoScroll(m.clientX);
      const [at, l] = snap(c0.start + frameAt(m.clientX) - f0, c0.duration, ids, m.altKey); let t = ids.length > 1 ? found.track : rowAt(m.clientY); const kind = found.track.kind;
      if (t === 'above') { g = kind === 'visual' ? { track: null, kind, at, len: c0.duration, edge: null, line: l } : null; } else { if (!t || t.kind !== kind) t = found.track; g = { track: t.id, kind, at, len: c0.duration, edge: ids.length > 1 ? null : landing(t, at, c0.duration, ids), line: l }; }
      setGhost(g); setLine(l);
    }, ok => {
      setGhost(null); setMoving([]); setLine(null); if (!active) { if (was && !add) ed.select([id], true); return; } if (!ok || !g) return;
      const s = (f: number) => f / ed.project.fps;
      if (ids.length > 1) { const d = Math.max(g.at - c0.start, -Math.min(...ids.map(x => findClip(ed.project, x)!.clip.start))), list = ids.map(x => findClip(ed.project, x)!.clip).sort((a, b) => (d > 0 ? b.start - a.start : a.start - b.start)); if (d) ed.do(list.map(c => ({ op: 'moveClip', clip: c.id, at: s(c.start + d) })), `Move ${ids.length} clips`); return; }
      const ops: Op[] = []; let to = g.track; if (!to) { to = newId('vis'); ops.push({ op: 'addTrack', kind: g.kind, id: to }); } if (to === found.track.id && g.at === c0.start) return;
      ops.push({ op: 'moveClip', clip: id, at: s(g.at), track: to, insert: true }); if (ed.magnet && (to === ed.mainId || found.track.id === ed.mainId)) ops.push({ op: 'closeGaps', track: ed.mainId! });
      if (found.track.clips.length === 1 && found.track.id !== to && found.track.id !== ed.mainId && found.track.kind === 'visual') ops.push({ op: 'deleteTrack', track: found.track.id }); ed.do(ops, 'Move clip');
    });
  }, []);

  const lane = (ev: React.PointerEvent) => {
    if (ev.button) return; const s = scroller.current!, r = s.getBoundingClientRect(), x0 = ev.clientX, y0 = ev.clientY; let b: typeof box = null; ev.preventDefault(); (document.activeElement as HTMLElement | null)?.blur();
    track(m => {
      if (!b && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return; const sx = s.scrollLeft - r.left, sy = s.scrollTop - r.top; b = { x: Math.min(x0, m.clientX) + sx, y: Math.min(y0, m.clientY) + sy, w: Math.abs(m.clientX - x0), h: Math.abs(m.clientY - y0) }; setBox(b);
      const a = frameAt(Math.min(x0, m.clientX)), z = frameAt(Math.max(x0, m.clientX)), top = Math.min(y0, m.clientY), low = Math.max(y0, m.clientY), ids: string[] = []; for (const el of s.querySelectorAll<HTMLElement>('[data-track]')) { const q = el.getBoundingClientRect(); if (q.top > low || q.bottom < top) continue; for (const c of ed.project.tracks.find(t => t.id === el.dataset.track)?.clips ?? []) if (c.start < z && clipEnd(c) > a) ids.push(c.id); } ed.select(ids);
    }, () => { setBox(null); if (!b) { ed.select([]); ed.seek(frameAt(x0)); } });
  };

  // --- drops from the library and from the desktop ---
  const over = (ev: React.DragEvent) => {
    const item = dragging.item, files = ev.dataTransfer.types.includes('Files'); if (!item && !files) return; ev.preventDefault(); ev.stopPropagation(); ev.dataTransfer.dropEffect = 'copy'; if (item?.kind === 'effect' || item?.kind === 'transition') return;
    const m = item?.kind === 'media' ? p.media.find(x => x.id === item.id) : undefined, kind: Track['kind'] = m?.kind === 'audio' ? 'audio' : 'visual', len = Math.round((m?.duration || (item ? 4 : 5)) * fps), [at, l] = snap(frameAt(ev.clientX), len, [], ev.altKey), t = rowAt(ev.clientY);
    setLine(l); setGhost(t && t !== 'above' && t.kind === kind ? { track: t.id, kind, at, len, edge: landing(t, at, len, []), line: l } : { track: null, kind, at, len, edge: null, line: l });
  };
  const drop = (ev: React.DragEvent) => {
    const item = dragging.item, g = ghost; setGhost(null); setLine(null); if (!item && !ev.dataTransfer.files.length) return; ev.preventDefault(); ev.stopPropagation(); window.dispatchEvent(new Event('reelwire:dropped'));
    const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-clip]'), under = el ? findClip(p, el.dataset.clip!)?.clip : null;
    if (item?.kind === 'effect' || item?.kind === 'transition') { if (under) applyShader(item.kind, item.id, under); else ed.toast(`Drop ${item.kind === 'effect' ? 'an effect' : 'a transition'} on a clip.`); return; }
    if (!g) return; if (!item) { void ed.addFiles([...ev.dataTransfer.files].map(f => ({ name: f.name, file: f })), { place: true, ...(total ? { at: g.at / fps, track: g.track ?? undefined } : {}) }); return; }
    const wasEmpty = !total; if (g.track) { addMagnetic(item, g.at / fps, g.track); } else addItem(item, wasEmpty ? undefined : g.at / fps);
  };

  const inner = Math.max(total * ppf + 400, (scroller.current?.clientWidth ?? 800) - HEAD), y = (id: string) => { let top = RULER; for (const t of rows) { if (t.id === id) return top; top += heightOf(t, t.id === main) + 1; } return top; };
  return (
    <section className={`timeline ${agent.working ? 'agent-at-work' : ''}`} aria-label="Timeline">
      {addingAt !== null && <AddVideo frame={addingAt} close={() => setAddingAt(null)} reveal={frame => {
        ed.seek(frame);
        requestAnimationFrame(() => {
          const s = scroller.current;
          if (!s) return;
          const x = frame * live.current.ppf;
          if (x < s.scrollLeft || x > s.scrollLeft + s.clientWidth - HEAD - 80) s.scrollLeft = Math.max(0, x - 80);
        });
      }} />}
      <div className="tl-bar">
        {!!total && <button type="button" className="tool add-video" onClick={() => {
          if (e.playing) e.pause();
          setAddingAt(e.frame);
        }}><Icon name="plus" />Add video</button>}
        <button type="button" className="tool" title="Cut in two at the orange line  (S)" disabled={!total} onClick={() => e.split()}><Icon name="split" />Split</button>
        <IconButton icon="trash" label="Delete" keys="Del" disabled={!e.selection.length} onClick={() => e.remove()} />
        <IconButton icon="copy" label="Duplicate" keys="Ctrl+D" disabled={!e.selection.length} onClick={() => e.duplicate(e.selection)} />
        <span className="sep" />
        <button type="button" className={`tool ${e.magnet ? 'on' : ''}`} aria-pressed={e.magnet} title="When on, the main track has no empty spaces  (M)" onClick={() => e.set({ magnet: !e.magnet })}><Icon name="magnet" />Close gaps</button>
        <button type="button" className={`tool ${e.snap ? 'on' : ''}`} aria-pressed={e.snap} title="When on, clips line up with each other as you drag  (N)" onClick={() => e.set({ snap: !e.snap })}><Icon name="snap" />Snap</button>
        <span className="grow" />
        {agent.working > 0 && <span className="at-work">{agent.agents[0]?.name ?? 'Agent'} is editing</span>}
        <span className="grow" />
        <IconButton icon="minus" label="Zoom out" keys="-" onClick={() => zoom(pps / 1.4)} />
        <input className="zoom" type="range" aria-label="Zoom" min={-1} max={9.8} step={0.05} value={Math.log2(pps)} onChange={ev => zoom(2 ** Number(ev.target.value))} />
        <IconButton icon="plus" label="Zoom in" keys="+" onClick={() => zoom(pps * 1.4)} />
        <IconButton icon="fit" label="Fit the whole video" keys="Shift+Z" onClick={fit} />
      </div>
      <div className="tl-scroll" ref={scroller} onScroll={measure} onDragOver={over} onDragLeave={ev => { if (!ev.currentTarget.contains(ev.relatedTarget as Node)) { setGhost(null); setLine(null); } }} onDrop={drop} data-testid="timeline">
        <div className="tl-inner" style={{ width: HEAD + inner }}>
          <div className="ruler" style={{ height: RULER }}><div className="corner" style={{ width: HEAD }} /><div className="ticks" onPointerDown={scrub} data-testid="ruler"><Ticks pps={pps} fps={fps} x={win.x} w={win.w} /></div></div>
          {rows.map(t => (
            <div className={`row ${t.kind} ${t.id === main ? 'main' : ''} ${t.hidden || t.muted ? 'off' : ''}`} key={t.id} data-track={t.id} style={{ height: heightOf(t, t.id === main) }}>
              <Head t={t} main={t.id === main} />
              <div className="lane" onPointerDown={lane}>
                {t.clips.map((c, i) => { const x = c.start * ppf, w = c.duration * ppf; if (x + w < win.x || x > win.x + win.w) return null; const m = p.media.find(q => q.id === c.mediaId), joined = i > 0 && c.start - clipEnd(t.clips[i - 1]) <= 1;
                  return <ClipView key={c.id} c={c} m={m} x={x} w={w} h={heightOf(t, t.id === main) - 6} from={Math.max(0, win.x - x)} to={Math.min(w, win.x + win.w - x)} pps={pps} fps={fps} selected={e.selection.includes(c.id)} fading={moving.includes(c.id)} strip={c.mediaId ? e.strips.get(c.mediaId) : undefined} levels={c.mediaId ? e.levels.get(c.mediaId) : undefined} glow={e.touched.get(c.id) ?? 0} joined={joined && t.kind === 'visual' && t.id !== 'captions'} lost={!!c.mediaId && e.missing.has(c.mediaId)} grab={grab} />; })}
                {t.id === main && !total && <p className="hint">Videos you add line up here</p>}
              </div>
            </div>
          ))}
          <div className="rest" style={{ marginLeft: HEAD }} onPointerDown={lane} />
          {ghost && <div className={`ghost ${ghost.kind}`} style={{ left: HEAD + (ghost.edge ?? ghost.at) * ppf, width: ghost.edge !== null ? 3 : Math.max(2, ghost.len * ppf), top: ghost.track ? y(ghost.track) + 3 : ghost.kind === 'visual' ? RULER - 3 : y(''), height: ghost.track ? heightOf(p.tracks.find(t => t.id === ghost.track)!, ghost.track === main) - 6 : 4 }} data-edge={ghost.edge !== null || undefined} />}
          {line !== null && <i className="snapline" style={{ left: HEAD + line * ppf }} />}
          <div className="playhead" ref={head} style={{ left: HEAD }}><b onPointerDown={scrub} /></div>
          {box && <div className="marquee" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
        </div>
      </div>
    </section>
  );
}

function addMagnetic(item: Item, at: number, track: string) {
  const r = itemOps(item, at, track); if (!r) return; const main = track === ed.mainId && ed.magnet;
  if (ed.do([...r.ops, ...(main ? [{ op: 'closeGaps', track } as Op] : [])], r.label)) ed.select([r.id], item.kind !== 'media');
}

const Head = memo(function Head({ t, main }: { t: Track; main: boolean }) {
  return <div className="head" style={{ width: HEAD }} onPointerDown={e => e.stopPropagation()}><span className="track-name" title={t.name}>{t.name}</span>
    {t.kind === 'visual' ? <IconButton icon={t.hidden ? 'eyeoff' : 'eye'} label={t.hidden ? `Show ${t.name}` : `Hide ${t.name}`} on={t.hidden} onClick={() => ed.do([{ op: 'updateTrack', track: t.id, hidden: !t.hidden }], t.hidden ? 'Show track' : 'Hide track')} /> : null}
    {t.kind === 'audio' || main ? <IconButton icon={t.muted ? 'mute' : 'sound'} label={t.muted ? `Unmute ${t.name}` : `Mute ${t.name}`} on={t.muted} onClick={() => ed.do([{ op: 'updateTrack', track: t.id, muted: !t.muted }], t.muted ? 'Unmute track' : 'Mute track')} /> : null}</div>;
});

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
const Ticks = memo(function Ticks({ pps, x, w }: { pps: number; fps: number; x: number; w: number }) {
  const step = STEPS.find(s => s * pps >= 74) ?? 3600, out = [], from = Math.max(0, Math.floor(x / pps / step)), to = Math.ceil((x + w) / pps / step);
  for (let i = from; i <= to; i++) { const s = i * step, m = Math.floor(s / 60), r = s - m * 60; out.push(<span key={i} style={{ left: s * pps }}>{m}:{step < 1 ? r.toFixed(1).padStart(4, '0') : String(Math.round(r)).padStart(2, '0')}</span>); } return <>{out}</>;
});

interface ClipProps { c: Clip; m?: Media; x: number; w: number; h: number; from: number; to: number; pps: number; fps: number; selected: boolean; fading: boolean; strip?: ImageBitmap[]; levels?: Float32Array; glow: number; joined: boolean; lost: boolean; grab: (e: React.PointerEvent, id: string, part: 'body' | 'start' | 'end') => void }
const ClipView = memo(function ClipView({ c, m, x, w, h, from, to, pps, fps, selected, fading, strip, levels, glow, joined, lost, grab }: ClipProps) {
  const canvas = useRef<HTMLCanvasElement>(null), draws = c.type === 'video' || c.type === 'audio' || c.type === 'image', span = Math.max(0, to - from);
  useEffect(() => {
    const cv = canvas.current; if (!cv || !span) return; const d = devicePixelRatio || 1, g = cv.getContext('2d')!; cv.width = Math.max(1, Math.round(span * d)); cv.height = Math.round(h * d); g.scale(d, d); const both = c.type === 'video' && m?.hasAudio && h > 44, top = both ? h - 18 : h;
    if (strip?.length && c.type !== 'audio') { const s = strip[0], tw = (s.width / s.height) * top; for (let i = Math.floor(from / tw); i * tw < to; i++) { const t = c.in + (((i + 0.5) * tw) / pps) * c.speed, b = strip[Math.max(0, Math.min(strip.length - 1, Math.floor((t / (m?.duration || 1)) * strip.length)))] ?? s; try { g.drawImage(b, i * tw - from, 0, tw + 0.5, top); } catch { /* being replaced */ } } }
    if (levels?.length && (c.type === 'audio' || both)) {
      const y0 = c.type === 'audio' ? 15 : top, H = h - y0, vol = Math.min(1.5, c.volume); g.fillStyle = getComputedStyle(cv).color;
      for (let px = 0; px < span; px += 2) { const a = Math.floor((c.in + ((from + px) / pps) * c.speed) * 100), b = Math.max(a + 1, Math.ceil((c.in + ((from + px + 2) / pps) * c.speed) * 100)); let v = 0; const jump = Math.max(1, Math.floor((b - a) / 40)); for (let i = a; i < b; i += jump) v = Math.max(v, levels[i * 2] ?? 0); const t = (from + px) / pps, D = c.duration / fps, fade = Math.min(1, c.fadeIn ? t / c.fadeIn : 1, c.fadeOut ? (D - t) / c.fadeOut : 1), k = Math.max(0.6, Math.min(H, Math.sqrt(v) * vol * fade * H)); g.fillRect(px, h - k, 1.4, k); }
    }
  }, [c, m, from, to, pps, h, strip, levels]);
  const fresh = Date.now() - glow < 2500, name = c.type === 'text' ? c.text!.content.replace(/\n/g, ' ') : c.name;
  return (
    <div className={`clip ${c.type} ${selected ? 'selected' : ''} ${fading ? 'fading' : ''} ${lost ? 'lost' : ''}`} data-clip={c.id} style={{ left: x, width: Math.max(2, w - 1), height: h }} onPointerDown={e => grab(e, c.id, 'body')} onDoubleClick={() => (c.type === 'text' ? editText() : ed.set({ side: 'adjust' }))} role="button" aria-label={`${c.type} clip ${name}, ${timecode(c.start, fps)}`} aria-pressed={selected}>
      {draws && <canvas ref={canvas} style={{ left: from, width: span, height: h }} />}
      {w > 26 && <span className="clip-name" style={{ left: Math.max(0, Math.min(from + 300, w - 60)) > 300 && from > 0 ? from + 300 : 0 }}>{w > 44 && <Icon name={icons[c.type]} size={11} />}{lost ? `Missing: ${name}` : name}{c.speed !== 1 && <i>{c.speed.toFixed(2).replace(/\.?0+$/, '')}x</i>}{c.effects.length > 0 && c.type !== 'adjustment' && <i>fx</i>}</span>}
      {Object.values(c.keyframes).flatMap(k => k.map(q => q.t)).filter((t, i, a) => a.indexOf(t) === i && t * pps <= w).map(t => <u key={t} style={{ left: t * pps }} />)}
      {fresh && <span className="glow" key={glow} />}
      {w > 14 && <><b className="grip l" onPointerDown={e => grab(e, c.id, 'start')} /><b className="grip r" onPointerDown={e => grab(e, c.id, 'end')} /></>}
      {joined && <button type="button" className={`cut ${c.transition ? 'has' : ''}`} style={c.transition ? { maxWidth: Math.max(18, w - 16) } : undefined} title={c.transition ? `Transition: ${c.transition.type}` : 'Add a transition'} aria-label={c.transition ? `Transition ${c.transition.type}` : 'Add a transition here'} onPointerDown={e => e.stopPropagation()} onClick={() => { ed.select([c.id], !!c.transition); ed.set({ lib: 'transitions' }); }}>{c.transition && <><Icon name="transitions" size={11} />{w > 70 && (findShader(ed.project, 'transition', c.transition.type)?.name ?? c.transition.type)}</>}</button>}
    </div>
  );
});
export { MIME };
