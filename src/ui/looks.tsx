import { useEffect, useState, type CSSProperties } from 'react';
import type { TextStyle } from '../core/registry.ts';

/** What a text style looks like, near enough for a small tile. */
const css = (s: TextStyle): CSSProperties => {
  const t = s.text; return { fontFamily: `"${t.font ?? 'Inter'}", sans-serif`, fontWeight: t.weight, fontStyle: t.italic ? 'italic' : undefined, textTransform: t.uppercase ? 'uppercase' : undefined, color: t.color ?? '#fff', background: t.background ?? undefined, padding: t.background ? '2px 7px' : undefined, borderRadius: 3, textShadow: t.shadow ? '0 1px 4px #000a' : undefined, ...(t.strokeWidth ? { WebkitTextStroke: '3px #000', paintOrder: 'stroke fill' } : {}) };
};
export function TextTile({ s, onClick, on, drag }: { s: TextStyle; onClick: () => void; on?: boolean; drag?: object }) {
  return <button type="button" className={on ? 'on' : ''} onClick={onClick} {...drag}><span style={{ ...css(s), fontSize: s.id === 'handwritten' ? 20 : Math.max(13, Math.min(24, 8.5 + (s.text.size ?? 9))) }}>{s.name}</span></button>;
}

const SAY = ['Say', 'it'];
/** A caption style. The pointer or the keyboard on it plays how words light up. */
export function CaptionTile({ s, on, onClick }: { s: TextStyle; on: boolean; onClick: () => void }) {
  const [at, move] = useState(1), [live, play] = useState(false), t = s.text, words = s.words === 1 ? [SAY[at]] : SAY;
  useEffect(() => { if (!live) { move(1); return; } if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; const i = setInterval(() => move(n => (n + 1) % SAY.length), 520); return () => clearInterval(i); }, [live]);
  const look = (i: number): CSSProperties => { if (!t.highlight || s.words === 1) return {}; const now = i === at, how = t.spoken ?? 'color'; if (how === 'appear') return { opacity: i <= at ? 1 : 0 }; if (how === 'fill') return { color: i <= at ? t.highlight : t.color }; if (!now) return {}; return how === 'box' ? { background: t.highlight, borderRadius: 4, boxShadow: `0 0 0 3px ${t.highlight}`, WebkitTextStroke: '0' } : { color: t.highlight, ...(how === 'grow' ? { display: 'inline-block', scale: '1.16' } : {}) }; };
  return <button type="button" role="radio" aria-checked={on} className={on ? 'on' : ''} onClick={onClick} onPointerEnter={() => play(true)} onPointerLeave={() => play(false)} onFocus={() => play(true)} onBlur={() => play(false)}><span className="sample" aria-hidden="true" style={{ ...css(s), fontSize: s.words === 1 ? 25 : Math.max(13, 6.6 + (t.size ?? 6) * 1.35) }}>{words.map((w, i) => <i key={i} style={look(i)}>{w}{i < words.length - 1 ? ' ' : ''}</i>)}</span><em>{s.name}</em></button>;
}
