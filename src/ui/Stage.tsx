import { useEffect, useRef, useState } from 'react';
import { COVER, isTall } from '../core/cover.ts';
import { findClip, projectFrames } from '../core/types.ts';
import type { Box } from '../engine/compositor.ts';
import { IconButton, Select } from './controls.tsx';
import { deviceSave, ed, timecode, useEd } from './editor.ts';
import { Icon } from './icons.tsx';
import { editText, loadSample, offerFill, pickFiles } from './actions.ts';

const SIZES = [{ id: '16:9', note: 'Wide, for YouTube', w: 1920, h: 1080 }, { id: '9:16', note: 'Tall, for TikTok, Reels and Shorts', w: 1080, h: 1920 }, { id: '1:1', note: 'Square', w: 1080, h: 1080 }, { id: '4:5', note: 'Portrait, for feeds', w: 1080, h: 1350 }, { id: '21:9', note: 'Cinema', w: 2560, h: 1080 }];

export function Stage() {
  const e = useEd(), p = e.project, wrap = useRef<HTMLDivElement>(null), shell = useRef<HTMLDivElement>(null), holder = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 0, h: 0 }), [cover, setCover] = useState(() => localStorage.getItem('reelwire.cover') === '1');
  const empty = !projectFrames(p) && !p.media.some(m => m.kind !== 'font');

  useEffect(() => {
    // The canvas is handed to the worker once and lives as long as the page.
    const c = document.createElement('canvas'); c.setAttribute('aria-label', 'Video preview'); c.setAttribute('role', 'img'); holder.current!.append(c); ed.view.attach(c.transferControlToOffscreen()).catch((e: Error) => ed.toast(e.message, true)); return () => c.remove();
  }, []);
  useEffect(() => {
    const f = () => { const r = wrap.current!.getBoundingClientRect(), k = Math.min(r.width / p.width, r.height / p.height); setSize({ w: Math.max(2, Math.floor(p.width * k)), h: Math.max(2, Math.floor(p.height * k)) }); };
    f(); const o = new ResizeObserver(f); o.observe(wrap.current!); return () => o.disconnect();
  }, [p.width, p.height]);
  useEffect(() => {
    if (!size.w) return; const d = Math.min(devicePixelRatio || 1, p.width / size.w), even = (n: number) => Math.max(2, Math.round((n * d) / 2) * 2);
    const t = setTimeout(() => void ed.view.call('resize', even(size.w), even(size.h)), 30); return () => clearTimeout(t);
  }, [size.w, size.h, p.width]);

  const see = () => { localStorage.setItem('reelwire.cover', cover ? '0' : '1'); setCover(!cover); };
  const ratio = SIZES.find(s => s.w * p.height === s.h * p.width)?.id ?? 'custom';
  return (
    <section className="stage" aria-label="Preview" ref={shell}>
      <div className="canvas-wrap" ref={wrap}>
        <div className="canvas" ref={holder} style={{ width: size.w, height: size.h, visibility: empty ? 'hidden' : 'visible' }}>{!empty && <>{cover && isTall(p) && <Cover />}<Handles w={size.w} h={size.h} /></>}</div>
        {empty && !e.loading && <Welcome />}
      </div>
      <div className="transport">
        <Clock />
        <div className="keys"><IconButton icon="start" label="Go to start" keys="Home" onClick={() => e.seek(0)} /><button type="button" className="play" aria-label={e.playing ? 'Pause' : 'Play'} title="Play or pause  (Space)" disabled={!e.length} onClick={() => e.toggle()}><Icon name={e.playing ? 'pause' : 'play'} size={18} /></button><IconButton icon="end" label="Go to end" keys="End" onClick={() => e.seek(e.length - 1)} /></div>
        <div className="right">
          <Select label="Canvas shape" value={ratio} options={[...SIZES.map(s => ({ id: s.id, name: s.id, note: s.note })), ...(ratio === 'custom' ? [{ id: 'custom', name: `${p.width} x ${p.height}` }] : [])]} onChange={v => { const s = SIZES.find(x => x.id === v); if (s && e.do([{ op: 'setProject', width: s.w, height: s.h }], `Change shape to ${s.id}`)) offerFill(); }} />
          {isTall(p) && <IconButton icon="phone" label="Show what the apps cover" on={cover} onClick={see} />}
          {document.fullscreenEnabled && <IconButton icon="full" label="Full screen" keys="F" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); else void shell.current?.requestFullscreen().catch(() => e.toast('Full screen unavailable', true)); }} />}
        </div>
      </div>
    </section>
  );
}

/** What the apps for tall videos put over the picture. It is only drawn here, never into the video. */
function Cover() {
  const W = 1080, H = 1920, top = COVER.top * H, low = H - COVER.bottom * H, right = W - COVER.side * W, from = COVER.from * H, x = (right + W) / 2, bar = (y: number, w: number, at = 60, h = 26) => <rect x={at} y={y} width={w} height={h} rx={h / 2} />;
  return <svg className="cover" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="The dark parts are covered by buttons and text in TikTok, Reels and Shorts">
    <path className="under" d={`M0 0H${W}V${top}H0zM${right} ${from}H${W}V${H}H0V${low}H${right}z`} />
    <g>{bar(110, 150, 330)}{bar(110, 190, 540)}{bar(152, 60, 605, 8)}<circle cx={x} cy={from + 90} r="46" />{[1, 2, 3, 4].map(i => <g key={i}><circle cx={x} cy={from + 90 + i * 178} r="34" />{bar(from + 134 + i * 178, 48, x - 24, 14)}</g>)}{bar(low + 62, 300, 60, 34)}{bar(low + 130, 720)}{bar(low + 176, 560)}{bar(low + 246, 380, 60, 22)}</g>
  </svg>;
}

function Clock() {
  const e = useEd(), ref = useRef<HTMLSpanElement>(null), fps = e.project.fps;
  useEffect(() => ed.onFrame(f => { if (ref.current) ref.current.textContent = timecode(f, fps); }), [fps]);
  return <div className="clock"><span ref={ref} data-testid="time" /> <i>/ {timecode(e.length, fps)}</i></div>;
}

function Welcome() {
  const [busy, setBusy] = useState(false);
  return (
    <div className="welcome">
      <button type="button" className="drop" onClick={() => void pickFiles({ place: true })}>
        <svg className="cut-mark" width="112" height="52" viewBox="0 0 112 52" aria-hidden="true">
          <rect x="2" y="9" width="52" height="20" rx="4" fill="var(--video)" />
          <path d="M24 14v10l9-5z" fill="white" />
          <rect x="58" y="9" width="52" height="20" rx="4" fill="var(--image)" />
          <rect x="18" y="33" width="76" height="10" rx="3" fill="var(--audio)" />
          <path d="M24 38h8m3 0h5m3 0h2m3 0h13m3 0h8m3 0h2m3 0h8" stroke="white" opacity=".7" strokeWidth="2" />
          <path d="M51 1h10v5l-5 5-5-5zM55 8h2v43h-2z" fill="var(--you)" />
        </svg>
        <b><Icon name="plus" size={20} />Add a video</b>
        <span><span className="if-keys">Drop files here or choose them. </span>Your files stay on this device.</span>
      </button>
      <div className="or">
        <button type="button" className="btn" onClick={() => ed.set({ dialog: 'record' })}><Icon name="rec" />Record</button>
        <button type="button" className="btn" disabled={busy} onClick={() => { setBusy(true); void loadSample().finally(() => setBusy(false)); }}><Icon name="play" />{busy ? 'Building the sample' : 'Open the sample'}</button>
        {!deviceSave() && <button type="button" className="btn connect" onClick={() => ed.set({ dialog: 'connect' })}>Connect Claude Code or Codex</button>}
      </div>
      {location.protocol === 'https:' && !deviceSave() && <aside className="house-ad" aria-label="Advertisement">
        <small>Advertisement</small> <a href="https://superhit.royalpinto007.com/" rel="sponsored noreferrer" target="_blank">Superhit · Turn screenshots into a film ↗</a>
      </aside>}
    </div>
  );
}

const inside = (b: Box, x: number, y: number, W: number, H: number) => { const a = (-b.r * Math.PI) / 180, dx = (x - b.x) * W, dy = (y - b.y) * H; return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= (b.w * W) / 2 + 4 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= (b.h * H) / 2 + 4; };

/** Select, move, scale and turn clips right on the picture. */
function Handles({ w: W, h: H }: { w: number; h: number }) {
  const e = useEd(), [boxes, setBoxes] = useState<Box[]>(ed.boxes), ref = useRef<HTMLDivElement>(null), [guide, setGuide] = useState({ x: false, y: false });
  useEffect(() => ed.onBoxes(() => setBoxes(ed.boxes)), []);
  const id = e.selection.length === 1 ? e.selection[0] : undefined, box = !e.playing && id ? boxes.findLast(b => b.id === id) : undefined, clip = id ? findClip(e.project, id)?.clip : undefined;
  const at = (ev: { clientX: number; clientY: number }) => { const r = ref.current!.getBoundingClientRect(); return { x: (ev.clientX - r.left) / W, y: (ev.clientY - r.top) / H }; };

  // Two fingers resize and turn the selected clip, wherever they touch.
  const fingers = useRef(new Map<number, { x: number; y: number }>()), stop = useRef<(() => void) | null>(null);
  const pinch = () => {
    const [a, b] = [...fingers.current.keys()], c = id && findClip(ed.project, id)?.clip; if (!c || b === undefined) return; const base = { scale: c.scale, rotation: c.rotation }, span = () => { const p = fingers.current.get(a)!, q = fingers.current.get(b)!; return { gap: Math.max(8, Math.hypot(p.x - q.x, p.y - q.y)), turn: (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI }; }, from = span();
    const move = (m: PointerEvent) => { if (!fingers.current.has(m.pointerId)) return; fingers.current.set(m.pointerId, { x: m.clientX, y: m.clientY }); const now = span(); let r = base.rotation + now.turn - from.turn; r = ((((r + 180) % 360) + 360) % 360) - 180; if (Math.abs(r - Math.round(r / 90) * 90) < 5) r = Math.round(r / 90) * 90; ed.draft(ed.propOps(c, { scale: Math.round(Math.max(0.02, Math.min(20, (base.scale * now.gap) / from.gap)) * 1000) / 1000, rotation: Math.round(r * 10) / 10 }), 'Resize on canvas'); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); ed.commit(); }; addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };
  const touched = (ev: React.PointerEvent) => {
    if (ev.pointerType === 'mouse') return false; const all = fingers.current; all.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const gone = (q: PointerEvent) => { if (q.pointerId !== ev.pointerId) return; all.delete(q.pointerId); removeEventListener('pointerup', gone); removeEventListener('pointercancel', gone); }; addEventListener('pointerup', gone); addEventListener('pointercancel', gone);
    if (all.size === 2) { stop.current?.(); pinch(); } return all.size > 1;
  };

  const drag = (ev: React.PointerEvent, move: (p: { x: number; y: number }, from: { x: number; y: number }, ev: PointerEvent) => void) => {
    ev.stopPropagation(); ev.preventDefault(); const from = at(ev); let moved = false;
    const m = (q: PointerEvent) => { const p = at(q); if (!moved && Math.hypot((p.x - from.x) * W, (p.y - from.y) * H) < 3) return; moved = true; move(p, from, q); };
    const up = () => { removeEventListener('pointermove', m); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); stop.current = null; setGuide({ x: false, y: false }); if (moved) ed.commit(); }, cancel = () => { ed.discard(); up(); }; stop.current = cancel;
    addEventListener('pointermove', m); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
  };
  const down = (ev: React.PointerEvent) => {
    if (touched(ev)) return;
    (document.activeElement as HTMLElement | null)?.blur(); if (ev.button || e.playing) { if (e.playing) e.pause(); return; } const p = at(ev), hit = boxes.filter(b => inside(b, p.x, p.y, W, H)).at(-1);
    if (!hit) { ed.select([]); return; } const c = findClip(ed.project, hit.id)?.clip; if (!c) return; const was = ed.selection.includes(hit.id); if (!was) ed.select([hit.id], true);
    // A full-frame shot only moves once it is selected, so a stray drag does not shift it.
    if (!was && c.type !== 'text' && hit.w > 0.95) return; const ox = hit.x - 0.5, oy = hit.y - 0.5;
    drag(ev, (q, from, k) => { let x = ox + q.x - from.x, y = oy + q.y - from.y; const sx = !k.altKey && Math.abs(x) < 7 / W, sy = !k.altKey && Math.abs(y) < 7 / H; if (sx) x = 0; if (sy) y = 0; setGuide({ x: sx, y: sy }); const r = (n: number) => Math.round(n * 10000) / 10000; ed.draft(ed.propOps(c, { x: r(x), y: r(y) }), 'Move on canvas'); });
  };
  const scale = (ev: React.PointerEvent) => { if (!clip || !box) return; const c = clip, b = box, base = b.w && clip.scale ? clip.scale : 1, cx = b.x, cy = b.y; drag(ev, (q, from) => { const d = (p: { x: number; y: number }) => Math.hypot((p.x - cx) * W, (p.y - cy) * H); ed.draft(ed.propOps(c, { scale: Math.round(Math.max(0.02, Math.min(20, (base * d(q)) / Math.max(1, d(from)))) * 1000) / 1000 }), 'Resize on canvas'); }); };
  const turn = (ev: React.PointerEvent) => { if (!clip || !box) return; const c = clip, b = box; drag(ev, (q, _f, k) => { let a = (Math.atan2((q.y - b.y) * H, (q.x - b.x) * W) * 180) / Math.PI - 90; if (a <= -180) a += 360; /* The handle hangs below the clip. */ const near = Math.round(a / 45) * 45; if (!k.altKey && Math.abs(a - near) < 4) a = near; ed.draft(ed.propOps(c, { rotation: Math.round(a * 10) / 10 }), 'Rotate on canvas'); }); };
  // Below a clip that reaches the bottom edge are the buttons of the player.
  const inner = !!box && box.y * H + Math.cos((box.r * Math.PI) / 180) * ((box.h * H) / 2 + 26) > H;
  return (
    <div className="handles" ref={ref} onPointerDown={down} onDoubleClick={ev => { const q = at(ev), hit = boxes.findLast(b => inside(b, q.x, q.y, W, H) && findClip(ed.project, b.id)?.clip.type === 'text'); if (hit) { ed.select([hit.id], true); editText(); } }} data-testid="handles">
      {guide.x && <i className="guide gx" />}{guide.y && <i className="guide gy" />}
      {box && clip && clip.type !== 'generator' && clip.type !== 'adjustment' && <div className="box" style={{ left: box.x * W, top: box.y * H, width: box.w * W, height: box.h * H, transform: `translate(-50%,-50%) rotate(${box.r}deg)` }}>{['tl', 'tr', 'bl', 'br'].map(k => <b key={k} className={k} onPointerDown={scale} />)}<em className={inner ? 'inner' : ''} onPointerDown={turn} title="Rotate" /></div>}
    </div>
  );
}
