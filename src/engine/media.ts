import { ALL_FORMATS, AudioSampleSink, BlobSource, EncodedPacketSink, Input, VideoSampleSink, type InputAudioTrack, type InputVideoTrack, type VideoSample } from 'mediabunny';
import { frameOn, movingFrames } from '../core/moving.ts';

export interface Opened { video: InputVideoTrack | null; audio: InputAudioTrack | null; input: Input }
/** A small copy of a frame that was passed on the way to another one, for dragging the playhead. */
export interface Small { t: number; image: ImageBitmap; w: number; h: number }
export const GLANCE = { side: 400, most: 120 };
const SMALL = { side: 480, apart: 0.09, most: 60 }, LARGEST_PICTURE = 4096;

/** Files by media id. Each file is opened once; every clip gets its own decoder on top. */
export class MediaPool {
  files = new Map<string, Blob>();
  private opened = new Map<string, Promise<Opened>>();
  private images = new Map<string, Promise<ImageBitmap>>();
  private moving = new Map<string, Promise<MovingPicture | null>>();
  /** Pictures passed on the way, and pictures of the whole video made once in the background. Together about 80 MB at most. */
  private smalls = new Map<string, Small[]>();
  private glances = new Map<string, Small[]>();

  /** The same files, opened separately. An export gets its own copy, so opening another project cannot take its files away. */
  copy() { const p = new MediaPool(); p.files = new Map(this.files); return p; }
  close() { for (const id of [...this.files.keys()]) this.drop(id); }
  set(id: string, file: Blob) { if (this.files.get(id) === file) return; this.drop(id); this.files.set(id, file); }
  drop(id: string) {
    this.files.delete(id);
    this.opened.get(id)?.then(o => o.input.dispose()).catch(() => {}); this.opened.delete(id);
    this.images.get(id)?.then(b => b.close()).catch(() => {}); this.images.delete(id);
    this.moving.get(id)?.then(m => m?.close()).catch(() => {}); this.moving.delete(id);
    for (const m of [this.smalls, this.glances]) { m.get(id)?.forEach(s => s.image.close()); m.delete(id); }
  }
  small(id: string, t: number, within: number): Small | null { let best: Small | null = null; for (const m of [this.smalls, this.glances]) for (const s of m.get(id) ?? []) if (Math.abs(s.t - t) <= within && (!best || Math.abs(s.t - t) < Math.abs(best.t - t))) best = s; return best; }
  glance(id: string, list: Small[]) {
    if (!this.files.has(id)) return list.forEach(s => s.image.close()); this.glances.get(id)?.forEach(s => s.image.close()); this.glances.set(id, list);
    for (;;) { let total = 0, fullest: Small[] = [], key = ''; for (const [k, l] of this.glances) { total += l.length; if (l.length > fullest.length) { fullest = l; key = k; } } if (total <= GLANCE.most * 1.5 || fullest.length < 8) return; this.glances.set(key, fullest.filter((s, i) => i % 2 === 0 || void s.image.close())); }
  }
  keep(id: string, s: VideoSample) {
    if (!this.files.has(id) || this.small(id, s.timestamp, SMALL.apart)) return;
    const k = Math.min(1, SMALL.side / Math.max(s.displayWidth, s.displayHeight)), c = new OffscreenCanvas(Math.max(1, Math.round(s.displayWidth * k)), Math.max(1, Math.round(s.displayHeight * k))); s.draw(c.getContext('2d')!, 0, 0, c.width, c.height);
    const list = this.smalls.get(id) ?? []; list.push({ t: s.timestamp, image: c.transferToImageBitmap(), w: s.displayWidth, h: s.displayHeight }); this.smalls.set(id, list);
    let total = 0; for (const l of this.smalls.values()) total += l.length; if (total <= SMALL.most) return;
    const fullest = [...this.smalls.values()].reduce((a, b) => (b.length > a.length ? b : a)), far = fullest.reduce((a, b, i) => (Math.abs(b.t - s.timestamp) > Math.abs(fullest[a].t - s.timestamp) ? i : a), 0); fullest.splice(far, 1)[0].image.close();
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
    if (!b) { const f = this.files.get(id); if (!f) return Promise.reject(new Error('The image file is missing')); b = readPicture(f); this.images.set(id, b); b.catch(() => this.images.delete(id)); }
    return b;
  }
  /** Null when the picture stands still, or when this browser can only show how it starts. */
  movie(id: string): Promise<MovingPicture | null> {
    let m = this.moving.get(id);
    if (!m) { const f = this.files.get(id); if (!f) return Promise.reject(new Error('The image file is missing')); m = readMoving(f).catch(() => null); this.moving.set(id, m); }
    return m;
  }
}
/** Graphics cards refuse very large pictures, and a photo of 50 megapixels fills 200 MB. No video needs that much. */
export async function readPicture(f: Blob): Promise<ImageBitmap> {
  const b = await createImageBitmap(f), k = LARGEST_PICTURE / Math.max(b.width, b.height); if (k >= 1) return b;
  try { return await createImageBitmap(b, { resizeWidth: Math.round(b.width * k), resizeHeight: Math.round(b.height * k), resizeQuality: 'high' }); } finally { b.close(); }
}
/** A GIF, WebP or PNG that moves. The frame that is on stays decoded, because a video shows it several times. */
export class MovingPicture {
  private on: { n: number; image: VideoFrame } | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private decoder: ImageDecoder;
  private times: number[];
  constructor(decoder: ImageDecoder, times: number[]) { this.decoder = decoder; this.times = times; }
  /** Seconds until it starts again. */
  get round() { return this.times.reduce((a, b) => a + b, 0); }
  /** The frame at `t` seconds. Close it after use. */
  at(t: number): Promise<{ image: VideoFrame; n: number }> {
    const n = frameOn(this.times, t), r = this.chain.then(async () => {
      if (this.on?.n !== n) { const { image } = await this.decoder.decode({ frameIndex: n }); this.on?.image.close(); this.on = { n, image }; }
      return { image: this.on.image.clone(), n };
    }); this.chain = r.catch(() => {}); return r;
  }
  close() { this.chain = this.chain.then(() => { this.on?.image.close(); this.on = null; this.decoder.close(); }).catch(() => {}); }
}
export async function readMoving(f: Blob): Promise<MovingPicture | null> {
  // The first bytes tell photos from the kinds that can move, so a large photo is not read twice.
  if (typeof ImageDecoder === 'undefined' || !/^(GIF8|RIFF|.PNG)/s.test(await f.slice(0, 4).text())) return null;
  const data = await f.arrayBuffer(), m = movingFrames(new Uint8Array(data)); if (!m || !(await ImageDecoder.isTypeSupported(m.type))) return null;
  const d = new ImageDecoder({ data, type: m.type, preferAnimation: true });
  try { await Promise.all([d.tracks.ready, d.completed]); const n = d.tracks.selectedTrack?.frameCount ?? 0; if (n > 1) return new MovingPicture(d, m.times.slice(0, n)); } catch { /* shown as it starts */ }
  d.close(); return null;
}
/** Browsers cannot read these themselves. Each reader is fetched the first time a file needs it. */
const extra: Record<string, () => Promise<unknown>> = { prores: async () => (await import('@mediabunny/prores')).registerProresDecoder(), ac3: async () => (await import('@mediabunny/ac3')).registerAc3Decoder() }, added = new Map<string, Promise<unknown>>();
async function learn(codec: string | null | undefined) { const key = codec === 'eac3' ? 'ac3' : codec ?? ''; if (!extra[key]) return; let p = added.get(key); if (!p) { p = extra[key](); added.set(key, p); p.catch(() => added.delete(key)); } await p.catch(() => {}); }
export async function openFile(f: Blob): Promise<Opened> {
  const input = new Input({ source: new BlobSource(f), formats: ALL_FORMATS });
  const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
  await Promise.all([learn(video?.codec), learn(audio?.codec)]);
  return { input, video, audio };
}

/** While the playhead is dragged, a picture close by now is worth more than the exact one later. */
export interface Hurry { /** A small copy will do when it is at most this many seconds off. */ quick: number; /** Stop decoding and show what there is. */ late: () => boolean }
export type Shown = { t: number; exact: boolean } & ({ sample: VideoSample } | { small: Small });

/** Frames of one clip. Moving forward decodes on; jumping starts a new decode from the nearest key frame. */
export class VideoReader {
  private it: AsyncGenerator<VideoSample, void, unknown> | null = null;
  private cur: VideoSample | null = null;
  private next: VideoSample | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private sink: Promise<VideoSampleSink | null>;
  private keys: EncodedPacketSink | null = null;
  private first = 0;
  private pool: MediaPool;
  readonly id: string;
  lastUsed = 0;
  constructor(pool: MediaPool, mediaId: string) {
    this.pool = pool; this.id = mediaId;
    this.sink = pool.open(mediaId).then(async o => {
      if (!o.video || !(await o.video.canDecode())) return null;
      this.first = await o.video.getFirstTimestamp(); this.keys = new EncodedPacketSink(o.video);
      return new VideoSampleSink(o.video);
    });
    this.sink.catch(() => {});
  }
  at(t: number, hurry?: Hurry): Promise<Shown | null> { const r = this.chain.then(() => this.read(t, hurry)); this.chain = r.catch(() => {}); return r; }
  private async pull(): Promise<VideoSample | null> { const r = await this.it!.next(); return r.done ? null : r.value; }
  private async read(time: number, hurry?: Hurry): Promise<Shown | null> {
    const sink = await this.sink; if (!sink) return null;
    const t = Math.max(time, this.first) + 1e-4, ready = () => !!this.cur && this.cur.timestamp <= t && (!this.next || this.next.timestamp > t);
    if (!ready()) {
      const near = hurry?.quick ? this.pool.small(this.id, t, hurry.quick) : null; if (near) return { small: near, t: near.t, exact: false };
      // Going on is never slower than starting again, as long as there is no key frame in between.
      const key = this.cur && t >= this.cur.timestamp && t - this.cur.timestamp < 1.5 ? -1 : (await this.keys!.getKeyPacket(t, { metadataOnly: true }))?.timestamp ?? this.first;
      if (!this.cur || t < this.cur.timestamp || key > this.cur.timestamp) {
        await this.reset(); this.it = sink.samples(hurry ? key : t); this.cur = await this.pull(); if (hurry && this.cur) this.pool.keep(this.id, this.cur); this.next = this.cur ? await this.pull() : null;
      }
      while (this.next && this.next.timestamp <= t) {
        this.cur?.close(); this.cur = this.next; this.next = null; if (hurry) this.pool.keep(this.id, this.cur); this.next = await this.pull();
        if (hurry?.late()) break;
      }
    }
    if (!this.cur) return null;
    if (!ready()) { const near = this.pool.small(this.id, t, Math.abs(t - this.cur.timestamp)); if (near) return { small: near, t: near.t, exact: false }; return { sample: this.cur, t: this.cur.timestamp, exact: false }; }
    return { sample: this.cur, t: this.cur.timestamp, exact: true };
  }
  private async reset() { this.cur?.close(); this.next?.close(); this.cur = this.next = null; const it = this.it; this.it = null; await it?.return(); }
  close() { this.chain = this.chain.then(() => this.reset()).catch(() => {}); }
}

/** A stretch of sound: the sample it begins at, and both sides. */
export interface Piece { at: number; l: Float32Array; r: Float32Array }
/** Where sound comes from: a file, or something that changes it on the way. */
export interface Tap { rate: number; pieces: (from: number) => AsyncGenerator<Piece, void, unknown> }
async function* decoded(track: InputAudioTrack, from: number): AsyncGenerator<Piece, void, unknown> {
  for await (const a of new AudioSampleSink(track).samples(from)) {
    const n = a.numberOfFrames, ch: Float32Array<ArrayBuffer>[] = [];
    for (let c = 0; c < Math.min(6, a.numberOfChannels); c++) { const b = new Float32Array(n); a.copyTo(b, { planeIndex: c, format: 'f32-planar' }); ch.push(b); }
    const at = Math.round(a.timestamp * track.sampleRate); a.close();
    if (ch.length > 2) for (let i = 0; i < n; i++) { const mid = (ch[2][i] ?? 0) * 0.707; ch[0][i] += mid + (ch[4]?.[i] ?? 0) * 0.707; ch[1][i] += mid + (ch[5]?.[i] ?? 0) * 0.707; }
    yield { at, l: ch[0], r: ch[1] ?? ch[0] };
  }
}

/** Sound of one clip at any speed, read forward in small pieces. */
export class AudioReader {
  private it: AsyncGenerator<Piece, void, unknown> | null = null;
  private l = new Float32Array(0);
  private r = new Float32Array(0);
  private base = 0;
  private len = 0;
  private ended = false;
  private src: Promise<Tap | null>;
  constructor(pool: MediaPool, mediaId: string, tap?: Tap) {
    this.src = tap ? Promise.resolve(tap) : pool.open(mediaId).then(async ({ audio }) => (audio && (await audio.canDecode()) ? { rate: audio.sampleRate, pieces: from => decoded(audio, from) } : null));
    this.src.catch(() => {});
  }
  private push(l: Float32Array, r: Float32Array, at: number) {
    const end = at + l.length - this.base;
    if (end <= 0) return;
    if (end > this.l.length) { const size = Math.max(end, this.l.length * 2, 65536); for (const k of ['l', 'r'] as const) { const b = new Float32Array(size); b.set(this[k].subarray(0, this.len)); this[k] = b; } }
    const off = at - this.base, skip = Math.max(0, -off);
    this.l.set(l.subarray(skip), off + skip); this.r.set(r.subarray(skip), off + skip); this.len = Math.max(this.len, end);
  }
  private async ensure(from: number, to: number, src: Tap) {
    if (!this.it || from < this.base || from > this.base + this.len + src.rate * 2) {
      await this.it?.return(); this.base = from; this.len = 0; this.ended = false; this.l.fill(0); this.r.fill(0);
      this.it = src.pieces(Math.max(0, from / src.rate));
    } else if (from - this.base > src.rate) {
      const cut = Math.min(from - this.base, this.len);
      this.l.copyWithin(0, cut, this.len); this.r.copyWithin(0, cut, this.len); this.l.fill(0, this.len - cut); this.r.fill(0, this.len - cut); this.base += cut; this.len -= cut;
    }
    while (!this.ended && this.base + this.len < to) {
      const s = await this.it.next(); if (s.done) { this.ended = true; break; }
      this.push(s.value.l, s.value.r, s.value.at);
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
