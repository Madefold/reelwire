import type { Clip, TextProps } from '../core/types.ts';
import { breakable, isRtl, joined, letters, visualOrder, type Piece } from '../core/writing.ts';

export interface Raster { canvas: OffscreenCanvas; w: number; h: number; /** Room around the text for its outline and shadow. */ pad: number; key: string }
interface Placed { text: string; x: number; w: number; line: number; rtl: boolean; word: number; from: number; size: number }

const scratch = new OffscreenCanvas(1, 1).getContext('2d')!;
const cache = new Map<string, Raster>();
/** Fonts that have arrived. Chrome keeps the substitute for good if a name is used too early, so each font has private names that are only used once it is here. */
const arrived = new Map<string, string[]>();
export const privateName = (family: string, part: string) => `Reelwire ${family} ${part}`;
export function fontArrived(family: string, part: string) { const all = arrived.get(family) ?? [], name = privateName(family, part); if (!all.includes(name)) arrived.set(family, [...all, name]); }
/** The private name of a font that belongs to a project, or null while its file is missing. Another project may have a different font of the same name. */
export function ownFont(family: string, name: string | null) { if (name) arrived.set(family, [name]); else arrived.delete(family); }

const LARGEST = 8000;
const font = (t: TextProps, px: number) => `${t.italic ? 'italic ' : ''}${t.weight} ${px}px ${(arrived.get(t.font) ?? [t.font]).map(n => `"${n}"`).join(', ')}, "Noto Sans", "Noto Color Emoji", sans-serif`;
const light = (hex: string) => [0.299, 0.587, 0.114].reduce((s, k, i) => s + (k * parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)) / 255, 0);
const bare = (s: string) => s.replace(/\s/g, '').length;
/** How much larger a word that grows is at each of its four steps. */
const GROWN = [1, 2, 3, 4].map(i => 1 + 0.16 * Math.sin((i / 4) * Math.PI * 0.62));

/** Draws a text clip as it looks `t` seconds after its start. The same moment is only drawn once. */
export function rasterText(clip: Clip, t: number, reveal: number, W: number, H: number, quality = 1): Raster {
  const tx = clip.text!, up = (s: string) => (tx.uppercase ? s.toUpperCase() : s), content = up(tx.content), mode = tx.spoken ?? 'color', words = tx.highlight && clip.words?.length ? clip.words : null;
  const now = words ? words.findLastIndex(w => t >= w.start - 0.02) : -1, jump = words && mode === 'grow' && now >= 0 ? Math.min(4, Math.ceil(((t - words[now].start + 0.02) / 0.13) * 4)) : 0, total = letters(content.replace(/\s/g, '')).length, shown = reveal >= 1 ? total : Math.floor(reveal * total);
  const key = JSON.stringify([arrived.get(tx.font), tx, words ? [now, jump, words.length] : 0, shown, W, H, quality]);
  const hit = cache.get(key); if (hit) { cache.delete(key); cache.set(key, hit); return hit; }

  // --- sizes ---
  const g = scratch, rtl = isRtl(content), spacing = joined(content) ? 0 : tx.letterSpacing, limit = Math.max(8, tx.maxWidth * W * quality); let px = Math.max(1, (tx.size / 100) * Math.min(W, H) * quality);
  const use = (c: OffscreenCanvasRenderingContext2D) => { c.font = font(tx, px); if ('letterSpacing' in c) c.letterSpacing = `${spacing * px}px`; }, width = (s: string) => g.measureText(s).width;
  use(g); let toks: Piece[] = breakable(content);
  // One word wider than the line: smaller letters first, and only a hopelessly long one is broken.
  const longest = Math.max(1, ...toks.map(k => width(k.text)));
  if (longest > limit) {
    px *= Math.max(0.45, limit / longest); use(g);
    toks = toks.flatMap(k => { if (width(k.text) <= limit * 1.001) return [k]; const parts: string[] = []; for (const l of letters(k.text)) { const last = parts.at(-1); if (last !== undefined && width(last + l) <= limit) parts[parts.length - 1] = last + l; else parts.push(l); } return parts.map((text, i) => ({ text, space: i === 0 && k.space })); });
  }

  // --- lines ---
  const gap = width(' ') * (words && mode === 'box' ? 1.5 : words && mode === 'grow' ? 1.4 : 1), lines: { toks: number[]; w: number }[] = [{ toks: [], w: 0 }], widths = toks.map(k => width(k.text));
  toks.forEach((k, i) => { let l = lines.at(-1)!; if (k.br) { lines.push({ toks: [], w: 0 }); return; } const space = l.toks.length && k.space ? gap : 0; if (l.toks.length && l.w + space + widths[i] > limit) { l = { toks: [], w: 0 }; lines.push(l); l.w = widths[i]; } else l.w += space + widths[i]; l.toks.push(i); });
  // Which spoken word each piece belongs to, counted in letters because languages split differently.
  const ends: number[] = []; if (words) { let n = 0; for (const w of words) ends.push((n += bare(up(w.text)))); }
  const at: number[] = [], from: number[] = [], sizes = toks.map(k => letters(k.text).length); { let n = 0, m = 0; toks.forEach((k, i) => { at.push(n); from.push(m); n += bare(k.text); m += sizes[i]; }); }
  const placed: Placed[] = [];
  lines.forEach((l, line) => {
    const order = visualOrder(l.toks.map(i => toks[i].text), rtl); let x = 0, last = -1;
    for (const o of order) {
      const i = l.toks[o.i]; if (last >= 0 && (Math.abs(last - i) > 1 || toks[Math.max(last, i)].space)) x += gap; last = i;
      // A full stop after the last word of a run belongs to the sentence around it.
      const edge = o.rtl !== rtl && /[\p{P}\p{S}]$/u.test(toks[i].text) && !order.some(q => q.rtl === o.rtl && q.i === o.i + 1), word = words ? ends.findIndex(e => at[i] < e) : -1;
      placed.push({ text: toks[i].text, x, w: widths[i], line, rtl: edge ? rtl : o.rtl, word: word < 0 && words ? words.length - 1 : word, from: from[i], size: sizes[i] }); x += widths[i];
    }
  });

  // --- the picture around them ---
  const stroke = (tx.strokeWidth / 100) * px, lh = tx.lineHeight * px, boxX = tx.background ? px * 0.45 : 0, boxY = tx.background ? px * 0.28 : 0, m = g.measureText('Hg'), asc = m.fontBoundingBoxAscent || px * 0.8, desc = m.fontBoundingBoxDescent || px * 0.2, first = (lh - asc - desc) / 2 + asc;
  // Some scripts reach further up or down than the line, so they get the room they need.
  const reach = toks.reduce((r, k) => { if (!k.text) return r; const b = g.measureText(k.text); return Math.max(r, b.actualBoundingBoxAscent - first - boxY, b.actualBoundingBoxDescent - (lh - first) - boxY); }, 0);
  // Half of what a word gains when it grows, and how far the words next to it step aside so that its outline does not cover them.
  const gain = (w: number, k: number) => (w * (k - 1)) / 2, aside = (w: number, k: number) => Math.max(0, gain(w, k) + stroke * k + px * 0.1 - gap), room = words && mode === 'grow' ? Math.max(0, ...placed.map(p => Math.max(gain(p.w, GROWN[2]), aside(p.w, GROWN[2])))) : 0;
  const pad = Math.ceil(stroke * (room ? GROWN[2] : 1) + (tx.shadow ? px * 0.35 : 0) + px * 0.25 + room + reach), textW = Math.max(1, ...lines.map(l => l.w)), w = Math.ceil(textW + 2 * (boxX + pad)), h = Math.ceil(lines.length * lh + 2 * (boxY + pad));
  if (Math.max(w, h) > LARGEST && quality > 0.05) return rasterText(clip, t, reveal, W, H, (quality * LARGEST * 0.98) / Math.max(w, h));
  const canvas = new OffscreenCanvas(w, h), c = canvas.getContext('2d')!; use(c); c.textBaseline = 'alphabetic'; c.textAlign = 'left'; c.lineJoin = 'round';

  // --- drawing ---
  const left = (p: Placed) => pad + boxX + (tx.align === 'left' ? 0 : tx.align === 'right' ? textW - lines[p.line].w : (textW - lines[p.line].w) / 2) + p.x, top = (p: Placed) => pad + boxY + p.line * lh + first;
  const seen = (p: Placed) => (mode === 'appear' && words && p.word > now ? '' : shown >= p.from + p.size ? p.text : letters(p.text).slice(0, Math.max(0, shown - p.from)).join(''));
  const each = (list: Placed[], fn: (s: string, x: number, y: number, p: Placed) => void) => { for (const p of list) { const s = seen(p); if (!s) continue; c.direction = p.rtl ? 'rtl' : 'ltr'; fn(s, left(p) + step(p), top(p), p); } };
  const active = words ? placed.filter(p => p.word === now) : [], boxed = mode === 'box' ? active : [], lifted = jump ? active : [], still = placed.filter(p => !lifted.includes(p));
  const k = GROWN[jump - 1] ?? 1, a = Math.min(...lifted.map(left)), b = Math.max(...lifted.map(p => left(p) + p.w)), step = (p: Placed) => (!lifted.length || lifted.includes(p) || !lifted.some(q => q.line === p.line) ? 0 : left(p) < a ? -aside(b - a, k) : aside(b - a, k));
  const ink = (p: Placed) => { if (!words || !tx.highlight) return tx.color; if (boxed.includes(p)) return Math.abs(light(tx.color) - light(tx.highlight)) > 0.35 ? tx.color : light(tx.highlight) > 0.55 ? '#111111' : '#ffffff'; return p.word === now || (mode === 'fill' && p.word < now) ? tx.highlight : tx.color; };
  const round = (x: number, y: number, ww: number, hh: number, r: number) => { c.beginPath(); c.roundRect(x, y, ww, hh, r); c.fill(); };
  if (tx.background && shown > 0) { c.fillStyle = tx.background; round(pad, pad, w - 2 * pad, h - 2 * pad, px * 0.18); }
  const write = (list: Placed[]) => {
    if (tx.shadow) { c.save(); c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = px * 0.22; c.shadowOffsetY = px * 0.06; c.fillStyle = tx.color; each(list, (s, x, y) => c.fillText(s, x, y)); c.restore(); }
    if (stroke > 0) { c.strokeStyle = tx.strokeColor; c.lineWidth = stroke * 2; each(list, (s, x, y) => c.strokeText(s, x, y)); }
    if (list === still && boxed.length) { c.fillStyle = tx.highlight!; for (let n = 0; n < lines.length; n++) { const on = boxed.filter(p => p.line === n && seen(p)); if (on.length) { const a = Math.min(...on.map(left)), b = Math.max(...on.map(p => left(p) + p.w)); round(a - px * 0.16, top(on[0]) - asc * 0.86, b - a + px * 0.32, (asc + desc) * 0.92, px * 0.16); } } }
    each(list, (s, x, y, p) => { c.fillStyle = ink(p); c.fillText(s, x, y); });
  };
  write(still);
  if (lifted.length) { const y = top(lifted[0]) - asc * 0.35; c.save(); c.translate((a + b) / 2, y); c.scale(k, k); c.translate(-(a + b) / 2, -y); write(lifted); c.restore(); }

  const r: Raster = { canvas, w: w / quality, h: h / quality, pad: pad / quality, key }; cache.set(key, r); if (cache.size > 120) cache.delete(cache.keys().next().value!);
  return r;
}
