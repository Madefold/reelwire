import { fontName } from '../core/fonts.ts';
import type { Media } from '../core/types.ts';

/** Reads a font from a file. It answers for every weight. Otherwise the browser smears one that has a single weight to make it look bold. */
export const openFont = async (f: Blob, name: string) => new FontFace(name, await f.arrayBuffer(), { weight: '1 1000' }).load();

const STEPS = Array.from({ length: 17 }, (_, i) => 100 + i * 50);
/** Its lightest and its boldest weight. Letters have more ink the bolder they are, whatever kind of file the font is. Without Latin letters it stays unknown. */
function weightsOf(name: string): [number, number] | undefined {
  const g = new OffscreenCanvas(80, 80).getContext('2d', { willReadFrequently: true })!, ink = (w: number, or = 'serif') => { g.clearRect(0, 0, 80, 80); g.font = `${w} 60px "${name}", ${or}`; g.fillText('n', 10, 60); const d = g.getImageData(0, 0, 80, 80).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i]; return n; };
  if (ink(400) !== ink(400, 'monospace')) return undefined; const all = STEPS.map(w => ink(w)), from = all.findLastIndex(n => n === all[0]), to = all.indexOf(all.at(-1)!); return to > from ? [STEPS[from], STEPS[to]] : undefined;
}

let asked = 0;
/** What the library knows about a font. */
export async function readFont(f: Blob, name: string): Promise<Omit<Media, 'id' | 'stored'>> {
  const trial = `Reelwire trial ${++asked}`, fonts = (self as unknown as { fonts: FontFaceSet }).fonts, bad = () => new Error(`"${name}" is not a font this browser can read. Use a TTF, OTF, WOFF or WOFF2 file.`);
  if (f.size > 1e8) throw bad(); const face = await openFont(f, trial).catch(() => { throw bad(); }); fonts.add(face);
  try { const weights = weightsOf(trial); return { name, kind: 'font', duration: 0, family: fontName(new Uint8Array(await f.arrayBuffer()), name), ...(weights ? { weights } : {}) }; } finally { fonts.delete(face); }
}
