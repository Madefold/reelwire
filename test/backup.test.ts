import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { END, entries, lead, tail } from '../src/core/archive.ts';
import { pack, renamed, unpack } from '../src/core/backup.ts';
import { spread } from '../src/core/captions.ts';
import type { Project } from '../src/core/types.ts';
import { base, run } from './helpers.ts';

type Part = Uint8Array | number;
/** An archive that is only as real as it has to be: a number stands for that many bytes nobody reads. */
const archive = (parts: Part[]) => {
  const long = (p: Part) => (typeof p === 'number' ? p : p.length), size = parts.reduce<number>((n, p) => n + long(p), 0);
  return { size, read: async (from: number, to: number) => { const out = new Uint8Array(to - from); let at = 0; for (const p of parts) { if (typeof p !== 'number' && at < to && at + p.length > from) out.set(p.subarray(Math.max(0, from - at), to - at), Math.max(0, at - from)); at += long(p); } return out; } };
};
const bytes = (s: string) => new TextEncoder().encode(s), file = (name: string, content: Part): Part[] => { const n = typeof content === 'number' ? content : content.length; return [...lead(name, n, Date.UTC(2026, 11, 24)), content, tail(n)]; };
const names = async (a: ReturnType<typeof archive>) => (await entries(a.size, a.read)).map(e => e.name), LONG = `Ferien ü ${'lang '.repeat(30)}.txt`;

describe('archives', () => {
  it('finds every file again, whatever its name and size', async () => {
    const files: [string, Part][] = [['reelwire.json', bytes('{}')], ['media/empty.txt', bytes('')], ['media/one block.bin', new Uint8Array(512).fill(7)], ['media/मेरा वीडियो 🎬.mp4', bytes('namaste')], [`media/${LONG}`, bytes('abc')], ['media/very long film.mov', 9.5e9], ['media/last.txt', bytes('the end')]];
    const a = archive([...files.flatMap(([n, c]) => file(n, c)), END]), all = await entries(a.size, a.read); expect(all.map(e => [e.name, e.size])).toEqual(files.map(([n, c]) => [n, typeof c === 'number' ? c : c.length]));
    for (const [i, [, c]] of files.entries()) if (typeof c !== 'number') expect(await a.read(all[i].from, all[i].from + all[i].size)).toEqual(c); expect(a.size % 512).toBe(0);
  });
  it.each([['GNU tar', 'H4sIAAAAAAACA+3WS27CMBAGYB/FJ0jGr3jLqqtcwqUWuBi7MkGFu7HrxdpIIAGqyCoRj/9bZBYeyZInv+XiffwOxVefm5zYOOhP0+i+CmvovB4ZJowSSkipjGIkjJaScWIT2G46VzhnJe9d/Aqpy0T2n76h9Qe19DFmBq9q7T+Cq8fdo0+4teZG/ukq/6pv5wb5H11VV/WszWnRhrQa8/7X+jTv60qyn/nZv0BCNKQYb6edf+5u9Q2tP3T+33wJPvGfA48uLe7vU3W7Zzz8F5n/8PtPXd7/Slu8/6bh3ucIAQAAAAAAAAAAAAAAAMCT+AUBnc6EACgAAA=='], ['tar with the newer header', 'H4sIAAAAAAACA+3XQU6DQBQG4Fn3FHMCOsPweLDo1rj0CmM7sRgKDWCsd3PnxZxWY5CqjQYwtP+3YJK+kJIOP38J5jd2d+3sylX1vHIuf8wqF9zXZSF6o7w4ig6r112VNqHQZLTRYWjICP/Bfix3YgQPdWMrfyniMhklN022cQvNaaISTjUFIXHKCSU881N7NGU/TdOE9tPl9+cKmICBIn+c//iQf82k2us76uSfojgUUo2Z/6p8svk2K5pSKf7qhzoxn6i1y/MSMbhYQbv/N26V2YHy/6v+1yFr9P+/9T8b3/Cs6C/9/3EusjUFh8jPh/2OfcaZ6Yf+V538R8qQkIT+H2n/Wx1w5arMFfLlWea2uOvlcOr5H+n48/4bf38wnv9j0ImSW9usF283wgC73+shaHbNDJ3Vd/6H3fbT73+mk/+I8f43Dnu7xJ8gAAAAAAAAAACAM/UK8ARRswAoAAA=']])('reads what %s packed', async (_, packed) => {
    const a = archive([gunzipSync(Buffer.from(packed, 'base64'))]), all = await entries(a.size, a.read); expect(all.map(e => [e.name, e.size])).toEqual([['reelwire.json', 5], [`media/${LONG}`, 3]]); expect(new TextDecoder().decode(await a.read(all[1].from, all[1].from + 3))).toBe('abc');
  });
  it('says so when it is no archive, damaged or cut off', async () => {
    const whole = [...file('reelwire.json', bytes('{}')), ...file('media/a.txt', bytes('abc')), END], bad = archive(whole.map((p, i) => (i === 0 ? (p as Uint8Array).map((v, k) => (k === 3 ? v + 1 : v)) : p)));
    await expect(names(bad)).rejects.toThrow('damaged'); await expect(names(archive([bytes('This is just a letter. '.repeat(60))]))).rejects.toThrow('not a backup'); await expect(names(archive([]))).rejects.toThrow('not complete'); await expect(names(archive(whole.slice(0, -1)))).rejects.toThrow('not complete'); await expect(names(archive(file('media/film.mp4', 5000).slice(0, -1).concat(bytes('')).map(p => (p === 5000 ? 3000 : p))))).rejects.toThrow('not complete');
  });
});

const rich = (): Project => run({ ...base(), short: { of: 'long', key: '' } }, { op: 'updateMedia', media: 'v', set: { words: spread('Hello there everybody', 2, 1), heard: [[0, 20]], language: 'en' } },
  { op: 'addClip', id: 'A', media: 'v', duration: 4, animIn: { type: 'fade', duration: 0.5 } }, { op: 'addClip', id: 'B', media: 'v', in: 5, duration: 4, speed: 2, keepPitch: false, fit: 'blur' }, { op: 'addClip', id: 'S', media: 'a', at: 0, duration: 8, fadeOut: 1 }, { op: 'addClip', id: 'T', type: 'text', textStyle: 'title', text: { content: 'Hi' }, at: 1, duration: 2 },
  { op: 'addClip', id: 'G', generator: { type: 'waves' }, at: 8, duration: 2 }, { op: 'setTransition', clip: 'B', type: 'dissolve', duration: 0.5 }, { op: 'addEffect', clips: ['A'], type: 'color', id: 'fx', params: { exposure: 0.5 } }, { op: 'setKeyframes', clip: 'A', prop: 'x', keys: [{ t: 0, v: 0, ease: 'inOut' }, { t: 1, v: 0.2 }] }, { op: 'addCaptions', cues: [{ start: 1, end: 3, text: 'Hello there everybody' }] },
  { op: 'defineShader', def: { id: 'mine', kind: 'effect', name: 'Mine', description: '', params: [{ name: 'amount', type: 'number', default: 1, min: 0, max: 1 }], glsl: 'vec4 effect(vec2 uv){ return src(uv) * amount; }' } });

describe('backups', () => {
  it('brings back a project exactly as it was', () => { const p = rich(), b = unpack(JSON.stringify(pack(p, () => true))); expect(b.project).toEqual(p); expect(b.files).toEqual({ v: 'media/v.mp4', a: 'media/a.mp3', i: 'media/i.png' }); });
  it('gives files readable names that never clash, and leaves out those that are missing', () => {
    const p = { ...base(), media: ['Clip.mp4', 'clip.mp4', '../../etc/passwd', 'a/b:c?.mov', '', 'gone.mp4'].map((name, i) => ({ ...base().media[0], id: `m${i}`, name })) };
    expect(pack(p, id => id !== 'm5').files).toEqual({ m0: 'media/Clip.mp4', m1: 'media/clip (2).mp4', m2: 'media/__.._etc_passwd', m3: 'media/a_b_c_.mov', m4: 'media/file' });
  });
  it('refuses what is not a backup, and one from a newer version', () => {
    const b = pack(rich(), () => true); for (const s of ['', 'hello', 'null', '[]', '{}', '{"format":"other"}']) expect(() => unpack(s), s).toThrow('This backup cannot be read'); expect(() => unpack(JSON.stringify({ ...b, version: 2 }))).toThrow('newer Reelwire');
    const twice = structuredClone(b); twice.project.tracks[0].clips[1].id = 'A'; expect(() => unpack(JSON.stringify(twice))).toThrow('its tracks'); const lost = structuredClone(b); lost.project.media = lost.project.media.slice(1); expect(() => unpack(JSON.stringify(lost))).toThrow('the clip "v.mp4"');
    const over = structuredClone(b); over.project.tracks[0].clips[1].start = 10; expect(() => unpack(JSON.stringify(over))).toThrow('the clip');
  });
  it('notices every value that has the wrong type, wherever it is', () => {
    const json = JSON.stringify(pack(rich(), () => true)), places: (string | number)[][] = [], walk = (v: unknown, at: (string | number)[]) => { if (at.length) places.push(at); if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, [...at, Array.isArray(v) ? Number(k) : k]); }; walk(JSON.parse(json), []); expect(places.length).toBeGreaterThan(250);
    // Reelwire never reads these: what a shader is called and says about itself is only shown.
    const free = (at: (string | number)[]) => at[1] === 'extensions' && ['name', 'description', 'min', 'max'].includes(String(at.at(-1))), passed = places.filter(at => { const b = JSON.parse(json); let o = b; for (const k of at.slice(0, -1)) o = o[k]; const v = o[at.at(-1)!]; o[at.at(-1)!] = v && typeof v === 'object' ? 7 : { a: 1 }; try { unpack(JSON.stringify(b)); return !free(at); } catch (e) { expect((e as Error).message).toMatch(/^This backup/); return false; } });
    expect(passed.map(at => at.join('.'))).toEqual([]);
  });
  it('gives files other names everywhere at once', () => { const p = rich(), q = renamed(p, new Map([['v', 'm_new']])); expect(q.media.map(m => m.id)).toEqual(['m_new', 'a', 'i']); expect(q.media[0].stored).toBe('m_new'); expect(q.tracks.flatMap(t => t.clips.map(c => c.mediaId)).filter(Boolean)).toEqual(['m_new', 'm_new', 'a']); expect(renamed(p, new Map())).toBe(p); expect(JSON.stringify(q)).not.toMatch(/"(id|mediaId|stored)":"v"/); });
});
