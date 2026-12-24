import { FONTS, type Clip, type Media, type Project } from './types.ts';

/** Fonts that come as a file. They belong to the project, like its videos. */
export const FONT_FILE = /\.(ttf|otf|woff2?)$/i;
/** Everything a text of this project can be written in. */
export const fontsOf = (p: Project): string[] => [...FONTS, ...p.media.flatMap(m => (m.kind === 'font' ? [m.family!] : []))];
/** Whether a clip needs this file. */
export const uses = (c: Clip, m: Media) => (m.kind === 'font' ? c.text?.font === m.family : c.mediaId === m.id);

const NAME = 0x6e616d65, FULL = 4, WINDOWS = 3, MAC = 1, ENGLISH = 0x409;
/** The full name in a font, or an empty string. WOFF files are compressed and do not say it. */
function ownName(b: Uint8Array): string {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), kind = b.length < 12 ? 0 : v.getUint32(0); if (![0x00010000, 0x4f54544f, 0x74727565].includes(kind)) return '';
  let best = 0, name = '';
  for (let i = 0; i < v.getUint16(4); i++) {
    const row = 12 + i * 16; if (v.getUint32(row) !== NAME) continue; const at = v.getUint32(row + 8), text = at + v.getUint16(at + 4);
    for (let k = 0; k < v.getUint16(at + 2); k++) {
      const [platform, , language, id, length, from] = [0, 2, 4, 6, 8, 10].map(o => v.getUint16(at + 6 + k * 12 + o)), good = id !== FULL ? 0 : platform === MAC ? 1 : platform === WINDOWS && language === ENGLISH ? 3 : 2;
      if (good > best) { best = good; name = new TextDecoder(platform === MAC ? 'macintosh' : 'utf-16be').decode(b.subarray(text + from, text + from + length)); }
    }
  }
  return name;
}
/** What a font is called here. Two fonts never share a name, and nothing in it can break a style. */
export function fontName(b: Uint8Array, file: string): string {
  let own = ''; try { own = ownName(b); } catch { /* cut off */ }
  const clean = (s: string) => s.replace(/["'\\;{}<>\p{Cc}]/gu, '').replace(/\s+/g, ' ').trim().replace(/ Regular$/i, '').slice(0, 60).trim(), name = clean(own) || clean(file.replace(FONT_FILE, '').replace(/\[.*\]/, '').replace(/[-_]+/g, ' ')) || 'Own font';
  return (FONTS as readonly string[]).includes(name) ? `${name} (own)` : name;
}
