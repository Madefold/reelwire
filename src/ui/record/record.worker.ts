import { AudioSample, AudioSampleSource, MkvOutputFormat, Output, StreamTarget, VideoSample, VideoSampleSource, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec } from 'mediabunny';
import { videoBits } from '../../engine/sizes.ts';
import { Clock, Offset, Places, Tape } from './pace.ts';

/** One file of a recording. The streams come straight from the browser, so no picture passes through the page. */
export interface Reel { id: string; picture?: { stream: ReadableStream<VideoFrame>; still: boolean }; sound?: { stream: ReadableStream<AudioData>; rate: number; channels: number } }
/** `sound` and `picture` say what is really in the file. */
export interface Made { id: string; seconds: number; bytes: number; picture: boolean; sound: boolean }

const FPS = 30, now = () => performance.timeOrigin + performance.now(), clock = new Clock(), post = (m: unknown) => (self as unknown as Worker).postMessage(m);
const failed = (e: unknown) => { const x = e as Error; post({ ev: 'failed', message: x.name === 'QuotaExceededError' ? 'There is no space left for the recording.' : x.message }); };
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** A file that is written while the recording goes on. What was written stays, whatever happens to the page. */
async function draft(id: string) {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('media', { create: true }), file = await (await dir.getFileHandle(id, { create: true })).createSyncAccessHandle(); let bytes = 0;
  const target = new StreamTarget(new WritableStream({ write({ data, position }) { file.write(data as Uint8Array<ArrayBuffer>, { at: position }); bytes = Math.max(bytes, position + data.byteLength); } }));
  return { target, size: () => bytes, keep: () => file.flush(), async close(drop: boolean) { try { file.flush(); } catch { /* the disk is full */ } file.close(); if (drop) await dir.removeEntry(id).catch(() => {}); } };
}

class Take {
  readonly id: string;
  private film: { source: VideoSampleSource; places: Places; waiting: number; count: number } | null = null;
  private tape: { source: AudioSampleSource; tape: Tape; channels: number; count: number } | null = null;
  private heard = new Offset();
  private last: VideoFrame | null = null;
  private seen: () => void = () => {};
  private readers: ReadableStreamDefaultReader<unknown>[] = [];
  private out!: Output;
  private file!: Awaited<ReturnType<typeof draft>>;
  private r: Reel;
  constructor(r: Reel) { this.r = r; this.id = r.id; }

  /** Everything is ready before the countdown ends, so the first second is not lost. */
  async open() {
    const { picture, sound } = this.r, first = new Promise<void>(ok => { this.seen = ok; });
    if (picture) void this.watch(picture.stream); if (sound) void this.hear(sound.stream);
    this.file = await draft(this.id); this.out = new Output({ format: new MkvOutputFormat({ appendOnly: false }), target: this.file.target });
    if (picture) {
      // Its size is only known for sure once a picture is there.
      await Promise.race([first, new Promise(r => setTimeout(r, 4000))]); if (!this.last) throw new Error('No picture came. Choose another camera or window.');
      const w = this.last.displayWidth, h = this.last.displayHeight, width = even(w), height = even(h), bitrate = Math.max(2.5e6, videoBits(width, height, FPS, picture.still ? 'good' : 'best'));
      const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8', 'av1'], { width, height, bitrate }); if (!codec) throw new Error('This browser cannot record video at this size.');
      // A window can change its size at any time. The video keeps the size it began with.
      const source = new VideoSampleSource({ codec, bitrate, keyFrameInterval: 2, latencyMode: 'realtime', contentHint: picture.still ? 'detail' : 'motion', sizeChangeBehavior: 'contain', ...(width !== w || height !== h ? { transform: { width, height } } : {}) });
      this.film = { source, places: new Places(FPS), waiting: 0, count: 0 }; this.out.addVideoTrack(source, { frameRate: FPS });
    }
    if (sound) {
      const numberOfChannels = Math.min(2, sound.channels), bitrate = numberOfChannels > 1 ? 192000 : 128000, codec = await getFirstEncodableAudioCodec(['opus', 'aac'], { numberOfChannels, sampleRate: sound.rate, bitrate }); if (!codec) throw new Error('This browser cannot record sound.');
      const source = new AudioSampleSource({ codec, bitrate }); this.tape = { source, tape: new Tape(sound.rate), channels: numberOfChannels, count: 0 }; this.out.addAudioTrack(source);
    }
    await this.out.start();
  }
  private async watch(stream: ReadableStream<VideoFrame>) {
    const reader = stream.getReader(); this.readers.push(reader);
    for (;;) {
      const { done, value: v } = await reader.read().catch(() => ({ done: true, value: undefined })); if (done || !v) return; const t = clock.at(now());
      if (t !== null && this.film) { const { repeat, use } = this.film.places.take(t); this.fill(repeat); this.last?.close(); this.last = v; if (use) this.fill(1); } else { this.last?.close(); this.last = v; }
      this.seen();
    }
  }
  /** Puts the newest picture on the next places. */
  private fill(n: number) {
    const f = this.film; if (!f || !this.last) return;
    for (; n > 0; n--) {
      const at = f.places.next++; if (f.waiting > 8) continue; // The computer is too slow right now. The picture before stays a little longer.
      const v = new VideoSample(new VideoFrame(this.last, { timestamp: Math.round((at * 1e6) / FPS), duration: Math.round(1e6 / FPS) }), { timestamp: at / FPS, duration: 1 / FPS });
      f.waiting++; f.count++; f.source.add(v).catch(failed).finally(() => { f.waiting--; v.close(); });
    }
  }
  private async hear(stream: ReadableStream<AudioData>) {
    const reader = stream.getReader(); this.readers.push(reader); let buf = new Float32Array(0);
    for (;;) {
      const { done, value: d } = await reader.read().catch(() => ({ done: true, value: undefined })); if (done || !d) return;
      // When it was heard, not when it arrived: a busy moment here must not become a gap there.
      const long = (d.numberOfFrames / d.sampleRate) * 1000, from = this.heard.at(d.timestamp / 1000 + long, now()) - long, a = this.tape, t = a && clock.at(from);
      if (!a || t === null || t === undefined) { d.close(); continue; }
      const { rate } = a.tape, n = Math.round((d.numberOfFrames / d.sampleRate) * rate), out = new Float32Array(n * a.channels); if (buf.length < d.numberOfFrames) buf = new Float32Array(d.numberOfFrames); let top = 0;
      for (let c = 0; c < a.channels; c++) {
        d.copyTo(buf, { planeIndex: Math.min(c, d.numberOfChannels - 1), format: 'f32-planar' });
        // Another device took over with another rate. This is rare, and good enough for it.
        if (n === d.numberOfFrames) out.set(buf.subarray(0, n), c * n); else for (let i = 0; i < n; i++) out[c * n + i] = buf[Math.min(d.numberOfFrames - 1, Math.round((i * d.numberOfFrames) / n))];
      }
      d.close(); for (const v of out) if (v > top) top = v; else if (-v > top) top = -v;
      const { pad, skip } = a.tape.fit(t, top < 0.01); this.lay(null, pad); if (skip >= n) continue; if (top > 0) a.count++;
      this.lay(skip ? Float32Array.from({ length: (n - skip) * a.channels }, (_, i) => out[Math.floor(i / (n - skip)) * n + skip + (i % (n - skip))]) : out, n - skip);
    }
  }
  /** Adds sound, or silence. */
  private lay(data: Float32Array | null, n: number) {
    const a = this.tape; if (!a) return;
    for (let left = n; left > 0;) { const k = data ? n : Math.min(left, a.tape.rate); const s = new AudioSample({ data: data ?? new Float32Array(k * a.channels), format: 'f32-planar', numberOfChannels: a.channels, sampleRate: a.tape.rate, timestamp: a.tape.length / a.tape.rate }); a.source.add(s).catch(failed).finally(() => s.close()); a.tape.length += k; left -= k; }
  }
  tick(t: number) { if (this.film) this.fill(this.film.places.late(t)); if (this.tape) this.lay(null, this.tape.tape.late(t)); }
  keep() { this.file.keep(); }
  async close(t: number, keep: boolean): Promise<Made> {
    if (keep) { if (this.film) this.fill(this.film.places.rest(t)); if (this.tape) this.lay(null, this.tape.tape.rest(t)); }
    for (const r of this.readers) void r.cancel().catch(() => {}); this.last?.close(); this.last = null; const picture = !!this.film?.count, sound = !!this.tape?.count, good = keep && (picture || sound);
    // Without an index the file can still be read, only more slowly. That is better than nothing on a full disk.
    if (good) await this.out.finalize().catch(failed); else await this.out?.cancel().catch(() => {}); await this.file?.close(!good);
    return { id: this.id, seconds: t, bytes: this.file?.size() ?? 0, picture, sound };
  }
}

let takes: Take[] = [], beat: ReturnType<typeof setInterval> | undefined, seen = 0, beats = 0;
function watch() {
  // A computer that slept did not record, so that time does not count.
  const t = now(); if (clock.on && t - seen > 3000) { clock.hold(seen); clock.go(t); } seen = t; if (!clock.on) return;
  for (const x of takes) x.tick(clock.length(t)); if (++beats % 180 === 0) for (const x of takes) x.keep();
}
const api = {
  async open(reels: Reel[]) { takes = reels.map(r => new Take(r)); await Promise.all(takes.map(t => t.open())); },
  /** Begins or goes on, at a moment on the wall. */
  async go(at: number) { clock.go(at); seen = now(); beat ??= setInterval(watch, 1000 / 60); },
  async hold(at: number) { clock.hold(at); },
  /** Sound is on its way for a moment after it was heard, so the end waits for it. */
  async stop(keep: boolean, at: number): Promise<Made[]> { clock.hold(at); if (keep) await new Promise(r => setTimeout(r, 120)); clearInterval(beat); return Promise.all(takes.map(t => t.close(clock.length(now()), keep))); },
};
export type RecordApi = typeof api;
self.onmessage = async (e: MessageEvent<{ id: number; m: keyof RecordApi; a: unknown[] }>) => { const { id, m, a } = e.data; try { post({ id, r: await (api[m] as (...x: unknown[]) => Promise<unknown>)(...a) }); } catch (x) { post({ id, e: (x as Error).message ?? String(x) }); } };
