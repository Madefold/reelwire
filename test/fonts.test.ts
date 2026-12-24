import { describe, expect, it } from 'vitest';
import { pack, renamed, unpack } from '../src/core/backup.ts';
import { describeCatalog, describeProject } from '../src/core/describe.ts';
import { fontName, fontsOf } from '../src/core/fonts.ts';
import { review } from '../src/core/review.ts';
import { take } from '../src/core/shorts.ts';
import type { Media } from '../src/core/types.ts';
import { base, clip, run } from './helpers.ts';

const be = (n: number, size = 2) => Array.from({ length: size }, (_, i) => (n >>> (8 * (size - 1 - i))) & 255), ascii = (s: string) => [...s].map(c => c.charCodeAt(0)), wide = (s: string) => [...s].flatMap(c => be(c.charCodeAt(0)));
/** Only the table a font keeps its names in: [platform, language, which name, the name]. */
const font = (names: [number, number, number, string][], head = [0, 1, 0, 0]) => {
  const said = names.map(([platform, , , s]) => (platform === 1 ? ascii(s) : wide(s))), at = (i: number) => said.slice(0, i).reduce((n, s) => n + s.length, 0);
  const table = [...be(0), ...be(names.length), ...be(6 + names.length * 12), ...names.flatMap(([platform, language, id], i) => [...be(platform), ...be(platform === 1 ? 0 : 1), ...be(language), ...be(id), ...be(said[i].length), ...be(at(i))]), ...said.flat()];
  return new Uint8Array([...head, ...be(2), 0, 0, 0, 0, 0, 0, ...ascii('glyf'), ...be(0, 12), ...ascii('name'), ...be(0, 4), ...be(44, 4), ...be(table.length, 4), ...table]);
};
const brand: Media = { id: 'f', name: 'BrandSans-Bold.ttf', kind: 'font', duration: 0, stored: 'f', family: 'Brand Sans Bold' };
const own = () => run(base(), { op: 'addMedia', media: brand }, { op: 'addClip', id: 't', type: 'text', text: { content: 'Hello', font: 'Brand Sans Bold' }, at: 0, duration: 4 });

describe('what a font is called', () => {
  it('is what it calls itself, in English when it knows more languages', () => { expect(fontName(font([[3, 0x407, 4, 'Marke Fett'], [3, 0x409, 1, 'Brand'], [3, 0x409, 4, 'Brand Sans Bold'], [1, 0, 4, 'Old name']]), 'x.ttf')).toBe('Brand Sans Bold'); });
  it('reads old Mac names and fonts of the other kind too, and leaves out what goes without saying', () => { expect(fontName(font([[1, 0, 4, 'Brand Regular']], ascii('OTTO')), 'x.otf')).toBe('Brand'); });
  it('is the name of the file when nothing else is known', () => { for (const b of [new Uint8Array(0), new Uint8Array(ascii('wOF2 and then something compressed')), font([[3, 0x409, 1, 'Brand']]), font([[3, 0x409, 4, 'Brand Sans']]).slice(0, 60)]) expect(fontName(b, 'Brand_Sans-Bold.woff2')).toBe('Brand Sans Bold'); });
  it('leaves out what a file name says about the axes', () => { expect(fontName(new Uint8Array(0), 'Brand-Italic[wdth,wght].woff2')).toBe('Brand Italic'); });
  it('is never the name of a font that is here already, and never breaks a style', () => { expect(fontName(new Uint8Array(0), 'Inter-Regular.woff2')).toBe('Inter (own)'); expect(fontName(font([[3, 0x409, 4, 'A"; } b\\']]), 'x.ttf')).toBe('A b'); expect(fontName(new Uint8Array(0), '---.ttf')).toBe('Own font'); });
});

describe('a font of one\'s own', () => {
  it('can be used in a text of its project, and nowhere else', () => { expect(fontsOf(own())).toContain('Brand Sans Bold'); expect(clip(own(), 't').text!.font).toBe('Brand Sans Bold'); expect(() => run(base(), { op: 'addClip', type: 'text', text: { font: 'Brand Sans Bold' } })).toThrow('No font "Brand Sans Bold". Available: Inter,'); expect(() => run(own(), { op: 'updateClips', clips: ['t'], set: { text: { font: 'Brand' } } })).toThrow('Brand Sans Bold'); });
  it('is there once', () => { expect(() => run(own(), { op: 'addMedia', media: { ...brand, id: 'g' } })).toThrow('already'); expect(() => run(base(), { op: 'addMedia', media: { ...brand, family: 'Inter' } })).toThrow('already'); expect(() => run(base(), { op: 'addMedia', media: { ...brand, family: undefined } })).toThrow('name'); });
  it('is not a clip, and says how it is used', () => { expect(() => run(own(), { op: 'addClip', media: 'f' })).toThrow('text:{font:"Brand Sans Bold"}'); const p = run(own(), { op: 'addClip', id: 'c', media: 'v' }); expect(() => run(p, { op: 'updateClips', clips: ['c'], set: { media: 'f' } })).toThrow('cannot take the place'); });
  it('leaves a text in the usual font when it is removed', () => { const p = run(own(), { op: 'removeMedia', media: 'f' }); expect(clip(p, 't').text).toMatchObject({ content: 'Hello', font: 'Inter' }); expect(p.media.some(m => m.id === 'f')).toBe(false); });
  it('is told to agents', () => { expect(describeProject(own())).toContain('[f] font "BrandSans-Bold.ttf", in a text as font:"Brand Sans Bold"'); expect(describeCatalog(own())).toMatch(/FONTS: .*Space Mono, Brand Sans Bold/); });
  it('travels in a backup and in a short', () => {
    const p = own(), b = pack(p, () => true); expect(b.files.f).toBe('media/BrandSans-Bold.ttf'); expect(unpack(JSON.stringify(b)).project).toEqual(p); expect(renamed(p, new Map([['f', 'g']])).media.at(-1)).toEqual({ ...brand, id: 'g', stored: 'g' });
    for (const bad of [{ family: undefined }, { family: 'Inter' }, { family: 7 }, { weights: ['a', 1] }]) expect(() => unpack(JSON.stringify({ ...b, project: { ...p, media: [...base().media, { ...brand, ...bad }] } }))).toThrow('cannot be read');
    expect(take(own(), 0, 3).media.map(m => m.id)).toEqual(['f']);
  });
  it('is missed in the review when a text needs it', () => { const lost = new Set(['f']), found = (p: ReturnType<typeof own>) => review(p, { lost }).some(f => f.kind === 'lost'); expect(found(own())).toBe(true); expect(found(run(own(), { op: 'deleteClips', clips: ['t'] }))).toBe(false); });
});
