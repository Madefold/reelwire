import { memo, useEffect, useRef, useState } from 'react';
import type { Range } from '../../core/ranges.ts';
import { findShader } from '../../core/registry.ts';
import { room } from '../../core/sound.ts';
import type { Clip, Media, Track } from '../../core/types.ts';
import { editText } from '../actions.ts';
import { IconButton } from '../controls.tsx';
import { ed, timecode } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { PopMenu, type Spot } from '../pop.tsx';
import { trackMenu } from './menus.ts';

const icons: Record<Clip['type'], string> = { video: 'media', audio: 'wave', image: 'pic', text: 'text', generator: 'pic', adjustment: 'effects' };
export type Part = 'body' | 'start' | 'end';

export const Head = memo(function Head({ t, width, sound, main }: { t: Track; width: number; /** Something on this track can be heard. */ sound: boolean; main: boolean }) {
  const [menu, open] = useState<Spot | null>(null), [name, type] = useState<string | null>(null), rename = () => type(t.name), save = () => { if (name?.trim() && name.trim() !== t.name) ed.do([{ op: 'updateTrack', track: t.id, name: name.trim() }], 'Rename track'); type(null); };
  const mute = () => ed.do([{ op: 'updateTrack', track: t.id, muted: !t.muted }], t.muted ? 'Unmute track' : 'Mute track'), hide = () => ed.do([{ op: 'updateTrack', track: t.id, hidden: !t.hidden }], t.hidden ? 'Show track' : 'Hide track');
  // On a phone the whole head is one button, and what it does otherwise is in its menu.
  if (width < 80) return <div className="head one" style={{ width }} onPointerDown={e => e.stopPropagation()}><button type="button" className={t.muted || t.hidden ? 'on' : ''} title={t.name} aria-label={t.name} aria-haspopup="menu" onClick={e => open(e.currentTarget)}><Icon name={t.hidden ? 'eyeoff' : t.muted ? 'mute' : t.id === 'captions' ? 'captions' : t.kind === 'audio' ? 'wave' : main ? 'media' : 'layers'} size={18} /></button>
    {menu && <PopMenu at={menu} items={[...(sound ? [{ label: t.muted ? 'Unmute' : 'Mute', icon: t.muted ? 'sound' : 'mute', run: mute }] : []), ...(t.kind === 'visual' ? [{ label: t.hidden ? 'Show' : 'Hide', icon: t.hidden ? 'eye' : 'eyeoff', run: hide }] : []), null, ...trackMenu(t, rename).slice(1)]} label={t.name} onClose={() => open(null)} />}</div>;
  return <div className="head" style={{ width }} onPointerDown={e => e.stopPropagation()} onContextMenu={e => { e.preventDefault(); open({ x: e.clientX, y: e.clientY }); }}>
    {name === null ? <button type="button" className="track-name" title={`${t.name}: rename, move or delete`} aria-haspopup="menu" onClick={e => open(e.currentTarget)} onDoubleClick={rename}>{t.name}</button>
      : <input autoFocus className="track-name" type="text" aria-label="Track name" value={name} maxLength={40} onFocus={e => e.target.select()} onChange={e => type(e.target.value)} onBlur={save} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') type(null); }} />}
    {sound && <IconButton icon={t.muted ? 'mute' : 'sound'} label={t.muted ? `Unmute ${t.name}` : `Mute ${t.name}`} on={t.muted} onClick={mute} />}
    {t.kind === 'visual' && <IconButton icon={t.hidden ? 'eyeoff' : 'eye'} label={t.hidden ? `Show ${t.name}` : `Hide ${t.name}`} on={t.hidden} onClick={hide} />}
    {menu && <PopMenu at={menu} items={trackMenu(t, rename)} label={t.name} onClose={() => open(null)} />}
  </div>;
});

/** Sits on the line between two clips. */
export const Cut = memo(function Cut({ c, x, w, h }: { c: Clip; x: number; w: number; h: number }) {
  const t = c.transition, name = t && (findShader(ed.project, 'transition', t.type)?.name ?? t.type);
  return <button type="button" className={`cut ${t ? 'has' : ''}`} style={{ left: x + 8, top: t ? h - 17 : 3 + h / 2 - 8, ...(t ? { maxWidth: Math.max(18, w - 16) } : {}) }} title={t ? `Transition: ${name}` : 'Add a transition'} aria-label={t ? `Transition ${name}` : 'Add a transition here'} onPointerDown={e => e.stopPropagation()} onClick={() => { ed.select([c.id], !!t); ed.set({ lib: 'transitions' }); }}>{t && <><Icon name="transitions" size={11} />{w > 70 && name}</>}</button>;
});

interface ClipProps {
  c: Clip; m?: Media; x: number; w: number; h: number; from: number; to: number; pps: number; fps: number; selected: boolean; fading: boolean; strip?: ImageBitmap[]; levels?: Float32Array; /** When somebody speaks, if this clip makes room for voices. */ voices?: Range[]; glow: number; lost: boolean;
  /** The one clip that Tab goes to. Arrow keys lead to the others. */
  stop: boolean; grab: (e: React.PointerEvent, id: string, part: Part) => void; walk: (e: React.KeyboardEvent, id: string) => void; menu: (e: React.MouseEvent, id: string) => void;
}
export const ClipView = memo(function ClipView({ c, m, x, w, h, from, to, pps, fps, selected, fading, strip, levels, voices, glow, lost, stop, grab, walk, menu }: ClipProps) {
  const canvas = useRef<HTMLCanvasElement>(null), draws = c.type === 'video' || c.type === 'audio' || c.type === 'image', span = Math.max(0, to - from);
  useEffect(() => {
    const cv = canvas.current; if (!cv || !span) return; const d = devicePixelRatio || 1, g = cv.getContext('2d')!; cv.width = Math.max(1, Math.round(span * d)); cv.height = Math.round(h * d); g.scale(d, d); const both = c.type === 'video' && m?.hasAudio && h > 44, top = both ? h - 18 : h;
    if (strip?.length && c.type !== 'audio') { const s = strip[0], tw = (s.width / s.height) * top; for (let i = Math.floor(from / tw); i * tw < to; i++) { const t = c.in + (((i + 0.5) * tw) / pps) * c.speed, b = strip[Math.max(0, Math.min(strip.length - 1, Math.floor((t / (m?.duration || 1)) * strip.length)))] ?? s; try { g.drawImage(b, i * tw - from, 0, tw + 0.5, top); } catch { /* being replaced */ } } }
    if (levels?.length && (c.type === 'audio' || both)) {
      const y0 = c.type === 'audio' ? 15 : top, H = h - y0, vol = c.volume > 1 ? Math.sqrt(c.volume) : c.volume; g.fillStyle = getComputedStyle(cv).color;
      for (let px = 0; px < span; px += 2) { const a = Math.floor((c.in + ((from + px) / pps) * c.speed) * 100), b = Math.max(a + 1, Math.ceil((c.in + ((from + px + 2) / pps) * c.speed) * 100)); let v = 0; const jump = Math.max(1, Math.floor((b - a) / 40)); for (let i = a; i < b; i += jump) v = Math.max(v, levels[i * 2] ?? 0); const t = (from + px) / pps, D = c.duration / fps, fade = Math.min(1, c.fadeIn ? t / c.fadeIn : 1, c.fadeOut ? (D - t) / c.fadeOut : 1) * (voices ? room(voices, c.start / fps + t, c.duck!) : 1), k = Math.max(0.6, Math.min(H, Math.sqrt(v) * vol * fade * H)); g.fillRect(px, h - k, 1.4, k); }
    }
  }, [c, m, from, to, pps, h, strip, levels, voices]);
  const fresh = Date.now() - glow < 2500, name = c.type === 'text' ? c.text!.content.replace(/\n/g, ' ') : c.name;
  return (
    <div className={`clip ${c.type} ${selected ? 'selected' : ''} ${fading ? 'fading' : ''} ${lost ? 'lost' : ''}`} data-clip={c.id} style={{ left: x, width: Math.max(2, w - 1), height: h }} onPointerDown={e => grab(e, c.id, 'body')} onKeyDown={e => walk(e, c.id)} onContextMenu={e => menu(e, c.id)} onDoubleClick={() => (c.type === 'text' ? editText() : ed.set({ side: 'adjust' }))} role="button" tabIndex={stop ? 0 : -1} aria-label={`${c.type} clip ${name}, ${timecode(c.start, fps)}`} aria-pressed={selected}>
      {draws && <canvas ref={canvas} style={{ left: from, width: span, height: h }} />}
      {w > 26 && <span className="clip-name" style={{ left: Math.max(0, Math.min(from + 300, w - 60)) > 300 && from > 0 ? from + 300 : 0 }}>{w > 44 && <Icon name={icons[c.type]} size={11} />}{lost ? `Missing: ${name}` : name}{c.speed !== 1 && <i>{c.speed.toFixed(2).replace(/\.?0+$/, '')}x</i>}{c.effects.length > 0 && c.type !== 'adjustment' && <i>fx</i>}</span>}
      {Object.values(c.keyframes).flatMap(k => k.map(q => q.t)).filter((t, i, a) => a.indexOf(t) === i && t * pps <= w).map(t => <u key={t} style={{ left: t * pps }} />)}
      {fresh && <span className="glow" key={glow} />}
      {w > 14 && <><b className="grip l" onPointerDown={e => grab(e, c.id, 'start')} /><b className="grip r" onPointerDown={e => grab(e, c.id, 'end')} /></>}
    </div>
  );
});
