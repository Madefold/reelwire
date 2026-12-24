import { evaluate, evaluateLayer, transitionWindow, type Item } from '../core/evaluate.ts';
import { clipEnd, type Clip, type Project } from '../core/types.ts';
import { Compositor, type Source } from './compositor.ts';
import { MediaPool, VideoReader, type Hurry } from './media.ts';
import { rasterText } from './text.ts';

/** Project + frame number in, picture out. Fetches what each layer needs, then draws in one go. */
export class Renderer {
  readonly comp: Compositor;
  private readers = new Map<string, VideoReader>();
  private turn = 0;
  private pool: MediaPool;
  constructor(canvas: OffscreenCanvas, pool: MediaPool) { this.comp = new Compositor(canvas); this.pool = pool; }

  private reader(c: Clip) { let r = this.readers.get(c.id); if (r && r.id !== c.mediaId) { r.close(); r = undefined; } if (!r) this.readers.set(c.id, (r = new VideoReader(this.pool, c.mediaId!))); r.lastUsed = this.turn; return r; }

  /** With `hurry` the picture may be a little off or not drawn at all: `near` says how many seconds off is still worth showing. */
  async render(p: Project, frame: number, hurry?: Hurry & { near: (off: number) => boolean }): Promise<{ exact: boolean; drawn: boolean }> {
    this.turn++; const items: Item[] = evaluate(p, frame); let off = 0, exact = true;
    const sources = new Map<string, Source>(), W = this.comp.canvas.width, H = this.comp.canvas.height, open: { close(): void }[] = [];
    const layers = items.flatMap(i => (i.kind === 'layer' ? [i.layer] : i.from ? [i.from, i.to] : [i.to]));
    await Promise.all(layers.map(async L => {
      const c = L.clip;
      try {
        if (c.type === 'video') {
          const got = await this.reader(c).at(L.sourceTime, hurry); if (!got) return;
          if (!got.exact) { exact = false; off = Math.max(off, Math.abs(got.t - L.sourceTime)); }
          if ('small' in got) { const { image, w, h } = got.small; sources.set(c.id, { image, w, h, key: `${c.mediaId}~${got.t}`, kind: 'video' }); return; }
          const s = got.sample, f = s.toVideoFrame(); open.push(f);
          const quarter = s.rotation % 180 !== 0;
          sources.set(c.id, { image: f, w: s.displayWidth || (quarter ? f.displayHeight : f.displayWidth), h: s.displayHeight || (quarter ? f.displayWidth : f.displayHeight), rotation: s.rotation, key: `${c.mediaId}@${s.timestamp}`, kind: 'video' });
        } else if (c.type === 'image') {
          const m = p.media.find(x => x.id === c.mediaId), moving = m?.duration ? await this.pool.movie(c.mediaId!) : null;
          if (moving) { const { image, n } = await moving.at(L.sourceTime); open.push(image); sources.set(c.id, { image, w: m!.width ?? image.displayWidth, h: m!.height ?? image.displayHeight, key: `${c.mediaId}#${n}`, kind: 'image' }); return; }
          const b = await this.pool.image(c.mediaId!); sources.set(c.id, { image: b, w: m?.width ?? b.width, h: m?.height ?? b.height, key: c.mediaId!, kind: 'image' });
        } else if (c.type === 'text') {
          const biggest = Math.max(1, c.scale, ...(c.keyframes.scale?.map(k => k.v) ?? [])), r = rasterText(c, L.t, L.reveal, W, H, Math.min(3, biggest));
          sources.set(c.id, { image: r.canvas, w: r.w, h: r.h, key: r.key, kind: 'canvas' });
        }
      } catch { /* a missing or broken file leaves a hole, not a crash */ }
    }));
    const drawn = exact || !hurry || hurry.near(off);
    try { if (drawn) this.comp.render(p, items, sources); } finally { for (const f of open) f.close(); }
    for (const [id, r] of this.readers) if (this.turn - r.lastUsed > 45) { r.close(); this.readers.delete(id); }
    return { exact, drawn };
  }

  /** Gets clips ready that are about to appear, so cuts do not stutter. */
  prime(p: Project, frame: number, ahead: number) {
    for (const t of p.tracks) if (t.kind === 'visual' && !t.hidden) t.clips.forEach((c, i) => {
      if (c.type !== 'video' && c.type !== 'image') return;
      const w = transitionWindow(p, t.clips[i - 1], c), a = w ? w[0] : c.start;
      if (a <= frame || a > frame + ahead || clipEnd(c) <= frame) return;
      if (c.type === 'image') void (p.media.find(m => m.id === c.mediaId)?.duration ? this.pool.movie(c.mediaId!) : this.pool.image(c.mediaId!)).catch(() => {});
      else { const known = this.readers.has(c.id), r = this.reader(c); if (!known) void r.at(evaluateLayer(p, c, a).sourceTime).catch(() => {}); }
    });
  }
  reset() { for (const r of this.readers.values()) r.close(); this.readers.clear(); }
}
