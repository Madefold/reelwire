import { ALL_FORMATS, AudioSampleSink, BlobSource, Input, VideoSampleSink, type InputAudioTrack, type InputVideoTrack, type VideoSample } from 'mediabunny';

export interface Opened { video: InputVideoTrack | null; audio: InputAudioTrack | null; input: Input }

/** Files by media id. Each file is opened once; every clip gets its own decoder on top. */
export class MediaPool {
  files = new Map<string, Blob>();
  private opened = new Map<string, Promise<Opened>>();
  private images = new Map<string, Promise<ImageBitmap>>();

  set(id: string, file: Blob) { if (this.files.get(id) === file) return; this.drop(id); this.files.set(id, file); }
  drop(id: string) {
    this.files.delete(id);
    this.opened.get(id)?.then(o => o.input.dispose()).catch(() => {}); this.opened.delete(id);
    this.images.get(id)?.then(b => b.close()).catch(() => {}); this.images.delete(id);
  }
  open(id: string): Promise<Opened> {
    let o = this.opened.get(id);
    if (!o) {
      const f = this.files.get(id);
      if (!f) return Promise.reject(new Error('The file for this clip is missing'));
      o = openFile(f); this.opened.set(id, o); o.catch(() => this.opened.delete(id));
    }
    return o;
  }
  image(id: string): Promise<ImageBitmap> {
    let b = this.images.get(id);
    if (!b) { const f = this.files.get(id); if (!f) return Promise.reject(new Error('The image file is missing')); b = createImageBitmap(f); this.images.set(id, b); }
    return b;
  }
}
export async function openFile(f: Blob): Promise<Opened> {
  const input = new Input({ source: new BlobSource(f), formats: ALL_FORMATS });
  const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
  return { input, video, audio };
}

/** Frames of one clip. Moving forward decodes on; jumping starts a new decode from the nearest key frame. */
export class VideoReader {
  private it: AsyncGenerator<VideoSample, void, unknown> | null = null;
  private cur: VideoSample | null = null;
  private next: VideoSample | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private sink: Promise<VideoSampleSink | null>;
  private first = 0;
  lastUsed = 0;
  constructor(pool: MediaPool, mediaId: string) {
    this.sink = pool.open(mediaId).then(async o => {
      if (!o.video || !(await o.video.canDecode())) return null;
      this.first = await o.video.getFirstTimestamp();
      return new VideoSampleSink(o.video);
    });
    this.sink.catch(() => {});
  }
  at(t: number): Promise<VideoSample | null> { const r = this.chain.then(() => this.read(t)); this.chain = r.catch(() => {}); return r; }
  private async pull(): Promise<VideoSample | null> { const r = await this.it!.next(); return r.done ? null : r.value; }
  private async read(time: number): Promise<VideoSample | null> {
    const sink = await this.sink; if (!sink) return null;
    const t = Math.max(time, this.first) + 1e-4;
    const ahead = this.cur && t >= this.cur.timestamp && t - this.cur.timestamp < 1.5;
    if (!ahead) {
      await this.reset();
      this.it = sink.samples(t);
      this.cur = await this.pull();
      this.next = this.cur ? await this.pull() : null;
    }
    while (this.next && this.next.timestamp <= t) { this.cur?.close(); this.cur = this.next; this.next = null; this.next = await this.pull(); }
    return this.cur;
  }
  private async reset() { this.cur?.close(); this.next?.close(); this.cur = this.next = null; const it = this.it; this.it = null; await it?.return(); }
  close() { this.chain = this.chain.then(() => this.reset()).catch(() => {}); }
}

/** Sound of one clip at any speed, read forward in small pieces. */
export class AudioReader {
  private it: AsyncGenerator<import('mediabunny').AudioSample, void, unknown> | null = null;
  private l = new Float32Array(0);
  private r = new Float32Array(0);
  private base = 0;
  private len = 0;
  private ended = false;
  private src: Promise<{ sink: AudioSampleSink; rate: number } | null>;
  lastUsed = 0;
  constructor(pool: MediaPool, mediaId: string) {
    this.src = pool.open(mediaId).then(async o => (o.audio && (await o.audio.canDecode()) ? { sink: new AudioSampleSink(o.audio), rate: o.audio.sampleRate } : null));
    this.src.catch(() => {});
  }
  private push(l: Float32Array, r: Float32Array, at: number) {
    const end = at + l.length - this.base;
    if (end <= 0) return;
    if (end > this.l.length) { const size = Math.max(end, this.l.length * 2, 65536); for (const k of ['l', 'r'] as const) { const b = new Float32Array(size); b.set(this[k].subarray(0, this.len)); this[k] = b; } }
    const off = at - this.base, skip = Math.max(0, -off);
    this.l.set(l.subarray(skip), off + skip); this.r.set(r.subarray(skip), off + skip); this.len = Math.max(this.len, end);
  }
  private async ensure(from: number, to: number, src: { sink: AudioSampleSink; rate: number }) {
    if (!this.it || from < this.base || from > this.base + this.len + src.rate * 2) {
      await this.it?.return(); this.base = from; this.len = 0; this.ended = false; this.l.fill(0); this.r.fill(0);
      this.it = src.sink.samples(Math.max(0, from / src.rate));
    } else if (from - this.base > src.rate) {
      const cut = Math.min(from - this.base, this.len);
      this.l.copyWithin(0, cut, this.len); this.r.copyWithin(0, cut, this.len); this.l.fill(0, this.len - cut); this.r.fill(0, this.len - cut); this.base += cut; this.len -= cut;
    }
    while (!this.ended && this.base + this.len < to) {
      const s = await this.it.next(); if (s.done) { this.ended = true; break; }
      const a = s.value, n = a.numberOfFrames, ch: Float32Array<ArrayBuffer>[] = [];
      for (let c = 0; c < Math.min(6, a.numberOfChannels); c++) { const b = new Float32Array(n); a.copyTo(b, { planeIndex: c, format: 'f32-planar' }); ch.push(b); }
      const at = Math.round(a.timestamp * src.rate); a.close();
      if (ch.length > 2) for (let i = 0; i < n; i++) { const mid = (ch[2][i] ?? 0) * 0.707; ch[0][i] += mid + (ch[4]?.[i] ?? 0) * 0.707; ch[1][i] += mid + (ch[5]?.[i] ?? 0) * 0.707; }
      this.push(ch[0], ch[1] ?? ch[0], at);
    }
  }
  /** Fills `outL/outR` with `n` samples at `rate`, starting `start` seconds into the source. */
  async read(outL: Float32Array, outR: Float32Array, start: number, n: number, speed: number, rate: number): Promise<boolean> {
    const src = await this.src; if (!src) return false;
    const pos = start * src.rate, step = (speed * src.rate) / rate;
    const lo = Math.max(0, Math.floor(pos) - 1), hi = Math.ceil(pos + n * step) + 3;
    if (hi <= 0) return false;
    await this.ensure(lo, hi, src);
    const { l, r, base, len } = this; const exact = step === 1 && Math.abs(pos - Math.round(pos)) < 1e-3, p0 = Math.round(pos);
    const at = (b: Float32Array, i: number) => (i >= 0 && i < len ? b[i] : 0);
    for (let i = 0; i < n; i++) {
      if (exact) { const k = p0 + i - base; outL[i] = at(l, k); outR[i] = at(r, k); continue; }
      const x = pos + i * step, k = Math.floor(x), f = x - k, j = k - base;
      if (j < -2 || j > len + 1) { outL[i] = outR[i] = 0; continue; }
      outL[i] = hermite(at(l, j - 1), at(l, j), at(l, j + 1), at(l, j + 2), f); outR[i] = hermite(at(r, j - 1), at(r, j), at(r, j + 1), at(r, j + 2), f);
    }
    return true;
  }
  close() { this.it?.return().catch(() => {}); this.it = null; }
}
function hermite(a: number, b: number, c: number, d: number, f: number) {
  const m = (c - a) / 2, k = (d - b) / 2; const c2 = -3 * b + 3 * c - 2 * m - k, c3 = 2 * b - 2 * c + m + k;
  return ((c3 * f + c2) * f + m) * f + b;
}
