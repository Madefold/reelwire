import { describe, expect, it } from 'vitest';
import { applyOps } from '../src/core/ops.ts';
import { placeRecording } from '../src/core/recorded.ts';
import { clipEnd, emptyProject, findClip, type Media } from '../src/core/types.ts';

const video = (id: string, width: number, height: number, duration = 10): Media => ({ id, name: id, kind: 'video', duration, width, height, fps: 30, hasAudio: true, stored: id }), voice = (duration = 10): Media => ({ id: 'voice', name: 'voice', kind: 'audio', duration, width: 0, height: 0, stored: 'voice' });
const put = (p = emptyProject(), r: Parameters<typeof placeRecording>[1], at = 0) => { const { ops, ids } = placeRecording(p, r, at), q = applyOps(p, ops).project; return { q, clips: ids.map(id => findClip(q, id)!) }; };

describe('a recording on the timeline', () => {
  it('gives the canvas the shape of the screen', () => { const { q, clips: [c] } = put(undefined, { screen: video('screen', 1440, 900) }); expect([q.width, q.height, q.fps]).toEqual([1440, 900, 30]); expect(c.track.kind).toBe('visual'); expect(c.clip.duration).toBe(300); });
  it('goes behind what is there, and leaves the shape alone', () => {
    const p = put(undefined, { screen: video('one', 1920, 1080, 4) }).q, { q, clips: [c] } = put(p, { screen: video('two', 1440, 900) }); expect([q.width, q.height]).toEqual([1920, 1080]); expect(c.clip.start).toBe(120); expect(q.tracks.filter(t => t.kind === 'visual')).toHaveLength(1);
  });
  it.each([[1280, 720], [640, 480], [720, 1280]])('puts a camera of %i x %i as a circle into the corner', (w, h) => {
    const { q, clips: [screen, cam] } = put(undefined, { screen: video('screen', 1920, 1080), camera: video('camera', w, h) }), c = cam.clip, fx = c.effects[0], n = (k: string) => (fx.params[k] as number) ?? 0;
    expect(cam.track.id).not.toBe(screen.track.id); expect([c.start, clipEnd(c)]).toEqual([screen.clip.start, clipEnd(screen.clip)]); expect(fx.type).toBe('crop'); expect(n('radius')).toBe(0.5);
    const k = Math.min(q.width / w, q.height / h) * c.scale, wide = (1 - n('left') - n('right')) * w * k, high = (1 - n('top') - n('bottom')) * h * k; expect(wide).toBeCloseTo(high, 0); expect(wide).toBeCloseTo(324, 0);
    // The middle of the circle is as far from the right edge as from the bottom.
    const x = (0.5 + c.x) * q.width + ((n('left') - n('right')) / 2) * w * k, y = (0.5 + c.y) * q.height + ((n('top') - n('bottom')) / 2) * h * k; expect(q.width - x).toBeCloseTo(q.height - y, 0); expect(q.width - x - wide / 2).toBeCloseTo(43, 0);
  });
  it.each([[2.51, 2.54], [2.54, 2.51], [2.52, 2.58]])('ends paired takes of %s and %s seconds on the last common frame', (a, b) => {
    const p = put(undefined, { screen: video('intro', 1920, 1080, 4) }).q;
    const { q, clips } = put(p, { screen: video('screen', 1920, 1080, a), camera: video('camera', 1280, 720, b) });
    expect(clips.map(({ clip }) => [clip.start, clipEnd(clip)])).toEqual([[120, 195], [120, 195]]);
    expect(q.media.slice(-2).map(m => m.duration)).toEqual([a, b]);
  });
  it('keeps the rest of the screen if only part of the camera recording was recovered', () => {
    const { clips } = put(undefined, { screen: video('screen', 1920, 1080, 10), camera: video('camera', 1280, 720, 3) });
    expect(clips.map(({ clip }) => clipEnd(clip))).toEqual([300, 90]);
  });
  it('lays the voice under the screen it was spoken to', () => { const p = put(undefined, { screen: video('one', 1920, 1080, 4) }).q, { clips: [s, v] } = put(p, { screen: video('two', 1920, 1080), voice: voice() }); expect(v.track.kind).toBe('audio'); expect(v.clip.start).toBe(s.clip.start); });
  it('puts a voice alone where the orange line was, on a track with room', () => {
    const p = put(undefined, { screen: video('one', 1920, 1080, 20) }).q, a = put(p, { voice: voice(5) }, 60); expect([a.clips[0].clip.start, a.clips[0].clip.duration]).toEqual([60, 150]);
    const b = put(a.q, { voice: { ...voice(5), id: 'v2', stored: 'v2' } }, 90); expect(b.clips[0].track.id).not.toBe(a.clips[0].track.id); expect(b.clips[0].clip.start).toBe(90);
  });
});
