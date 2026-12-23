import { useEffect, useRef, useState } from 'react';
import { IconButton } from './controls.tsx';
import { Pop } from './pop.tsx';

type Hsv = [number, number, number];
const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
export function toHsv(hex: string): Hsv {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255), v = Math.max(r, g, b), d = v - Math.min(r, g, b);
  const h = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, v ? d / v : 0, v];
}
export function toHex([h, s, v]: Hsv): string { const f = (n: number) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return `#${hex2(f(5) * 255)}${hex2(f(3) * 255)}${hex2(f(1) * 255)}`; }
/** "fff", "#ff8800" and "ff8800cc" all count. */
export function readHex(s: string): string | null { const t = s.trim().replace(/^#/, '').toLowerCase(); if (/^[0-9a-f]{3}$/.test(t)) return `#${[...t].map(c => c + c).join('')}`; return /^([0-9a-f]{6}|[0-9a-f]{8})$/.test(t) ? `#${t}` : null; }

const SWATCHES = ['#ffffff', '#000000', '#ffd84a', '#ff8a3d', '#ff4d4d', '#ff6bb5', '#9b7bff', '#3d8bff', '#35c9c0', '#4ccf6d'];
/** Follows the pointer inside an element and says where it is, from 0 to 1. */
function follow(ev: React.PointerEvent<HTMLElement>, on: (x: number, y: number) => void, end: () => void) {
  if (ev.button) return; ev.preventDefault(); const el = ev.currentTarget; el.focus({ focusVisible: false } as FocusOptions); el.setPointerCapture(ev.pointerId);
  const at = (e: { clientX: number; clientY: number }) => { const r = el.getBoundingClientRect(), k = (n: number) => Math.max(0, Math.min(1, n)); on(k((e.clientX - r.left) / r.width), k((e.clientY - r.top) / r.height)); };
  const up = () => { el.removeEventListener('pointermove', at); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); end(); }; at(ev); el.addEventListener('pointermove', at); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}

/** A swatch that opens a colour picker. Dragging drafts; letting go records one step. `clear` allows see-through colours. */
export function Swatch({ label, value, onDraft, onCommit, clear }: { label: string; value: string; onDraft: (v: string) => void; onCommit: () => void; clear?: boolean }) {
  const [open, set] = useState(false), button = useRef<HTMLButtonElement>(null), solid = value.slice(0, 7), alpha = value.length > 7 ? parseInt(value.slice(7, 9), 16) / 255 : 1;
  // The hue of a grey is lost in its hex code, so the last one used is kept while the picker is open.
  const [hsv, move] = useState<Hsv>(() => toHsv(solid)), [typed, type] = useState<string | null>(null), done = useRef(onCommit); done.current = onCommit;
  useEffect(() => { if (toHex(hsv) !== solid.toLowerCase()) move(toHsv(solid)); }, [solid]);
  const put = (h: Hsv, a = alpha) => { move(h); onDraft(toHex(h) + (a < 1 ? hex2(a * 255) : '')); }, [h, s, v] = hsv, pure = toHex([h, 1, 1]), dropper = (globalThis as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;
  const close = () => { set(false); button.current?.focus({ focusVisible: false } as FocusOptions); };
  const nudge = (e: React.KeyboardEvent, f: (dx: number, dy: number) => void) => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const k = e.shiftKey ? 10 : 1; f(d[0] * k, d[1] * k); done.current(); };
  const enter = () => { const x = typed === null ? null : readHex(typed); if (x) { onDraft(x.length > 7 && !clear ? x.slice(0, 7) : x); onCommit(); } type(null); };
  return <><button ref={button} type="button" className="swatch" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} data-value={value} onClick={() => set(!open)}><i style={{ background: value }} /></button><code>{solid}</code>
    {open && <Pop at={button.current!} onClose={close} className="colors" role="dialog" aria-label={label}>
      <div className="area" role="slider" tabIndex={0} aria-label="Strength and brightness" aria-valuetext={`${Math.round(s * 100)}% strong, ${Math.round(v * 100)}% bright`} aria-valuenow={Math.round(s * 100)} style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${pure})` }} onPointerDown={e => follow(e, (x, y) => put([h, x, 1 - y]), onCommit)} onKeyDown={e => nudge(e, (x, y) => put([h, Math.max(0, Math.min(1, s + x / 100)), Math.max(0, Math.min(1, v + y / 100))]))}><b style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%`, background: solid }} /></div>
      <div className="hue" role="slider" tabIndex={0} aria-label="Hue" aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(h)} onPointerDown={e => follow(e, x => put([Math.min(359.9, x * 360), s || 1, v || 1]), onCommit)} onKeyDown={e => nudge(e, x => put([(h + x + 360) % 360, s, v]))}><b style={{ left: `${(h / 360) * 100}%`, background: pure }} /></div>
      {clear && <div className="alpha" role="slider" tabIndex={0} aria-label="Opacity" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(alpha * 100)} onPointerDown={e => follow(e, x => put(hsv, x), onCommit)} onKeyDown={e => nudge(e, x => put(hsv, Math.max(0, Math.min(1, alpha + x / 100))))}><i style={{ background: `linear-gradient(to right, transparent, ${solid})` }} /><b style={{ left: `${alpha * 100}%`, background: value }} /></div>}
      <div className="code"><input type="text" className="hex" aria-label={`${label} code`} spellCheck={false} value={typed ?? (clear ? value : solid)} onFocus={e => { type(clear ? value : solid); e.target.select(); }} onChange={e => type(e.target.value)} onBlur={enter} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); e.stopPropagation(); }} />
        {dropper && <IconButton icon="dropper" label="Pick a colour from the screen" onClick={() => { void new dropper().open().then(r => { onDraft(r.sRGBHex.slice(0, 7)); onCommit(); }, () => {}); }} />}</div>
      <div className="swatches">{SWATCHES.map(c => <button type="button" key={c} aria-label={c} title={c} aria-pressed={c === solid.toLowerCase()} style={{ background: c }} onClick={() => { onDraft(c + value.slice(7)); onCommit(); }} />)}</div>
    </Pop>}</>;
}
