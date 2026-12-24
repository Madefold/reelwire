import { gainAt, transitionWindow } from '../core/evaluate.ts';
import { clipEnd, type Clip, type Project } from '../core/types.ts';
import { Cleaner, remover } from './clean/cleaner.ts';
import { Limiter } from './limiter.ts';
import { AudioReader, type MediaPool } from './media.ts';
import { Stretch } from './stretch.ts';

export const RATE = 48000;
const BLOCK = 128, /** Where one clip ends and the next begins, they blend over twice this many samples (4 ms). A hard cut can click. */ SEAM = 96;
type Sides = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];

export const cleaned = (p: Project) => p.tracks.some(t => !t.muted && t.clips.some(c => c.clean && c.mediaId));

/** Mixes any stretch of the timeline. Preview and export both use it, so they sound the same. */
export class Mixer {
  private readers = new Map<string, { reader: AudioReader; stretch: Stretch | null; from: string; key: string; lastUsed: number }>();
  private turn = 0;
  private pool: MediaPool;
  private cleaner: Cleaner;
  private project!: Project;
  private live = false;
  private limiter = new Limiter((start, n) => this.sum(this.project, start, n));
  constructor(pool: MediaPool) { this.pool = pool; this.cleaner = new Cleaner(pool); }

  /** `live` never waits for the noise remover and never fails because of it: without it, the sound is as it was recorded. */
  mix(p: Project, start: number, n: number, live = false): Promise<Sides> { this.project = p; this.live = live; return this.limiter.read(start, n); }

  private reader(c: Clip) {
    let clean = c.clean ?? 0; if (clean && this.live && !remover.ready) { clean = 0; void remover.load().catch(() => {}); }
    const id = c.mediaId!, from = `${id}|${clean}`, key = `${from}|${c.speed}|${c.in}|${c.keepPitch ?? true}`; let r = this.readers.get(c.id);
    if (r?.key !== key) {
      const reader = r?.from === from ? r.reader : new AudioReader(this.pool, id, clean ? { rate: RATE, pieces: at => this.cleaner.pieces(id, clean, at) } : undefined); if (r && r.reader !== reader) r.reader.close();
      this.readers.set(c.id, (r = { reader, from, key, lastUsed: 0, stretch: c.speed === 1 || c.keepPitch === false ? null : new Stretch((l, rr, at, m) => reader.read(l, rr, at / RATE, m, 1, RATE), c.speed) }));
    }
    r.lastUsed = this.turn; return r;
  }
  private async sum(p: Project, start: number, n: number): Promise<Sides> {
    const L = new Float32Array(n), R = new Float32Array(n), jobs: Promise<void>[] = []; this.turn++;
    for (const track of p.tracks) {
      if (track.muted) continue;
      track.clips.forEach((c, i) => {
        if (c.type !== 'video' && c.type !== 'audio') return;
        const media = p.media.find(m => m.id === c.mediaId);
        if (!media || (media.kind === 'video' && !media.hasAudio)) return;
        const prev = track.clips[i - 1], next = track.clips[i + 1];
        const touch = prev && clipEnd(prev) === c.start, touchNext = next && clipEnd(c) === next.start;
        const win = touch ? transitionWindow(p, prev, c) : null, wout = touchNext ? transitionWindow(p, c, next) : null;
        const a = Math.round(((win ? win[0] : c.start) / p.fps) * RATE), b = Math.round(((wout ? wout[1] : clipEnd(c)) / p.fps) * RATE), before = win ? 0 : SEAM, after = wout ? 0 : SEAM;
        const from = Math.max(0, a - before - start), to = Math.min(n, b + after - start); if (to <= from) return;
        const { reader, stretch } = this.reader(c);
        jobs.push((async () => {
          const l = new Float32Array(to - from), rr = new Float32Array(to - from);
          const t = (start + from) / RATE - c.start / p.fps;
          if (!(await (stretch ? stretch.read(l, rr, Math.round(t * RATE), l.length, c.in * RATE) : reader.read(l, rr, c.in + t * c.speed, l.length, c.speed, RATE)))) return;
          let g = gainAt(p, c, ((start + from) / RATE) * p.fps, win, wout);
          for (let k = 0; k < l.length; k += BLOCK) {
            const e = Math.min(l.length, k + BLOCK), h = gainAt(p, c, ((start + from + e) / RATE) * p.fps, win, wout), d = (h - g) / (e - k);
            for (let j = k; j < e; j++, g += d) {
              const at = start + from + j; let s = g; if (at < a + before) s *= (at - a + before + 0.5) / (2 * before); if (at >= b - after) s *= (b + after - at - 0.5) / (2 * after);
              L[from + j] += l[j] * s; R[from + j] += rr[j] * s;
            }
            g = h;
          }
        })().catch(e => { if (c.clean && !this.live) throw e; }));
      });
    }
    await Promise.all(jobs);
    for (const [id, r] of this.readers) if (this.turn - r.lastUsed > 4) { r.reader.close(); this.readers.delete(id); }
    return [L, R];
  }
  /** The file is gone, or another one took its place. */
  forget(id: string) { this.cleaner.drop(id); }
  reset() { for (const r of this.readers.values()) r.reader.close(); this.readers.clear(); this.cleaner.rest(); this.limiter.reset(); }
}
