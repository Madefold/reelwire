import { evaluate, evaluateLayer, transitionWindow, type Item } from '../core/evaluate.ts';
import { clipEnd, type Clip, type Project } from '../core/types.ts';
import { Compositor, type Source } from './compositor.ts';
import { MediaPool, VideoReader } from './media.ts';
import { rasterText } from './text.ts';

/** Project + frame number in, picture out. Fetches what each layer needs, then draws in one go. */
export class Renderer {
  readonly comp: Compositor;
  private readers = new Map<string, VideoReader>();
  private turn = 0;
  private pool: MediaPool;
  constructor(canvas: OffscreenCanvas, pool: MediaPool) { this.comp = new Compositor(canvas); this.pool = pool; }

  private reader(c: Clip) { let r = this.readers.get(c.id); if (!r) this.readers.set(c.id, (r = new VideoReader(this.pool, c.mediaId!))); r.lastUsed = this.turn; return r; }

  async render(p: Project, frame: number, items: Item[] = evaluate(p, frame)): Promise<void> {
    this.turn++;
    const sources = new Map<string, Source>(), W = this.comp.canvas.width, H = this.comp.canvas.height, open: { close(): void }[] = [];
    const layers = items.flatMap(i => (i.kind === 'layer' ? [i.layer] : i.from ? [i.from, i.to] : [i.to]));
    await Promise.all(layers.map(async L => {
      const c = L.clip;
      try {
        if (c.type === 'video') {
          const s = await this.reader(c).at(L.sourceTime); if (!s) return;
          const f = s.toVideoFrame(); open.push(f);
          const quarter = s.rotation % 180 !== 0;
          sources.set(c.id, { image: f, w: s.displayWidth || (quarter ? f.displayHeight : f.displayWidth), h: s.displayHeight || (quarter ? f.displayWidth : f.displayHeight), rotation: s.rotation, key: `${c.mediaId}@${s.timestamp}`, kind: 'video' });
        } else if (c.type === 'image') {
          const b = await this.pool.image(c.mediaId!); sources.set(c.id, { image: b, w: b.width, h: b.height, key: c.mediaId!, kind: 'image' });
        } else if (c.type === 'text') {
          const biggest = Math.max(1, c.scale, ...(c.keyframes.scale?.map(k => k.v) ?? [])), r = rasterText(c, L.t, L.reveal, W, H, Math.min(3, biggest));
          sources.set(c.id, { image: r.canvas, w: r.w, h: r.h, key: r.key, kind: 'canvas' });
        }
      } catch { /* a missing or broken file leaves a hole, not a crash */ }
    }));
    try { this.comp.render(p, items, sources); } finally { for (const f of open) f.close(); }
    for (const [id, r] of this.readers) if (this.turn - r.lastUsed > 45) { r.close(); this.readers.delete(id); }
  }

  /** Starts decoders for clips that are about to appear, so cuts do not stutter. */
  prime(p: Project, frame: number, ahead: number) {
    for (const t of p.tracks) if (t.kind === 'visual' && !t.hidden) t.clips.forEach((c, i) => {
      if (c.type !== 'video') return;
      const w = transitionWindow(p, t.clips[i - 1], c), a = w ? w[0] : c.start;
      if (a > frame && a <= frame + ahead && clipEnd(c) > frame) { const known = this.readers.has(c.id), r = this.reader(c); if (!known) void r.at(evaluateLayer(p, c, a).sourceTime).catch(() => {}); }
    });
  }
  reset() { for (const r of this.readers.values()) r.close(); this.readers.clear(); }
}
