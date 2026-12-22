import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons.tsx';

export function IconButton({ icon, label, onClick, on, disabled, keys, className = '' }: { icon: string; label: string; onClick: () => void; on?: boolean; disabled?: boolean; keys?: string; className?: string }) {
  return <button type="button" className={`ib ${on ? 'on' : ''} ${className}`} aria-label={label} aria-pressed={on} title={keys ? `${label}  (${keys})` : label} disabled={disabled} onClick={onClick}><Icon name={icon} /></button>;
}

interface NumProps { label: string; value: number; min: number; max: number; step?: number; unit?: string; scale?: number; digits?: number; onDraft: (v: number) => void; onCommit: () => void; extra?: ReactNode; reset?: number }
/** A slider with a typed value. Moving it drafts; letting go records one undo step. */
export function Slider({ label, value, min, max, step = 0.01, unit = '', scale = 1, digits, onDraft, onCommit, extra, reset }: NumProps) {
  const ref = useRef<HTMLInputElement>(null), done = useRef(onCommit); done.current = onCommit;
  useEffect(() => { const el = ref.current!, f = () => done.current(); el.addEventListener('change', f); return () => el.removeEventListener('change', f); }, []);
  const [typing, setTyping] = useState<string | null>(null), d = digits ?? (step * scale >= 1 ? 0 : step * scale >= 0.1 ? 1 : 2), shown = (value * scale).toFixed(d), at = ((Math.max(min, Math.min(max, value)) - min) / (max - min)) * 100;
  const enter = () => { if (typing !== null) { const v = parseFloat(typing.replace(',', '.')); if (Number.isFinite(v)) { onDraft(Math.max(min, Math.min(max, v / scale))); onCommit(); } setTyping(null); } };
  return (
    <div className="field slider">
      <label onDoubleClick={() => { if (reset !== undefined) { onDraft(reset); onCommit(); } }} title={reset !== undefined ? 'Double-click to reset' : undefined}>{label}</label>
      <input ref={ref} type="range" aria-label={label} min={min} max={max} step={step} value={value} style={{ '--at': `${at}%` } as React.CSSProperties} onChange={e => onDraft(Number(e.target.value))} />
      <span className="num"><input aria-label={`${label} value`} inputMode="decimal" value={typing ?? shown} onFocus={e => { setTyping(shown); e.target.select(); }} onChange={e => setTyping(e.target.value)} onBlur={enter} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setTyping(null); requestAnimationFrame(() => (e.target as HTMLElement).blur()); } }} />{unit}</span>
      {extra}
    </div>
  );
}

export function Select<T extends string>({ label, value, options, onChange, extra }: { label: string; value: T; options: { id: T; name: string }[]; onChange: (v: T) => void; extra?: ReactNode }) {
  return <div className="field"><label>{label}</label><span className="select"><select aria-label={label} value={value} onChange={e => onChange(e.target.value as T)}>{options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select><Icon name="down" size={12} /></span>{extra}</div>;
}

export function Color({ label, value, onDraft, onCommit, off }: { label: string; value: string | null; onDraft: (v: string) => void; onCommit: () => void; off?: { set: (on: boolean) => void } }) {
  const ref = useRef<HTMLInputElement>(null), done = useRef(onCommit); done.current = onCommit;
  useEffect(() => { const el = ref.current; if (!el) return; const f = () => done.current(); el.addEventListener('change', f); return () => el.removeEventListener('change', f); }, [value === null]);
  const alpha = value?.slice(7) ?? '';
  return <div className="field"><label>{label}</label>{off && <Toggle label={`${label} on`} on={value !== null} onChange={off.set} />}{value !== null && <><input ref={ref} type="color" aria-label={label} value={value.slice(0, 7)} onChange={e => onDraft(e.target.value + alpha)} /><code>{value.slice(0, 7)}</code></>}</div>;
}

export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) { return <button type="button" role="switch" aria-checked={on} aria-label={label} className="toggle" onClick={() => onChange(!on)}><i /></button>; }
export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; name: string }[]; onChange: (v: T) => void }) {
  return <div className="segments" role="radiogroup" aria-label={label}>{options.map(o => <button type="button" key={o.id} role="radio" aria-checked={o.id === value} className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}>{o.name}</button>)}</div>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current!.showModal(); }, []);
  return <dialog ref={ref} className={wide ? 'modal wide' : 'modal'} aria-label={title} onClose={onClose} onPointerDown={e => { if (e.target === ref.current) ref.current!.close(); }}><header><h2>{title}</h2><IconButton icon="close" label="Close" onClick={() => ref.current!.close()} /></header><div className="modal-body">{children}</div></dialog>;
}

export function Menu({ label, children, className }: { label: ReactNode; children: (close: () => void) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const f = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false); }; addEventListener('pointerdown', f); addEventListener('keydown', f); return () => { removeEventListener('pointerdown', f); removeEventListener('keydown', f); }; }, [open]);
  return <div className={`menu ${className ?? ''}`} ref={ref}><button type="button" className="menu-btn" aria-expanded={open} onClick={() => setOpen(!open)}>{label}<Icon name="down" size={12} /></button>{open && <div className="menu-list">{children(() => setOpen(false))}</div>}</div>;
}

export function Copy({ text }: { text: string }) {
  const [ok, set] = useState(false);
  return <div className="copy"><code>{text}</code><button type="button" aria-label="Copy command" onClick={() => { void navigator.clipboard.writeText(text); set(true); setTimeout(() => set(false), 1600); }}><Icon name={ok ? 'check' : 'copy'} />{ok ? 'Copied' : 'Copy'}</button></div>;
}

/** Shows a bitmap the engine made. */
export function Bitmap({ image, className }: { image?: ImageBitmap; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const c = ref.current; if (c && image) { try { c.width = image.width; c.height = image.height; c.getContext('2d')!.drawImage(image, 0, 0); } catch { /* closed */ } } }, [image]);
  return <canvas ref={ref} className={className} />;
}
