import type { Clip, TextProps } from '../core/types.ts';

export interface Raster { canvas: OffscreenCanvas; w: number; h: number; key: string }
interface Tok { text: string; space: boolean; br?: boolean }

const CJK = '\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af\\u0e00-\\u0e7f';
const TOKEN = new RegExp(`\\n|[ \\t]+|[${CJK}][、。，．！？」』）]*|[^\\s${CJK}]+`, 'g');
/** Splits text where a line may break. Scripts without spaces break between characters. */
export function tokens(text: string): Tok[] {
  const out: Tok[] = []; let space = false;
  for (const m of text.match(TOKEN) ?? []) { if (m === '\n') { out.push({ text: '', space: false, br: true }); space = false; } else if (/^\s/.test(m)) space = true; else { out.push({ text: m, space }); space = false; } }
  return out;
}

const scratch = new OffscreenCanvas(1, 1).getContext('2d')!;
const cache = new Map<string, Raster>();
/** Fonts that have arrived. Chrome keeps the substitute for good if a name is used too early, so each font has a private name that is only used once it is here. */
const arrived = new Set<string>();
export const privateName = (family: string) => `Reelwire ${family}`;

function font(t: TextProps, px: number) { return `${t.italic ? 'italic ' : ''}${t.weight} ${px}px "${arrived.has(t.font) ? privateName(t.font) : t.font}", "Noto Sans", "Noto Color Emoji", sans-serif`; }

export function rasterText(clip: Clip, t: number, reveal: number, W: number, H: number, quality = 1): Raster {
  const tx = clip.text!, unit = Math.min(W, H) * quality, px = Math.max(1, (tx.size / 100) * unit);
  const content = tx.uppercase ? tx.content.toLocaleUpperCase() : tx.content;
  const toks = tokens(content);
  let active = -1;
  if (tx.highlight && clip.words?.length) {
    let w = -1; clip.words.forEach((x, i) => { if (t >= x.start - 0.02) w = i; });
    // Spoken words may hold several breakable pieces, so match them up by characters.
    if (w >= 0) { const before = clip.words.slice(0, w).reduce((n, x) => n + x.text.replace(/\s/g, '').length, 0); let n = 0; active = toks.findIndex(k => { const hit = n >= before; n += k.text.length; return hit && !k.br; }); }
  }
  const total = [...content].length, shown = reveal >= 1 ? total : Math.floor(reveal * total);
  const key = JSON.stringify([arrived.has(tx.font), tx, clip.words ? active : 0, shown, W, H, quality]);
  const hit = cache.get(key); if (hit) { cache.delete(key); cache.set(key, hit); return hit; }

  const g = scratch; g.font = font(tx, px); if ('letterSpacing' in g) g.letterSpacing = `${tx.letterSpacing * px}px`;
  const sp = g.measureText(' ').width, limit = Math.max(px, tx.maxWidth * W * quality);
  const lines: { toks: { i: number; x: number; text: string }[]; w: number }[] = [{ toks: [], w: 0 }];
  toks.forEach((k, i) => {
    if (k.br) { lines.push({ toks: [], w: 0 }); return; }
    let l = lines.at(-1)!; const w = g.measureText(k.text).width, gap = l.toks.length && k.space ? sp : 0;
    if (l.toks.length && l.w + gap + w > limit) { l = { toks: [], w: 0 }; lines.push(l); l.toks.push({ i, x: 0, text: k.text }); l.w = w; } else { l.toks.push({ i, x: l.w + gap, text: k.text }); l.w += gap + w; }
  });
  const stroke = (tx.strokeWidth / 100) * px, lh = tx.lineHeight * px, boxX = tx.background ? px * 0.45 : 0, boxY = tx.background ? px * 0.28 : 0;
  const pad = Math.ceil(stroke + (tx.shadow ? px * 0.35 : 0) + px * 0.25), textW = Math.max(1, ...lines.map(l => l.w));
  const w = Math.ceil(textW + 2 * (boxX + pad)), h = Math.ceil(lines.length * lh + 2 * (boxY + pad));
  const canvas = new OffscreenCanvas(Math.min(w, 8192), Math.min(h, 8192)); const c = canvas.getContext('2d')!;
  c.font = g.font; if ('letterSpacing' in c) c.letterSpacing = g.letterSpacing;
  if (tx.background && shown > 0) { c.fillStyle = tx.background; c.beginPath(); c.roundRect(pad, pad, w - 2 * pad, h - 2 * pad, px * 0.18); c.fill(); }
  c.textBaseline = 'alphabetic'; c.lineJoin = 'round';
  const m = g.measureText('Hg'), asc = m.fontBoundingBoxAscent || px * 0.8, desc = m.fontBoundingBoxDescent || px * 0.2;
  const draw = (fn: (s: string, x: number, y: number, i: number) => void) => {
    let left = shown;
    lines.forEach((l, n) => {
      const x0 = pad + boxX + (tx.align === 'left' ? 0 : tx.align === 'right' ? textW - l.w : (textW - l.w) / 2), y = pad + boxY + n * lh + (lh - asc - desc) / 2 + asc;
      for (const k of l.toks) { if (left <= 0) return; const chars = [...k.text]; fn(left >= chars.length ? k.text : chars.slice(0, left).join(''), x0 + k.x, y, k.i); left -= chars.length + 1; }
    });
  };
  if (tx.shadow) { c.save(); c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = px * 0.22; c.shadowOffsetY = px * 0.06; c.fillStyle = tx.color; draw((s, x, y) => c.fillText(s, x, y)); c.restore(); }
  if (stroke > 0) { c.strokeStyle = tx.strokeColor; c.lineWidth = stroke * 2; draw((s, x, y) => c.strokeText(s, x, y)); }
  draw((s, x, y, i) => { c.fillStyle = i === active && tx.highlight ? tx.highlight : tx.color; c.fillText(s, x, y); });
  const r: Raster = { canvas, w: w / quality, h: h / quality, key };
  cache.set(key, r); if (cache.size > 120) cache.delete(cache.keys().next().value!);
  return r;
}
export function fontArrived(family: string) { arrived.add(family); }
