import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usualLength } from '../../core/moving.ts';
import type { Op } from '../../core/ops.ts';
import { talk } from '../../core/sound.ts';
import { clipEnd, findClip, newId, projectFrames, type Track } from '../../core/types.ts';
import { addItem, applyShader, dragging, itemOps, type Item } from '../actions.ts';
import { agent } from '../agent/link.ts';
import { IconButton } from '../controls.tsx';
import { ed, useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { byKeyboard } from '../keys.ts';
import { MenuButton, PopMenu } from '../pop.tsx';
import { script } from '../script/state.ts';
import { usePhone } from '../shell/small.ts';
import { AddVideo } from './AddVideo.tsx';
import { ClipView, Cut, Head, type Part } from './ClipView.tsx';
import { hasSound } from './clips.ts';
import { clipMenu, laneMenu } from './menus.ts';

const RULER = 26, NEAR = 8, HOLD = 350;
const heightOf = (t: Track, main: boolean) => (main ? 62 : t.kind === 'audio' ? 48 : t.id === 'captions' ? 30 : 38);

interface Ghost { track: string | null; kind: Track['kind']; at: number; len: number; edge: number | null; line: number | null }

export function Timeline() {
  const e = useEd(), p = e.project, fps = p.fps, total = projectFrames(p), scroller = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null);
  const [addingAt, setAddingAt] = useState<number | null>(null);
  const phone = usePhone(), HEAD = phone ? 48 : 124, [pps, setPps] = useState(60), ppf = pps / fps, live = useRef({ ppf, pps, head: HEAD }); live.current = { ppf, pps, head: HEAD };
  const [win, setWin] = useState({ x: 0, w: 1200 }), [ghost, setGhost] = useState<Ghost | null>(null), [pack, setPack] = useState<Ghost[]>([]), [menu, setMenu] = useState<{ x: number; y: number; track?: string } | null>(null), [moving, setMoving] = useState<string[]>([]), [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null), [line, setLine] = useState<number | null>(null);
  const visual = p.tracks.filter(t => t.kind === 'visual'), rows = [...visual].reverse().concat(p.tracks.filter(t => t.kind === 'audio')), main = visual[0]?.id;

  // Only what is near the visible part is drawn. The window moves in steps, so most scrolling draws nothing new.
  const measure = useCallback(() => { const s = scroller.current; if (!s) return; const x = Math.floor(s.scrollLeft / 300) * 300 - 300, w = Math.ceil(s.clientWidth / 300) * 300 + 900; setWin(o => (o.x === x && o.w === w ? o : { x, w })); }, []);
  useEffect(() => { measure(); const o = new ResizeObserver(measure); o.observe(scroller.current!); return () => o.disconnect(); }, [measure]);

  const pending = useRef<{ x: number; frame: number } | null>(null);
  const zoom = useCallback((to: number, atX?: number) => {
    const s = scroller.current!, x = atX ?? Math.max(0, Math.min(s.clientWidth - live.current.head, ed.frame * live.current.ppf - s.scrollLeft)), frame = (s.scrollLeft + x) / live.current.ppf;
    const next = Math.max(0.5, Math.min(900, to)); pending.current = { x, frame }; setPps(next);
  }, []);
  useLayoutEffect(() => { const q = pending.current; if (q) { scroller.current!.scrollLeft = Math.max(0, q.frame * ppf - q.x); pending.current = null; } measure(); }, [pps]);
  const fit = useCallback(() => { const s = scroller.current!; const f = projectFrames(ed.project); if (!f) return; s.scrollLeft = 0; pending.current = { x: 0, frame: 0 }; setPps(Math.max(0.5, Math.min(240, (s.clientWidth - live.current.head - 60) / (f / ed.project.fps)))); }, []);
  const had = useRef(''); useEffect(() => { if (total && had.current !== p.id) { had.current = p.id; fit(); } if (!total) had.current = ''; }, [total, p.id]);
  useEffect(() => {
    const s = scroller.current!, wheel = (ev: WheelEvent) => { if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); zoom(live.current.pps * Math.exp(-ev.deltaY * (ev.deltaMode ? 0.05 : 0.0022)), ev.clientX - s.getBoundingClientRect().left - live.current.head); } else if (ev.shiftKey && !ev.deltaX) { ev.preventDefault(); s.scrollLeft += ev.deltaY; } };
    s.addEventListener('wheel', wheel, { passive: false }); const on = (ev: Event) => { const d = (ev as CustomEvent<string>).detail; if (d === 'fit') fit(); else zoom(live.current.pps * (d === 'in' ? 1.4 : 1 / 1.4)); }; addEventListener('reelwire:zoom', on); return () => { s.removeEventListener('wheel', wheel); removeEventListener('reelwire:zoom', on); };
  }, []);

  // A finger that moves scrolls. One that rests on a clip picks it up, and two of them zoom.
  const held = useRef(false), waiting = useRef<(() => void) | null>(null);
  useEffect(() => {
    const s = scroller.current!; let pinch: { gap: number; pps: number } | null = null;
    const touch = (ev: TouchEvent) => {
      const [a, b] = ev.touches; if (ev.cancelable && (held.current || b)) ev.preventDefault(); if (held.current || !b) { pinch = null; return; }
      waiting.current?.(); const gap = Math.max(20, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)); pinch ??= { gap, pps: live.current.pps };
      zoom((pinch.pps * gap) / pinch.gap, (a.clientX + b.clientX) / 2 - s.getBoundingClientRect().left - live.current.head);
    };
    for (const k of ['touchstart', 'touchmove', 'touchend'] as const) s.addEventListener(k, touch, { passive: false }); return () => { for (const k of ['touchstart', 'touchmove', 'touchend'] as const) s.removeEventListener(k, touch); };
  }, []);

  const seen = useRef(-1); useEffect(() => ed.onFrame(f => {
    const s = scroller.current, h = head.current; if (!s || !h) return; const x = f * live.current.ppf, v = x - s.scrollLeft, w = s.clientWidth - live.current.head, moved = seen.current !== f; seen.current = f; h.style.transform = `translateX(${x}px)`;
    // The orange line stays in sight, also when a click in the script or an arrow key moves it.
    if (ed.playing ? v > w - 30 || v < 0 : moved && (v > w || v < 0)) s.scrollLeft = Math.max(0, x - (ed.playing ? 40 : w / 3));
  }), [ppf]);

  // --- geometry ---
  const frameAt = (cx: number) => { const r = scroller.current!.getBoundingClientRect(); return Math.max(0, (cx - r.left - live.current.head + scroller.current!.scrollLeft) / live.current.ppf); };
  const rowAt = (cy: number): Track | 'above' | null => { const els = [...scroller.current!.querySelectorAll<HTMLElement>('[data-track]')]; for (const el of els) { const r = el.getBoundingClientRect(); if (cy >= r.top && cy < r.bottom) return ed.project.tracks.find(t => t.id === el.dataset.track) ?? null; } return els[0] && cy < els[0].getBoundingClientRect().top ? 'above' : null; };
  /** Pulls a clip's start or end onto the nearest edge, the playhead or zero. */
  const snap = (start: number, len: number, skip: string[], free: boolean): [number, number | null] => {
    if (!ed.snap || free) return [Math.round(start), null]; const marks = [0, ed.frame]; for (const t of ed.project.tracks) for (const c of t.clips) if (!skip.includes(c.id)) marks.push(c.start, clipEnd(c));
    let best = NEAR / live.current.ppf, at = Math.round(start), l: number | null = null; for (const m of marks) for (const o of len ? [0, len] : [0]) { const d = Math.abs(start + o - m); if (d < best) { best = d; at = m - o; l = m; } } return [Math.max(0, at), l];
  };
  /** Where a drop would land when the place is taken: the closest edge of the clip in the way. */
  const landing = (t: Track, at: number, len: number, skip: string[]): number | null => { const others = t.clips.filter(c => !skip.includes(c.id)), hit = others.find(c => c.start < at + len && clipEnd(c) > at); return hit ? (at > hit.start + hit.duration / 2 ? clipEnd(hit) : hit.start) : null; };
  const autoScroll = (cx: number) => { const s = scroller.current!, r = s.getBoundingClientRect(); if (cx > r.right - 40) s.scrollLeft += 12; else if (cx < r.left + live.current.head + 30) s.scrollLeft -= 12; };

  // --- pointer work ---
  const track = (move: (ev: PointerEvent) => void, end: (ok: boolean) => void) => {
    const up = () => { off(); end(true); }, cancel = () => { off(); end(false); }, key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') cancel(); }, off = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', key); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', key);
  };
  const scrub = (ev: React.PointerEvent) => { if (ev.button || !ev.isPrimary) return; ev.preventDefault(); const go = (x: number) => ed.seek(ed.snap && !ev.altKey ? snap(frameAt(x), 0, [], false)[0] : frameAt(x)); ed.seek(frameAt(ev.clientX)); track(m => { autoScroll(m.clientX); go(m.clientX); }, () => {}); };

  const grab = useCallback((ev: React.PointerEvent, id: string, part: Part) => {
    if (ev.button || !ev.isPrimary) return; ev.stopPropagation(); if (ev.pointerType === 'mouse' || part !== 'body') { ev.preventDefault(); return lift(ev, id, part); }
    const off = () => { clearTimeout(rest); removeEventListener('pointermove', move); removeEventListener('pointerup', tap); removeEventListener('pointercancel', off); waiting.current = null; };
    const move = (m: PointerEvent) => { if (Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) > NEAR) off(); }, tap = () => { off(); ed.select([id], true); };
    const rest = setTimeout(() => { off(); held.current = true; navigator.vibrate?.(8); lift(ev, id, part); setMoving(ed.selection.includes(id) ? [...ed.selection] : [id]); }, HOLD);
    waiting.current = off; addEventListener('pointermove', move); addEventListener('pointerup', tap); addEventListener('pointercancel', off);
  }, []);
  const lift = (ev: React.PointerEvent, id: string, part: Part) => {
    (document.activeElement as HTMLElement | null)?.blur(); const add = ev.shiftKey || ev.ctrlKey || ev.metaKey, was = ed.selection.includes(id);
    if (add) { ed.select(was ? ed.selection.filter(x => x !== id) : [...ed.selection, id]); if (part === 'body') return; } else if (!was || ed.side !== 'adjust') ed.select(was ? ed.selection : [id], true);
    const f0 = frameAt(ev.clientX), x0 = ev.clientX, found = findClip(ed.project, id)!, c0 = found.clip; let active = false;
    if (part !== 'body') {
      const ripple = ed.magnet && found.track.id === ed.mainId;
      track(m => {
        if (!active && Math.abs(m.clientX - x0) < 2) return; active = true; autoScroll(m.clientX); const edge = part === 'start' ? c0.start : clipEnd(c0), [f, l] = snap(edge + frameAt(m.clientX) - f0, 0, [id], m.altKey); setLine(l);
        const to = part === 'start' ? Math.min(f, clipEnd(c0) - 1) : Math.max(f, c0.start + 1); ed.draft(ed.step([{ op: 'trimClip', clip: id, [part]: to / ed.project.fps, ripple }]), 'Trim clip', part === 'end' ? Math.max(0, to - 1) : ripple ? c0.start : to);
      }, ok => { setLine(null); if (!active) return; if (ok) { ed.commit(); void ed.view.call('seek', ed.frame); } else ed.discard(); });
      return;
    }
    const ids = ed.selection.includes(id) ? [...ed.selection] : [id], all = ids.map(x => findClip(ed.project, x)!), first = Math.min(...all.map(x => x.clip.start)); let g: Ghost | null = null, by = 0;
    track(m => {
      if (!active && Math.hypot(m.clientX - x0, m.clientY - ev.clientY) < 4) return; if (!active) { active = true; setMoving(ids); } autoScroll(m.clientX);
      const [at, l] = snap(c0.start + frameAt(m.clientX) - f0, c0.duration, ids, m.altKey), kind = found.track.kind; setLine(l);
      if (all.length > 1) {
        by = Math.max(at - c0.start, -first); const lead = all.filter(x => x.track.id === ed.mainId).sort((a, b) => a.clip.start - b.clip.start)[0], edge = lead ? landing(lead.track, lead.clip.start + by, lead.clip.duration, ids) : null;
        setPack(all.flatMap(({ clip: c, track: t }): Ghost[] => (edge !== null && t.id === ed.mainId ? (c === lead.clip ? [{ track: t.id, kind: t.kind, at: c.start + by, len: c.duration, edge, line: null }] : []) : [{ track: t.id, kind: t.kind, at: c.start + by, len: c.duration, edge: null, line: null }]))); return;
      }
      let t = rowAt(m.clientY);
      if (t === 'above') g = kind === 'visual' ? { track: null, kind, at, len: c0.duration, edge: null, line: l } : null; else { if (!t || t.kind !== kind) t = found.track; g = { track: t.id, kind, at, len: c0.duration, edge: landing(t, at, c0.duration, ids), line: l }; }
      setGhost(g);
    }, ok => {
      held.current = false; setGhost(null); setPack([]); setMoving([]); setLine(null); if (!active) { if (was && !add) ed.select([id], true); return; } if (!ok) return;
      const s = (f: number) => f / ed.project.fps, pull = (yes: boolean): Op[] => (ed.magnet && yes ? [{ op: 'closeGaps', track: ed.mainId! }] : []);
      if (all.length > 1) { if (by) ed.do(ed.step([{ op: 'moveClips', moves: all.map(x => ({ clip: x.clip.id, at: s(x.clip.start + by) })) }, ...pull(all.some(x => x.track.id === ed.mainId))]), `Move ${ids.length} clips`); return; }
      if (!g) return; const ops: Op[] = []; let to = g.track; if (!to) { to = newId('vis'); ops.push({ op: 'addTrack', kind: g.kind, id: to }); } if (to === found.track.id && g.at === c0.start) return;
      ops.push({ op: 'moveClip', clip: id, at: s(g.at), track: to, insert: true }, ...pull(to === ed.mainId || found.track.id === ed.mainId));
      if (found.track.clips.length === 1 && found.track.id !== to && found.track.id !== ed.mainId && found.track.kind === 'visual') ops.push({ op: 'deleteTrack', track: found.track.id }); ed.do(ed.step(ops), 'Move clip');
    });
  };

  /** Arrow keys go from clip to clip once Tab has brought someone here. */
  const walk = useCallback((ev: React.KeyboardEvent, id: string) => {
    if (ev.target !== ev.currentTarget || ev.ctrlKey || ev.metaKey || ev.altKey) return; const f = findClip(ed.project, id), k = ev.key; if (!f) return;
    if (k === 'Enter' || (k === ' ' && byKeyboard)) { ed.select(ev.shiftKey ? (ed.selection.includes(id) ? ed.selection.filter(x => x !== id) : [...ed.selection, id]) : [id], !ev.shiftKey); ev.preventDefault(); ev.stopPropagation(); return; }
    if (!byKeyboard || ev.shiftKey || !k.startsWith('Arrow')) return; ev.preventDefault(); ev.stopPropagation();
    const mid = (c: { start: number; duration: number }) => Math.abs(c.start + c.duration / 2 - f.clip.start - f.clip.duration / 2), order = [...scroller.current!.querySelectorAll<HTMLElement>('[data-track]')].map(el => ed.project.tracks.find(t => t.id === el.dataset.track)!), i = f.track.clips.indexOf(f.clip);
    const next = k === 'ArrowRight' ? f.track.clips[i + 1] : k === 'ArrowLeft' ? f.track.clips[i - 1] : (k === 'ArrowUp' ? order.slice(0, order.indexOf(f.track)).reverse() : order.slice(order.indexOf(f.track) + 1)).find(t => t.clips.length)?.clips.reduce((a, b) => (mid(b) < mid(a) ? b : a));
    if (next) { ed.select([next.id]); reveal(next.start); requestAnimationFrame(() => scroller.current?.querySelector<HTMLElement>(`[data-clip="${next.id}"]`)?.focus()); }
  }, []);
  /** Brings a moment into view when it is not. */
  const reveal = useCallback((frame: number) => { const s = scroller.current, x = frame * live.current.ppf; if (s && (x < s.scrollLeft || x > s.scrollLeft + s.clientWidth - live.current.head - 80)) s.scrollLeft = Math.max(0, x - 80); }, []);
  const ask = useCallback((ev: React.MouseEvent, id: string) => { ev.preventDefault(); ev.stopPropagation(); if (held.current) return; if (!ed.selection.includes(id)) ed.select([id]); setMenu({ x: ev.clientX, y: ev.clientY }); }, []);
  // The clip that had the focus was deleted or split: stay in the timeline instead of starting at the top of the page again.
  const stop = e.selection.find(id => findClip(p, id)) ?? rows.find(t => t.clips.length)?.clips[0]?.id, inside = useRef(false);
  useEffect(() => { if (inside.current && byKeyboard && document.activeElement === document.body) scroller.current?.querySelector<HTMLElement>('[data-clip][tabindex="0"]')?.focus(); });

  const lane = (ev: React.PointerEvent) => {
    if (ev.button || !ev.isPrimary) return; const s = scroller.current!, r = s.getBoundingClientRect(), x0 = ev.clientX, y0 = ev.clientY, finger = ev.pointerType !== 'mouse'; let b: typeof box = null, far = false; ev.preventDefault(); (document.activeElement as HTMLElement | null)?.blur();
    track(m => {
      if (!b && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return; far = true; if (finger) return; const sx = s.scrollLeft - r.left, sy = s.scrollTop - r.top; b = { x: Math.min(x0, m.clientX) + sx, y: Math.min(y0, m.clientY) + sy, w: Math.abs(m.clientX - x0), h: Math.abs(m.clientY - y0) }; setBox(b);
      const a = frameAt(Math.min(x0, m.clientX)), z = frameAt(Math.max(x0, m.clientX)), top = Math.min(y0, m.clientY), low = Math.max(y0, m.clientY), ids: string[] = []; for (const el of s.querySelectorAll<HTMLElement>('[data-track]')) { const q = el.getBoundingClientRect(); if (q.top > low || q.bottom < top) continue; for (const c of ed.project.tracks.find(t => t.id === el.dataset.track)?.clips ?? []) if (c.start < z && clipEnd(c) > a) ids.push(c.id); } ed.select(ids);
    }, ok => { setBox(null); if (ok && !far) { ed.select([]); ed.seek(frameAt(x0)); } });
  };

  // --- drops from the library and from the desktop ---
  const over = (ev: React.DragEvent) => {
    const item = dragging.item, files = ev.dataTransfer.types.includes('Files'); if (!item && !files) return; ev.preventDefault(); ev.stopPropagation(); ev.dataTransfer.dropEffect = 'copy'; if (item?.kind === 'effect' || item?.kind === 'transition') return;
    const m = item?.kind === 'media' ? p.media.find(x => x.id === item.id) : undefined, kind: Track['kind'] = m?.kind === 'audio' ? 'audio' : 'visual', len = Math.round((m ? usualLength(m) : item ? 4 : 5) * fps), [at, l] = snap(frameAt(ev.clientX), len, [], ev.altKey), t = rowAt(ev.clientY);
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
      {addingAt !== null && <AddVideo frame={addingAt} close={() => setAddingAt(null)} reveal={frame => { ed.seek(frame); requestAnimationFrame(() => reveal(frame)); }} />}
      <div className="tl-bar">
        {!!total && <button type="button" className="tool add-video" onClick={() => {
          if (e.playing) e.pause();
          setAddingAt(e.frame);
        }}><Icon name="plus" />Add video</button>}
        <button type="button" className="tool" title="Cut in two at the orange line  (S)" disabled={!total} onClick={() => e.split()}><Icon name="split" />Split</button>
        <IconButton icon="trash" label="Delete" keys="Del" disabled={!e.selection.length} onClick={() => e.remove()} />
        <MenuButton icon="more" label="More" title="Copy, paste and more" items={clipMenu} />
        <span className="sep" />
        <button type="button" className={`tool ${e.magnet ? 'on' : ''}`} aria-label="Close gaps" aria-pressed={e.magnet} title="No empty spaces on the main track. Titles and captions stay with their shot  (M)" onClick={() => e.setMagnet(!e.magnet)}><Icon name="magnet" /><span>Close gaps</span></button>
        <button type="button" className={`tool ${e.snap ? 'on' : ''}`} aria-label="Snap" aria-pressed={e.snap} title="Clips line up with each other as you drag  (N)" onClick={() => e.set({ snap: !e.snap })}><Icon name="snap" /><span>Snap</span></button>
        <span className="grow" />
        {agent.working > 0 && <span className="at-work">{agent.agents[0]?.name ?? 'Agent'} is editing</span>}
        <span className="grow" />
        <IconButton icon="minus" label="Zoom out" keys="-" onClick={() => zoom(pps / 1.4)} />
        <input className="zoom" type="range" aria-label="Zoom" min={-1} max={9.8} step={0.05} value={Math.log2(pps)} onChange={ev => zoom(2 ** Number(ev.target.value))} />
        <IconButton icon="plus" label="Zoom in" keys="+" onClick={() => zoom(pps * 1.4)} />
        <IconButton icon="fit" label="Fit the whole video" keys="Shift+Z" onClick={fit} />
      </div>
      <div className="tl-scroll" ref={scroller} onScroll={measure} onDragOver={over} onDragLeave={ev => { if (!ev.currentTarget.contains(ev.relatedTarget as Node)) { setGhost(null); setLine(null); } }} onDrop={drop} onFocus={() => { inside.current = true; }} onBlur={ev => { if (ev.relatedTarget && !ev.currentTarget.contains(ev.relatedTarget as Node)) inside.current = false; }} data-testid="timeline">
        <div className="tl-inner" style={{ width: HEAD + inner }}>
          <div className="ruler" style={{ height: RULER }}><div className="corner" style={{ width: HEAD }} /><div className="ticks" onPointerDown={scrub} data-testid="ruler"><Ticks pps={pps} fps={fps} x={win.x} w={win.w} /></div></div>
          {rows.map(t => (
            <div className={`row ${t.kind} ${t.id === main ? 'main' : ''} ${t.hidden || t.muted ? 'off' : ''}`} key={t.id} data-track={t.id} style={{ height: heightOf(t, t.id === main) }}>
              <Head t={t} width={HEAD} main={t.id === main} sound={t.kind === 'audio' || t.id === main || t.clips.some(hasSound)} />
              <div className="lane" role="group" aria-label={t.name} onPointerDown={lane} onContextMenu={ev => { ev.preventDefault(); setMenu({ x: ev.clientX, y: ev.clientY, track: t.id }); }}>
                {t.clips.map(c => { const x = c.start * ppf, w = c.duration * ppf; if (x + w < win.x || x > win.x + win.w) return null; const m = p.media.find(q => q.id === c.mediaId);
                  return <ClipView key={c.id} c={c} m={m} x={x} w={w} h={heightOf(t, t.id === main) - 6} from={Math.max(0, win.x - x)} to={Math.min(w, win.x + win.w - x)} pps={pps} fps={fps} selected={e.selection.includes(c.id)} fading={moving.includes(c.id)} strip={c.mediaId ? e.strips.get(c.mediaId) : undefined} levels={c.mediaId ? e.levels.get(c.mediaId) : undefined} voices={c.duck ? talk(e.lean(p)) : undefined} glow={e.touched.get(c.id) ?? 0} lost={!!c.mediaId && e.missing.has(c.mediaId)} stop={c.id === stop} grab={grab} walk={walk} menu={ask} />; })}
                {t.kind === 'visual' && t.id !== 'captions' && !moving.length && t.clips.map((c, i) => { const x = c.start * ppf, w = c.duration * ppf; return i && c.start - clipEnd(t.clips[i - 1]) <= 1 && w > 14 && x > win.x - 40 && x < win.x + win.w ? <Cut key={c.id} c={c} x={x} w={w} h={heightOf(t, t.id === main) - 6} /> : null; })}
                {t.id === main && !total && <p className="hint">Videos you add line up here</p>}
              </div>
            </div>
          ))}
          <div className="rest" style={{ marginLeft: HEAD }} onPointerDown={lane} />
          {script.marks.map(m => { const x = m.from * ppf, w = (m.to - m.from) * ppf; return x + w < win.x || x > win.x + win.w ? null : <i key={m.from} className={`mark ${m.kind}`} style={{ left: HEAD + x, width: Math.max(2, w), top: RULER }} />; })}
          {[...(ghost ? [ghost] : []), ...pack].map((g, i) => <div key={i} className={`ghost ${g.kind}`} style={{ left: HEAD + (g.edge ?? g.at) * ppf, width: g.edge !== null ? 3 : Math.max(2, g.len * ppf), top: g.track ? y(g.track) + 3 : g.kind === 'visual' ? RULER - 3 : y(''), height: g.track ? heightOf(p.tracks.find(t => t.id === g.track)!, g.track === main) - 6 : 4 }} data-edge={g.edge !== null || undefined} />)}
          {line !== null && <i className="snapline" style={{ left: HEAD + line * ppf }} />}
          <div className="playhead" ref={head} style={{ left: HEAD }}><b onPointerDown={scrub} /></div>
          {box && <div className="marquee" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
        </div>
      </div>
      {menu && <PopMenu at={menu} label={menu.track ? 'Track' : 'Clip'} items={menu.track ? laneMenu(p.tracks.find(t => t.id === menu.track) ?? p.tracks[0]) : clipMenu()} onClose={() => setMenu(null)} />}
    </section>
  );
}

function addMagnetic(item: Item, at: number, track: string) {
  const r = itemOps(item, at, track); if (!r) return; const main = track === ed.mainId && ed.magnet;
  if (ed.do(ed.step([...r.ops, ...(main ? [{ op: 'closeGaps', track } as Op] : [])]), r.label)) ed.select([r.id], item.kind !== 'media');
}

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
const Ticks = memo(function Ticks({ pps, x, w }: { pps: number; fps: number; x: number; w: number }) {
  const step = STEPS.find(s => s * pps >= 74) ?? 3600, out = [], from = Math.max(0, Math.floor(x / pps / step)), to = Math.ceil((x + w) / pps / step);
  for (let i = from; i <= to; i++) { const s = i * step, m = Math.floor(s / 60), r = s - m * 60; out.push(<span key={i} style={{ left: s * pps }}>{m}:{step < 1 ? r.toFixed(1).padStart(4, '0') : String(Math.round(r)).padStart(2, '0')}</span>); } return <>{out}</>;
});
