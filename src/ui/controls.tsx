import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Swatch } from './color.tsx';
import type { Job, Question } from './editor.ts';
import { Icon } from './icons.tsx';
import { nice } from './keys.ts';
import { Picker, Pop, type Option } from './pop.tsx';

export function IconButton({ icon, label, onClick, on, disabled, keys, className = '' }: { icon: string; label: string; onClick: () => void; on?: boolean; disabled?: boolean; keys?: string; className?: string }) {
  return <button type="button" className={`ib ${on ? 'on' : ''} ${className}`} aria-label={label} aria-pressed={on} title={keys ? `${label}  (${nice(keys)})` : label} disabled={disabled} onClick={onClick}><Icon name={icon} /></button>;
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

export function Select<T extends string>({ label, extra, ...o }: { label: string; value: T; options: Option<T>[]; onChange: (v: T) => void; extra?: ReactNode; placeholder?: string }) {
  return <div className="field"><label>{label}</label><Picker label={label} {...o} />{extra}</div>;
}

export function Color({ label, value, onDraft, onCommit, off, clear }: { label: string; value: string | null; onDraft: (v: string) => void; onCommit: () => void; off?: { set: (on: boolean) => void }; clear?: boolean }) {
  return <div className="field"><label>{label}</label>{off && <Toggle label={`${label} on`} on={value !== null} onChange={off.set} />}{value !== null && <Swatch label={label} value={value} onDraft={onDraft} onCommit={onCommit} clear={clear} />}</div>;
}

export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) { return <button type="button" role="switch" aria-checked={on} aria-label={label} className="toggle" onClick={() => onChange(!on)}><i /></button>; }
export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; name: string }[]; onChange: (v: T) => void }) {
  return <div className="segments" role="radiogroup" aria-label={label}>{options.map(o => <button type="button" key={o.id} role="radio" aria-checked={o.id === value} className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}>{o.name}</button>)}</div>;
}

/** How far a job is, and a way to stop it. */
export function Progress({ job, doing }: { job: Job; doing: string }) {
  return <div className="progress" role="status"><i style={{ width: `${Math.max(3, job.done * 100)}%` }} /><span>{job.note ?? (job.done >= 1 ? 'Almost done' : `${job.doing ?? doing}, ${Math.round(job.done * 100)}%`)}</span><button type="button" onClick={() => job.cancel?.()}>Cancel</button></div>;
}

/** While it is locked, only what is in it can close it, and `locked` hears about the Escape key. */
export function Modal({ title, onClose, children, wide, small, locked, className = '' }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; small?: boolean; locked?: false | (() => void); className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; d.showModal(); d.querySelector<HTMLElement>('[data-first]')?.focus({ focusVisible: false } as FocusOptions); }, []);
  return <dialog ref={ref} className={`modal ${wide ? 'wide' : small ? 'small' : ''} ${className}`} aria-label={title} onCancel={e => { if (locked) { e.preventDefault(); locked(); } }} onClose={() => { if (locked) { ref.current!.showModal(); locked(); } else onClose(); }} onPointerDown={e => { if (e.target === ref.current && !locked) ref.current!.close(); }}><header><h2>{title}</h2>{!locked && <IconButton icon="close" label="Close" onClick={() => ref.current!.close()} />}</header><div className="modal-body">{children}</div></dialog>;
}

/** A button that opens a panel with anything in it. */
export function Menu({ label, name, children }: { label: ReactNode; name: string; children: (close: () => void) => ReactNode }) {
  const [open, set] = useState(false), ref = useRef<HTMLButtonElement>(null), close = () => set(false);
  return <><button type="button" ref={ref} className="menu-btn" aria-label={name} title={name} aria-expanded={open} onClick={() => set(!open)}>{label}<Icon name="down" size={12} /></button>{open && <Pop at={ref.current!} onClose={close} className="menu-list" role="dialog" aria-label={name}>{children(close)}</Pop>}</>;
}

/** Asks before something that cannot be undone. See Editor.ask. */
export function Ask({ q }: { q: Question }) {
  const said = useRef(false), end = (yes: boolean) => { if (!said.current) { said.current = true; q.answer(yes); } };
  return <Modal title={q.title} onClose={() => end(false)} small>{q.text && <p>{q.text}</p>}<div className="answers"><button type="button" className="btn" onClick={() => end(false)}>{q.no ?? 'Cancel'}</button><button type="button" className={`btn ${q.bad ? 'danger' : 'primary'}`} data-first onClick={() => end(true)}>{q.action}</button></div></Modal>;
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
