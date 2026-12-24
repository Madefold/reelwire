import { describe, expect, it } from 'vitest';
import { formatSrt, parseSrt } from '../src/core/captions.ts';
import { evaluateLayer } from '../src/core/evaluate.ts';
import { OpError, applyOps, type Op } from '../src/core/ops.ts';
import { withoutOwn } from '../src/core/registry.ts';
import { clipEnd, projectFrames, type Project, type ShaderKind } from '../src/core/types.ts';
import { base, clip, main, run, sane } from './helpers.ts';

const text = (p: ReturnType<typeof base>, track = 'captions') => p.tracks.find(t => t.id === track)!.clips.map(c => [c.text!.content, c.start / p.fps, clipEnd(c) / p.fps]);
const words = (s: string, from = 0, each = 0.5) => s.split(' ').map((t, i) => ({ text: t, start: from + i * each, end: from + (i + 1) * each }));

describe('keyframes', () => {
  const zoomed = () => run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 8 }, { op: 'setKeyframes', clip: 'A', prop: 'scale', keys: [{ t: 0, v: 1 }, { t: 6, v: 4 }] });
  it('can still be changed after a split or a trim from the left', () => {
    const p = run(zoomed(), { op: 'split', at: 2 }), right = p.tracks[0].clips[1];
    expect(right.keyframes.scale).toEqual([{ t: -2, v: 1 }, { t: 4, v: 4 }]);
    const q = run(p, { op: 'setKeyframes', clip: right.id, prop: 'scale', keys: [...right.keyframes.scale, { t: 1, v: 3 }] });
    expect(clip(q, right.id).keyframes.scale.map(k => k.t)).toEqual([-2, 1, 4]);
    const t = run(zoomed(), { op: 'trimClip', clip: 'A', start: 3 }); expect(() => run(t, { op: 'setKeyframes', clip: 'A', prop: 'scale', keys: clip(t, 'A').keyframes.scale })).not.toThrow();
  });
  it('are checked like the settings they animate', () => {
    expect(() => run(zoomed(), { op: 'setKeyframes', clip: 'A', prop: 'opacity', keys: [{ t: 0, v: 50 }] })).toThrow(/opacity must be between 0 and 1/);
    expect(() => run(zoomed(), { op: 'setKeyframes', clip: 'A', prop: 'x', keys: [{ t: 0, v: 0, ease: 'bouncy' as never }] })).toThrow(/ease.*inOut/);
    const p = run(zoomed(), { op: 'addEffect', clips: ['A'], id: 'fx', type: 'blur' }); expect(() => run(p, { op: 'setKeyframes', clip: 'A', prop: 'fx.amount', keys: [{ t: 0, v: 7 }] })).toThrow(/amount must be between 0 and 1/);
  });
});

describe('copies', () => {
  const dressed = () => run(base(), { op: 'addClip', id: 'A', media: 'v', in: 2, duration: 4, speed: 1.5, volume: 0.5, name: 'Opening' }, { op: 'addEffect', clips: ['A'], id: 'fx', type: 'blur', params: { amount: 0.2 } }, { op: 'addEffect', clips: ['A'], id: 'off', type: 'grain' }, { op: 'updateEffect', clip: 'A', effect: 'off', enabled: false },
    { op: 'setKeyframes', clip: 'A', prop: 'fx.amount', keys: [{ t: 0, v: 0 }, { t: 2, v: 1 }] }, { op: 'setKeyframes', clip: 'A', prop: 'scale', keys: [{ t: 1, v: 1 }, { t: 2, v: 2, ease: 'back' }] }, { op: 'setTransition', clip: 'A', type: 'wipe', params: { angle: 90 } });
  it('keep everything that was on the clip', () => {
    const { project: p, created } = applyOps(dressed(), [{ op: 'duplicateClips', clips: ['A'] }]), a = clip(p, 'A'), b = clip(p, created[0][0]);
    expect(b.start).toBe(clipEnd(a)); sane(p);
    const plain = (c: typeof a) => ({ ...c, id: '', start: 0, effects: c.effects.map(({ id: _, ...e }) => e), keyframes: Object.fromEntries(Object.entries(c.keyframes).map(([k, v]) => [k.replace(/^.*\./, 'fx.'), v])) });
    expect(plain(b)).toEqual(plain(a)); expect(b.effects[0].id).not.toBe(a.effects[0].id); expect(b.keyframes[`${b.effects[0].id}.amount`]).toHaveLength(2);
    expect(evaluateLayer(p, b, b.start + 30).effects[0].params.amount).toBeCloseTo(evaluateLayer(p, a, a.start + 30).effects[0].params.amount as number);
  });
  it('keep the timing of every word in a caption', () => {
    const p = run(base(), { op: 'addClip', media: 'v', duration: 10 }, { op: 'addCaptions', words: words('one two three') }), c = p.tracks.find(t => t.id === 'captions')!.clips[0];
    const { project: q, created } = applyOps(p, [{ op: 'duplicateClips', clips: [c.id], at: 5 }]); expect(clip(q, created[0][0]).words).toEqual(c.words); expect(clip(q, created[0][0]).start).toBe(150);
  });
  it('of several clips stay in step with each other and make room on the main track', () => {
    const p = run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 2 }, { op: 'addClip', id: 'B', media: 'v', duration: 3 }, { op: 'addClip', id: 'C', media: 'v', duration: 4 }, { op: 'addClip', id: 'T', text: 'Hi', at: 1, duration: 2 });
    const { project: q, created } = applyOps(p, [{ op: 'duplicateClips', clips: ['A', 'B', 'T'] }]); sane(q);
    expect(main(q).map(r => r.slice(1, 3))).toEqual([[0, 2], [2, 5], [5, 7], [7, 10], [10, 14]]); expect(clip(q, created[0][2]).start / 30).toBe(6);
  });
});

describe('captions', () => {
  const said = (extra: Op[] = []) => run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 10 }, { op: 'addCaptions', cues: [{ start: 0, end: 4, text: 'We drove north\nall night long', words: words('We drove north all night long', 0, 0.6) }] }, ...extra);
  it('share out their words when they are split', () => {
    const p = run(said(), { op: 'split', at: 1.8 }); expect(text(p)).toEqual([['We drove north', 0, 1.8], ['all night long', 1.8, 4]]);
    const right = p.tracks.find(t => t.id === 'captions')!.clips[1]; expect(right.words!.map(w => [w.text, +w.start.toFixed(2)])).toEqual([['all', 0], ['night', 0.6], ['long', 1.2]]); sane(p);
  });
  it('stay whole when all the words are on one side', () => { const p = run(said(), { op: 'split', at: 3.9 }); expect(text(p)).toEqual([['We drove north\nall night long', 0, 4]]); expect(p.tracks[0].clips).toHaveLength(2); });
  it('lose exactly the words that are cut out, and stay one caption', () => {
    const p = run(said(), { op: 'cutRanges', ranges: [[0.6, 1.8]] }); expect(text(p)).toEqual([['We all night long', 0, 2.8]]);
    expect(p.tracks.find(t => t.id === 'captions')!.clips[0].words!.map(w => +w.start.toFixed(2))).toEqual([0, 0.6, 1.2, 1.8]);
    expect(run(said(), { op: 'cutRanges', ranges: [[0, 3.7]] }).tracks.some(t => t.id === 'captions')).toBe(false);
  });
  it('without word times are cut in proportion', () => {
    const p = run(base(), { op: 'addClip', media: 'v', duration: 10 }, { op: 'addCaptions', cues: [{ start: 0, end: 4, text: 'aaaa bbbb cccc dddd' }] });
    expect(text(run(p, { op: 'cutRanges', ranges: [[1, 2]] }))).toEqual([['aaaa cccc dddd', 0, 3]]); expect(text(run(p, { op: 'split', at: 2 })).map(r => r[0])).toEqual(['aaaa bbbb', 'cccc dddd']);
  });
  it('can be read from loosely written files', () => {
    expect(parseSrt('1\n00:00:01 --> 00:00:03\nNo milliseconds\n2\n0:04,5 --> 0:06,25\nNo empty line between')).toEqual([{ start: 1, end: 3, text: 'No milliseconds' }, { start: 4.5, end: 6.25, text: 'No empty line between' }]);
    expect(parseSrt('WEBVTT\n\nNOTE made by hand\n\nintro\n00:01.000 --> 00:02.000 align:start position:0%\n<v Asha>Salt &amp; pepper</v>\n\nNOTE another\n\n00:03.000 --> 00:04.000\nEnd')).toEqual([{ start: 1, end: 2, text: 'Salt & pepper' }, { start: 3, end: 4, text: 'End' }]);
    const long = [{ start: 3599.5, end: 3661.25, text: 'Past an hour\n2 lines' }]; expect(parseSrt(formatSrt(long))).toEqual(long);
  });
});

describe('layers', () => {
  const p = run(base(), { op: 'addClip', media: 'v', duration: 10 }, { op: 'addCaptions', cues: [{ start: 0, end: 1, text: 'one' }] });
  it('a title never lands among the captions, where new captions would delete it', () => {
    const q = run(p, { op: 'addClip', id: 'T', text: 'Title', at: 5 }); expect(q.tracks.find(t => t.id === 'captions')!.clips).toHaveLength(1);
    expect(run(q, { op: 'addCaptions', cues: [{ start: 0, end: 1, text: 'two' }] }).tracks.flatMap(t => t.clips).map(c => c.text?.content)).toEqual([undefined, 'Title', 'two']);
  });
  it('new layers go below the captions, so captions stay readable', () => expect(run(p, { op: 'addTrack', kind: 'visual', id: 'top' }).tracks.map(t => t.id)).toEqual(['main', 'top', 'captions', 'audio1']));
});

describe('titles and pictures across a cut', () => {
  it('stay one clip that is only shorter', () => {
    const p = run(base(), { op: 'addClip', media: 'v', duration: 10 }, { op: 'addClip', id: 'T', text: 'A long title', at: 1, duration: 6, animIn: { type: 'rise', duration: 0.5 }, animOut: { type: 'fade', duration: 0.5 } }, { op: 'setKeyframes', clip: 'T', prop: 'x', keys: [{ t: 0, v: 0 }, { t: 5, v: 1 }] }, { op: 'addClip', id: 'P', media: 'i', at: 0, duration: 10 });
    const q = run(p, { op: 'cutRanges', ranges: [[2, 4], [5, 5.5]] }), all = q.tracks.flatMap(t => t.clips); sane(q);
    expect(all.filter(c => c.type !== 'video')).toHaveLength(2); const t = clip(q, 'T'); expect([t.start / 30, t.duration / 30, t.text!.content, !!t.animIn, !!t.animOut]).toEqual([1, 3.5, 'A long title', true, true]);
    expect(t.keyframes.x).toEqual([{ t: 0, v: 0 }, { t: 2.5, v: 1 }]); expect(clip(q, 'P').duration / 30).toBe(7.5);
  });
  it('let a song that loses its ending fade out, and leave the others alone', () => {
    const p = (more = {}) => run(base(), { op: 'addClip', media: 'v', duration: 18 }, { op: 'addClip', id: 'M', media: 'a', at: 0, ...more }), fade = (p: Project, a = 2, b = 4) => clip(run(p, { op: 'cutRanges', ranges: [[a, b]], through: ['M'] }), 'M').fadeOut;
    expect(fade(p())).toBe(1.5); expect(fade(p({ in: 57 }))).toBe(0.7); expect(fade(p({ duration: 18 }))).toBe(0); expect(fade(p({ fadeOut: 0.8 }))).toBe(0.8); expect(fade(p(), 2, 2.1)).toBe(0);
  });
  it('let music play through when asked', () => {
    const p = run(base(), { op: 'addClip', media: 'v', duration: 10 }, { op: 'addClip', id: 'M', media: 'a', at: 0, duration: 10, fadeOut: 1 }), q = run(p, { op: 'cutRanges', ranges: [[2, 4]], through: ['M'] });
    expect(q.tracks[1].clips).toHaveLength(1); expect([clip(q, 'M').in, clip(q, 'M').duration / 30, clip(q, 'M').fadeOut]).toEqual([0, 8, 1]); expect(q.tracks[0].clips).toHaveLength(2); expect(projectFrames(q) / 30).toBe(8); sane(q);
  });
});

describe('moving several clips', () => {
  const four = () => run(base(), ...['A', 'B', 'C', 'D'].map((id): Op => ({ op: 'addClip', id, media: 'v', duration: 2 })), { op: 'addClip', id: 'T', text: 'Hi', at: 0.5, duration: 1 });
  it('moves them freely where there is room', () => { const p = run(four(), { op: 'moveClips', moves: [{ clip: 'C', at: 10 }, { clip: 'D', at: 12 }, { clip: 'T', at: 10.5 }] }); expect(main(p).map(r => r.slice(0, 2))).toEqual([['A', 0], ['B', 2], ['C', 10], ['D', 12]]); expect(clip(p, 'T').start).toBe(315); sane(p); });
  it('puts them between the others when the place is taken', () => { const p = run(four(), { op: 'moveClips', moves: [{ clip: 'C', at: 1.8 }, { clip: 'D', at: 3.8 }] }); expect(main(p).map(r => r.slice(0, 2))).toEqual([['A', 0], ['C', 2], ['D', 4], ['B', 6]]); sane(p); });
  it('takes a free layer when a title is in the way', () => {
    const p = run(four(), { op: 'addClip', id: 'U', text: 'Yo', at: 5, duration: 1 }, { op: 'moveClips', moves: [{ clip: 'T', at: 4.5 }] }); expect(clip(p, 'T').start / 30).toBe(4.5); expect(p.tracks.find(t => t.clips.some(c => c.id === 'T'))!.id).not.toBe(p.tracks.find(t => t.clips.some(c => c.id === 'U'))!.id); sane(p);
  });
  it('never refuses, whatever is dragged where', () => {
    let seed = 11; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647; let p = run(four(), { op: 'addClip', id: 'M', media: 'a', at: 1, duration: 5 }, { op: 'addCaptions', words: words('one two three four five six seven eight nine ten', 0, 0.7), maxWords: 2 });
    for (let i = 0; i < 300; i++) { const all = p.tracks.flatMap(t => t.clips), picked = all.filter(() => r() < 0.4), by = (r() - 0.5) * 12; if (!picked.length) continue; const n = all.length; p = run(p, { op: 'moveClips', moves: picked.map(c => ({ clip: c.id, at: Math.max(0, c.start / p.fps + by) })) }); sane(p); expect(p.tracks.flatMap(t => t.clips)).toHaveLength(n); }
  });
});

describe('mistakes are pointed out', () => {
  const p = run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 4 }, { op: 'addClip', id: 'T', text: 'Hi', at: 0 });
  it.each([
    ['a field that does not exist', { op: 'updateClips', clips: ['A'], set: { zoom: 2 } }, /no field "zoom".*scale/],
    ['an operation field that does not exist', { op: 'trimClip', clip: 'A', from: 1 }, /trimClip has no field "from".*start/],
    ['a text setting that does not exist', { op: 'updateClips', clips: ['T'], set: { text: { colour: '#fff000' } } }, /no setting "colour".*color/],
    ['a text setting of the wrong kind', { op: 'updateClips', clips: ['T'], set: { text: { lineHeight: 'big' } } }, /lineHeight must be a number/],
    ['a way to fit that does not exist', { op: 'updateClips', clips: ['A'], set: { fit: 'stretch' } }, /fit must be contain, cover, blur or none/],
    ['an unknown alignment', { op: 'updateClips', clips: ['T'], set: { text: { align: 'middle' } } }, /align must be left, center or right/],
    ['no ranges', { op: 'cutRanges' }, /ranges/],
    ['no clips', { op: 'deleteClips' }, /at least one clip id/],
    ['an effect id used twice', [{ op: 'addEffect', clips: ['A'], type: 'blur', id: 'b' }, { op: 'addEffect', clips: ['A'], type: 'grain', id: 'b' }], /effect id "b" is taken/i],
    ['a shader default of the wrong kind', { op: 'defineShader', def: { id: 'my-fx', kind: 'effect', name: 'x', description: '', glsl: 'vec4 effect(vec2 uv){return src(uv);}', params: [{ name: 'amount', type: 'number', default: 'lots' }] } }, /amount/],
    ['a shader default outside its range', { op: 'defineShader', def: { id: 'my-fx', kind: 'effect', name: 'x', description: '', glsl: 'vec4 effect(vec2 uv){return src(uv);}', params: [{ name: 'amount', type: 'number', default: 5, min: 0, max: 1 }] } }, /amount/],
  ] as [string, Op | Op[], RegExp][])('%s', (_, ops, message) => expect(() => applyOps(p, [ops].flat() as Op[])).toThrow(message));
  it('in words a person can use, without ids', () => {
    try { applyOps(p, [{ op: 'addClip', media: 'i', track: 'main', at: 1, duration: 1 }]); expect.unreachable(); } catch (e) { expect((e as OpError).message).toMatch(/insert:true/); expect((e as OpError).plain).toMatch(/already something/i); expect((e as OpError).plain).not.toMatch(/"|insert:true/); }
    expect(() => applyOps(p, [{ op: 'addClip', media: 'a', track: 'main' }])).toThrow(/^An audio clip cannot go/);
  });
});

describe('pasting', () => {
  const dressed = () => run(base(), { op: 'addClip', id: 'A', media: 'v', in: 2, duration: 4, speed: 1.5, volume: 0.5, keepPitch: false, animIn: { type: 'fade', duration: 0.4 } }, { op: 'addEffect', clips: ['A'], id: 'fx', type: 'blur', params: { amount: 0.2 } }, { op: 'setKeyframes', clip: 'A', prop: 'fx.amount', keys: [{ t: -1, v: 0 }, { t: 2, v: 1 }] }, { op: 'setTransition', clip: 'A', type: 'wipe', params: { angle: 90 } });
  it('brings a clip back after it was cut out, with everything on it', () => {
    const p = dressed(), a = clip(p, 'A'), q = run(p, { op: 'deleteClips', clips: ['A'] }), { project: r, created } = applyOps(q, [{ op: 'pasteClips', clips: [{ clip: a, track: 'main' }], at: 1 }]), b = clip(r, created[0][0]);
    const plain = (c: typeof a) => ({ ...c, id: '', start: 0, effects: c.effects.map(({ id: _, ...e }) => e), keyframes: Object.values(c.keyframes) });
    expect(plain(b)).toEqual(plain(a)); expect(b.start).toBe(30); expect(b.id).not.toBe('A'); sane(r);
  });
  it('keeps the distance between clips and finds a layer when the track is not there', () => {
    const p = run(base(), { op: 'addClip', id: 'A', media: 'v', duration: 4 }, { op: 'addTrack', kind: 'visual', id: 'top' }, { op: 'addClip', id: 'T', type: 'text', text: 'Hi', track: 'top', at: 1, duration: 2 }), items = [{ clip: clip(p, 'A'), track: 'main' }, { clip: clip(p, 'T'), track: 'top' }];
    const { project: q, created } = applyOps(run(base(), { op: 'addClip', media: 'v', duration: 3 }), [{ op: 'pasteClips', clips: items, at: 3 }]), [a, t] = created[0].map(id => clip(q, id));
    expect(a.start).toBe(90); expect(t.start).toBe(120); expect(t.text!.content).toBe('Hi'); expect(q.tracks.filter(x => x.kind === 'visual')).toHaveLength(2);
  });
  it('keeps the length in seconds when the frame rate is different', () => {
    const a = clip(dressed(), 'A'), q = applyOps(run(base(), { op: 'setProject', fps: 60 }), [{ op: 'pasteClips', clips: [{ clip: a, track: 'main' }], at: 0, fps: 30 }]); expect(clip(q.project, q.created[0][0]).duration).toBe(a.duration * 2);
  });
  it('refuses what is not a proper clip', () => {
    const a = clip(dressed(), 'A'), paste = (c: object) => () => applyOps(base(), [{ op: 'pasteClips', clips: [{ clip: { ...a, ...c }, track: 'main' }], at: 0 }]);
    expect(paste({ volume: 99 })).toThrow(/volume/); expect(paste({ mediaId: 'gone' })).toThrow(/No media/); expect(paste({ effects: [{ id: 'x', type: 'nope', enabled: true, params: {} }] })).toThrow(/No effect/); expect(paste({ evil: 1 })).toThrow(/no field "evil"/);
  });
});

describe('shaders a project brought itself', () => {
  const def = (kind: ShaderKind, id: string): Op => ({ op: 'defineShader', def: { id, kind, name: `My ${id}`, description: '', params: [{ name: 'amount', type: 'number', default: 1, min: 0, max: 1 }], glsl: kind === 'effect' ? 'vec4 effect(vec2 uv){return src(uv)*amount;}' : kind === 'transition' ? 'vec4 transition(vec2 uv){return getToColor(uv)*amount;}' : 'vec4 generate(vec2 uv){return vec4(amount);}' } });
  const used = () => run(base(), def('effect', 'glow'), def('transition', 'fold'), def('generator', 'dots'), { op: 'addClip', id: 'A', media: 'v', duration: 4 }, { op: 'addClip', id: 'B', media: 'v', duration: 4 }, { op: 'addClip', id: 'G', type: 'generator', generator: { type: 'dots', params: {} }, at: 1, duration: 2 },
    { op: 'addEffect', clips: ['A'], type: 'glow', id: 'mine' }, { op: 'addEffect', clips: ['A'], type: 'blur', id: 'soft' }, { op: 'setKeyframes', clip: 'A', prop: 'mine.amount', keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }, { op: 'setTransition', clip: 'B', type: 'fold', duration: 1 });
  it('take their traces along when they are removed', () => {
    const p = run(used(), { op: 'removeShader', kind: 'effect', id: 'glow' }, { op: 'removeShader', kind: 'transition', id: 'fold' });
    expect(clip(p, 'A').effects.map(f => f.type)).toEqual(['blur']); expect(clip(p, 'A').keyframes).toEqual({}); expect(clip(p, 'B').transition).toBeUndefined(); expect(p.extensions.map(x => x.id)).toEqual(['dots']);
  });
  it('stay while a clip is made of them, and only own ones can go', () => {
    expect(() => run(used(), { op: 'removeShader', kind: 'generator', id: 'dots' })).toThrow('"My dots" is still on the timeline. Delete its clips first.'); expect(run(used(), { op: 'deleteClips', clips: ['G'] }, { op: 'removeShader', kind: 'generator', id: 'dots' }).extensions).toHaveLength(2);
    expect(() => run(used(), { op: 'removeShader', kind: 'effect', id: 'blur' })).toThrow('This project has no effect "blur" of its own');
  });
  it('can all be switched off at once, and nothing else changes', () => {
    const p = used(), q = run(p, ...withoutOwn(p)); expect(clip(q, 'A').effects.map(f => [f.id, f.enabled])).toEqual([['mine', false], ['soft', true]]); expect(clip(q, 'A').keyframes).toEqual(clip(p, 'A').keyframes);
    expect(clip(q, 'B').transition).toMatchObject({ type: 'dissolve', duration: 1 }); expect(clip(q, 'G').generator!.type).toBe('solid'); expect(clip(q, 'G').start).toBe(clip(p, 'G').start); expect(q.extensions).toEqual(p.extensions); expect(withoutOwn(q)).toEqual([]);
  });
});
