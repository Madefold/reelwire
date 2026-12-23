import { gainAt, transitionWindow } from '../core/evaluate.ts';
import { clipEnd, type Project } from '../core/types.ts';
import { AudioReader, type MediaPool } from './media.ts';
import { Stretch } from './stretch.ts';

export const RATE = 48000;
const BLOCK = 128;

/** Mixes any stretch of the timeline. Preview and export both use it, so they sound the same. */
export class Mixer {
  private readers = new Map<string, { reader: AudioReader; stretch: Stretch | null; key: string; lastUsed: number }>();
  private turn = 0;
  private pool: MediaPool;
  constructor(pool: MediaPool) { this.pool = pool; }

  async mix(p: Project, start: number, n: number): Promise<[Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]> {
    const L = new Float32Array(n), R = new Float32Array(n), turn = ++this.turn;
    const f0 = (start / RATE) * p.fps, f1 = ((start + n) / RATE) * p.fps;
    const jobs: Promise<void>[] = [];
    for (const track of p.tracks) {
      if (track.muted) continue;
      track.clips.forEach((c, i) => {
        if (c.type !== 'video' && c.type !== 'audio') return;
        const media = p.media.find(m => m.id === c.mediaId);
        if (!media || (media.kind === 'video' && !media.hasAudio)) return;
        const prev = track.clips[i - 1], next = track.clips[i + 1];
        const touch = prev && clipEnd(prev) === c.start, touchNext = next && clipEnd(c) === next.start;
        const win = touch ? transitionWindow(p, prev, c) : null, wout = touchNext ? transitionWindow(p, c, next) : null;
        const a = win ? win[0] : c.start, b = wout ? wout[1] : clipEnd(c);
        if (b <= f0 || a >= f1) return;
        const from = Math.max(0, Math.round((a / p.fps) * RATE) - start), to = Math.min(n, Math.round((b / p.fps) * RATE) - start);
        if (to <= from) return;
        const key = `${c.mediaId}|${c.speed}|${c.in}|${c.keepPitch ?? true}`; let r = this.readers.get(c.id);
        if (r?.key !== key) {
          const reader = r && r.key.split('|')[0] === c.mediaId ? r.reader : new AudioReader(this.pool, c.mediaId!); if (r && r.reader !== reader) r.reader.close();
          this.readers.set(c.id, (r = { reader, key, lastUsed: turn, stretch: c.speed === 1 || c.keepPitch === false ? null : new Stretch((l, rr, at, m) => reader.read(l, rr, at / RATE, m, 1, RATE), c.speed) }));
        }
        r.lastUsed = turn;
        const { reader, stretch } = r;
        jobs.push((async () => {
          const l = new Float32Array(to - from), rr = new Float32Array(to - from);
          const t = (start + from) / RATE - c.start / p.fps;
          if (!(await (stretch ? stretch.read(l, rr, Math.round(t * RATE), l.length, c.in * RATE) : reader.read(l, rr, c.in + t * c.speed, l.length, c.speed, RATE)))) return;
          let g = gainAt(p, c, ((start + from) / RATE) * p.fps, win, wout);
          for (let k = 0; k < l.length; k += BLOCK) {
            const e = Math.min(l.length, k + BLOCK), h = gainAt(p, c, ((start + from + e) / RATE) * p.fps, win, wout), d = (h - g) / (e - k);
            for (let j = k; j < e; j++, g += d) { L[from + j] += l[j] * g; R[from + j] += rr[j] * g; }
            g = h;
          }
        })().catch(() => {}));
      });
    }
    await Promise.all(jobs);
    for (const [id, r] of this.readers) if (turn - r.lastUsed > 4) { r.reader.close(); this.readers.delete(id); }
    for (const b of [L, R]) for (let i = 0; i < n; i++) { const x = b[i], a = Math.abs(x); if (a > 0.9) b[i] = Math.sign(x) * (0.9 + 0.1 * Math.tanh((a - 0.9) * 5)); }
    return [L, R];
  }
  reset() { for (const r of this.readers.values()) r.reader.close(); this.readers.clear(); }
}
