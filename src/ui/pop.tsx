import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { nice } from './keys.ts';

export type Spot = Element | { x: number; y: number };

/** A panel that floats over everything, next to a button or at a point. It closes on Escape, on a click elsewhere, and when what is behind it moves. */
export function Pop({ at, onClose, className = '', wide, children, ...rest }: { at: Spot; onClose: () => void; className?: string; /** As wide as the button it belongs to, or wider. */ wide?: boolean; children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null), close = useRef(onClose); close.current = onClose;
  useLayoutEffect(() => {
    const el = ref.current!, spot = () => (at instanceof Element ? at.getBoundingClientRect() : new DOMRect(at.x, at.y, 0, 0)); let r = spot();
    const place = () => {
      r = spot(); const gap = at instanceof Element ? 4 : 0; if (wide) el.style.minWidth = `${r.width}px`; el.style.maxHeight = '';
      const below = innerHeight - r.bottom - gap - 8, above = r.top - gap - 8, up = el.scrollHeight > below && above > below; el.style.maxHeight = `${Math.max(120, up ? above : below)}px`;
      el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))}px`; el.style.top = `${up ? Math.max(8, r.top - gap - el.offsetHeight) : r.bottom + gap}px`;
    };
    el.showPopover(); place();
    el.querySelector<HTMLElement>('[data-first]')?.focus();
    const inside = (t: EventTarget | null) => t instanceof Node && (el.contains(t) || (at instanceof Element && at.contains(t)));
    const away = (e: Event) => { if (!inside(e.target)) close.current(); }, key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); } };
    // A panel may still report the scrolling that brought the button here, and the timeline scrolls by itself during playback. Only a button that has moved counts.
    const moved = (e: Event) => { if (e.target instanceof Node && el.contains(e.target)) return; if (at instanceof Element ? e.type !== 'resize' && Math.hypot(spot().left - r.left, spot().top - r.top) < 2 : e.type === 'scroll') return; close.current(); };
    const size = new ResizeObserver(place), all = { capture: true, passive: true }; size.observe(el);
    addEventListener('pointerdown', away, true); addEventListener('keydown', key, true); for (const k of ['scroll', 'wheel', 'resize']) addEventListener(k, moved, all);
    return () => { size.disconnect(); removeEventListener('pointerdown', away, true); removeEventListener('keydown', key, true); for (const k of ['scroll', 'wheel', 'resize']) removeEventListener(k, moved, true); };
  }, [at]);
  return <div ref={ref} popover="manual" className={`pop ${className}`} {...rest}>{children}</div>;
}

export interface Entry { label: string; icon?: string; keys?: string; run: () => void; off?: boolean; bad?: boolean; note?: string }
/** Moves the focus through a list of buttons with the arrow keys, Home and End. */
export const roam = (e: React.KeyboardEvent<HTMLElement>, pick = 'button:not(:disabled)') => {
  const to = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key]; if (!to) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>(pick)], i = all.indexOf(document.activeElement as HTMLElement), n = Math.abs(to) === 1 ? (i + to + all.length) % all.length : to > 0 ? all.length - 1 : 0; e.preventDefault(); e.stopPropagation(); all[n]?.focus();
};
/** A menu of actions. `null` draws a line. */
export function PopMenu({ at, items, onClose, label }: { at: Spot; items: (Entry | null)[]; onClose: () => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null), from = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ focusVisible: false } as FocusOptions); const f = from.current; return () => { if (document.activeElement === document.body || !document.activeElement) f?.focus?.({ focusVisible: false } as FocusOptions); }; }, [at]);
  return <Pop at={at} onClose={onClose} className="pop-menu" role="menu" aria-label={label} onContextMenu={e => e.preventDefault()}>
    <div ref={ref} onKeyDown={e => { roam(e); if (e.key === 'Tab') onClose(); if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); }}>{items.map((x, i) => x === null ? <hr key={i} /> :
      <button type="button" role="menuitem" key={x.label} disabled={x.off} className={x.bad ? 'bad' : ''} onPointerMove={e => e.currentTarget.focus({ focusVisible: false } as FocusOptions)} onClick={() => { onClose(); x.run(); }}>{x.icon && <Icon name={x.icon} />}<span>{x.label}{x.note && <small>{x.note}</small>}</span>{x.keys && <kbd>{nice(x.keys)}</kbd>}</button>)}</div>
  </Pop>;
}
/** A button that opens a menu below itself. */
export function MenuButton({ label, icon, items, className = 'ib', children, title }: { label: string; icon?: string; items: () => (Entry | null)[]; className?: string; children?: ReactNode; title?: string }) {
  const [open, set] = useState(false), ref = useRef<HTMLButtonElement>(null);
  return <><button ref={ref} type="button" className={className} aria-label={label} title={title ?? label} aria-haspopup="menu" aria-expanded={open} onClick={() => set(!open)}>{icon && <Icon name={icon} />}{children}</button>{open && <PopMenu at={ref.current!} items={items()} label={label} onClose={() => set(false)} />}</>;
}

export interface Option<T extends string> { id: T; name: string; note?: string; style?: CSSProperties }
/** A dropdown. Typing jumps to an option; long lists get a search field. */
export function Picker<T extends string>({ label, value, options, onChange, className = '', disabled, placeholder }: { label: string; value: T; options: Option<T>[]; onChange: (v: T) => void; className?: string; disabled?: boolean; placeholder?: string }) {
  const [open, set] = useState(false), [q, ask] = useState(''), [at, move] = useState(0), button = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null), typed = useRef({ text: '', at: 0 }), id = useId(), now = options.find(o => o.id === value), find = options.length > 14;
  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), shown = q ? options.filter(o => plain(`${o.name} ${o.note ?? ''}`).includes(plain(q.trim()))) : options;
  const start = () => { if (disabled) return; ask(''); move(Math.max(0, options.findIndex(o => o.id === value))); set(true); }, close = () => { set(false); button.current?.focus({ focusVisible: false } as FocusOptions); }, take = (o?: Option<T>) => { close(); if (o && o.id !== value) onChange(o.id); };
  useLayoutEffect(() => { if (open) list.current?.querySelector(`[data-n="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }, [open, at, q]);
  const key = (e: React.KeyboardEvent) => {
    if (!open) { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); e.stopPropagation(); start(); } return; }
    const k = e.key, to = k === 'ArrowDown' ? at + 1 : k === 'ArrowUp' ? at - 1 : k === 'Home' && !find ? 0 : k === 'End' && !find ? shown.length - 1 : k === 'PageDown' ? at + 8 : k === 'PageUp' ? at - 8 : null;
    if (to !== null) move(Math.max(0, Math.min(shown.length - 1, to))); else if (k === 'Enter' || (k === ' ' && !find)) take(shown[at]); else if (k === 'Tab') { set(false); return; }
    else if (!find && k.length === 1 && !e.ctrlKey && !e.metaKey) { const t = typed.current; t.text = Date.now() - t.at < 700 ? t.text + k : k; t.at = Date.now(); const i = options.findIndex(o => plain(o.name).startsWith(plain(t.text))); if (i >= 0) move(i); } else return;
    e.preventDefault(); e.stopPropagation();
  };
  return <><button ref={button} type="button" role="combobox" className={`picker ${className}`} aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined} aria-activedescendant={open && !find ? `${id}-${at}` : undefined} data-value={value} disabled={disabled} onClick={() => (open ? close() : start())} onKeyDown={key}><span style={now?.style}>{now?.name ?? placeholder ?? ''}</span><Icon name="down" size={12} /></button>
    {open && <Pop at={button.current!} onClose={close} wide className="pop-list" onKeyDown={find ? key : undefined}>
      {find && <input data-first className="find" type="text" aria-label={`Search ${label.toLowerCase()}`} aria-controls={id} aria-activedescendant={`${id}-${at}`} placeholder="Search" value={q} onChange={e => { ask(e.target.value); move(0); }} />}
      <div ref={list} role="listbox" id={id} aria-label={label}>{shown.map((o, i) => <div key={o.id} role="option" id={`${id}-${i}`} data-n={i} data-value={o.id} aria-selected={o.id === value} className={i === at ? 'at' : ''} onPointerMove={() => { if (i !== at) move(i); }} onClick={() => take(o)}><span style={o.style}>{o.name}{o.note && <small>{o.note}</small>}</span>{o.id === value && <Icon name="check" size={13} />}</div>)}{!shown.length && <p className="note">Nothing found</p>}</div>
    </Pop>}</>;
}
