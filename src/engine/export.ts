import { AudioSample, AudioSampleSource, CanvasSource, Mp3OutputFormat, Mp4OutputFormat, Output, StreamTarget, WavOutputFormat, WebMOutputFormat, canEncodeAudio, canEncodeVideo, type AudioCodec, type OutputFormat, type VideoCodec } from 'mediabunny';
import { projectFrames, type Project } from '../core/types.ts';
import { dither } from './dither.ts';
import { MediaPool } from './media.ts';
import { OWN, remover } from './clean/cleaner.ts';
import { Mixer, RATE, cleaned } from './mixer.ts';
import { Renderer } from './renderer.ts';
import { GIF, SOUND_BITS, guessBytes, outputSize, soundOnly, videoBits, type Format, type Quality } from './sizes.ts';

export interface ExportOptions { format: Format; height?: number; fps?: number; quality?: Quality; from?: number; to?: number; audio?: boolean }
/** Width and height are 0 when only the sound was exported. */
export interface ExportResult { file: string; bytes: number; seconds: number; took: number; width: number; height: number; video: string | null; audio: string | null }

let aac = false, mp3 = false;
/** Workers the AAC encoder has running. One that loops for ever cannot be asked to stop, so it has to be ended from here. */
const encoders = new Set<Worker>();
function watchWorkers() {
  const Plain = self.Worker;
  self.Worker = class extends Plain { constructor(url: string | URL, o?: WorkerOptions) { super(url, o); if (o?.name !== OWN) encoders.add(this); } override terminate() { encoders.delete(this); super.terminate(); } };
}
async function pickAudio(format: Format): Promise<AudioCodec> {
  if (format === 'webm') return 'opus'; if (format === 'wav') return 'pcm-s16';
  if (format === 'mp3') { if (!mp3) (await import('@mediabunny/mp3-encoder')).registerMp3Encoder(); mp3 = true; return 'mp3'; }
  // Chrome on Linux has no AAC encoder. A silent switch to Opus would make MP4s that many players cannot play.
  if (!aac && !(await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: RATE, bitrate: 192000 }))) { const m = await import('@mediabunny/aac-encoder'); watchWorkers(); m.registerAacEncoder(); }
  aac = true; return 'aac';
}

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
const noRoom = (need: number) => new Error(`There is not enough free space to save this video. It needs about ${mb(need)}. Free some disk space or delete old projects, then export again.`);
const room = async () => { const e = await navigator.storage.estimate().catch(() => null); return e?.quota !== undefined ? e.quota - (e.usage ?? 0) : Infinity; };

/** An encoder that never answers. Seen with the bundled AAC encoder, which can loop for ever on one short piece of sound. */
class Stalled extends Error {}
/** Waits, but not for ever. Counts seconds instead of reading the clock, so a laptop that slept does not look like a stall. */
function answered<T>(p: Promise<T>, signal: { cancelled: boolean }, limit = 20): Promise<T> {
  let n = 0, timer: ReturnType<typeof setInterval>;
  return Promise.race([p, new Promise<never>((_, no) => { timer = setInterval(() => { if (signal.cancelled) no(new Error('Export cancelled')); else if (++n >= limit) no(new Stalled('The encoder stopped answering')); }, 1000); })]).finally(() => clearInterval(timer));
}
/** Exports, and starts again with slightly different noise if an encoder stalls. */
export async function exportVideo(p: Project, pool: MediaPool, o: ExportOptions, progress: (done: number) => void, signal: { cancelled: boolean }): Promise<ExportResult> {
  for (let level = 1; ; level *= 2) {
    try { return await attempt(p, pool, o, progress, signal, level); }
    catch (e) { if (!(e instanceof Stalled)) throw e; if (level >= 4) throw new Error('The video could not be compressed. Try WebM, or a smaller size.'); }
  }
}

/** A file in private storage that is written piece by piece, so length does not matter for memory. */
async function draft(ext: string, need: number) {
  if ((await room()) < need * 1.1) throw noRoom(need);
  const name = `export-${Date.now().toString(36)}.${ext}`, dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('exports', { create: true }), file = await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle(); let bytes = 0;
  const write = (data: Uint8Array, at = bytes) => { file.write(data as Uint8Array<ArrayBuffer>, { at }); bytes = Math.max(bytes, at + data.byteLength); };
  return {
    name, write, size: () => bytes, target: () => new StreamTarget(new WritableStream({ write(c) { write(c.data, c.position); } }), { chunked: true, chunkSize: 4 * 2 ** 20 }), done() { file.flush(); file.close(); },
    /** Deletes the half-made file and says why it failed, in words that help. */
    async drop(e: unknown) { try { file.close(); } catch { /* already closed */ } const left = await room(); await dir.removeEntry(name).catch(() => {}); return e instanceof DOMException && (e.name === 'QuotaExceededError' || left < need - bytes) ? noRoom(need) : e; },
  };
}
export const heard = (p: Project) => p.tracks.some(t => !t.muted && t.clips.some(c => c.type === 'audio' || (c.type === 'video' && p.media.find(m => m.id === c.mediaId)?.hasAudio)));

/** Writes straight to disk, one second at a time. */
// Some Android encoders support H.264 Main or Baseline but reject High.
async function compatibleAvc(config: { width: number; height: number; bitrate: number }, fps: number) {
  const blocks = Math.ceil(config.width / 16) * Math.ceil(config.height / 16);
  if (blocks > 8192 || blocks * fps > 522240) return;
  const level = blocks <= 3600 && blocks * fps <= 108000 && config.bitrate <= 14000000 ? '1f' : blocks * fps <= 245760 ? '29' : '2a';
  for (const profile of ['4d40', '4200']) {
    const fullCodecString = 'avc1.' + profile + level;
    if (await canEncodeVideo('avc', { ...config, frameRate: fps, fullCodecString })) return fullCodecString;
  }
}

async function attempt(p: Project, pool: MediaPool, o: ExportOptions, progress: (done: number) => void, signal: { cancelled: boolean }, level: number): Promise<ExportResult> {
  const t0 = performance.now(), total = projectFrames(p) / p.fps, from = Math.max(0, o.from ?? 0), to = Math.min(total, o.to ?? total), seconds = to - from, took = () => (performance.now() - t0) / 1000;
  if (seconds <= 0) throw new Error('There is nothing on the timeline to export');
  if (o.format === 'gif') return moving(p, pool, o, from, seconds, progress, signal, took);
  const only = soundOnly(o.format), fps = o.fps ?? p.fps, sound = only || (o.audio !== false && heard(p)); if (only && !heard(p)) throw new Error('There is no sound on the timeline to export'); if (sound && cleaned(p)) await remover.load();
  const { width, height } = only ? { width: 0, height: 0 } : outputSize(p, o.height), bitrate = videoBits(width, height, fps, o.quality), codecs: VideoCodec[] = only ? [] : o.format === 'webm' ? ['vp9', 'vp8'] : ['avc'];
  let codec: VideoCodec | null = null; for (const c of codecs) if (await canEncodeVideo(c, { width, height, bitrate })) { codec = c; break; }
  const fullCodecString = !codec && !only && o.format === 'mp4' ? await compatibleAvc({ width, height, bitrate }, fps) : undefined;
  if (fullCodecString) codec = 'avc';
  if (!codec && !only) throw new Error(`This browser cannot encode ${o.format.toUpperCase()} at ${width}x${height}. Try ${o.format === 'mp4' ? 'WebM' : 'MP4'} or a smaller size.`);
  const frames = Math.max(1, Math.round(seconds * fps)), samples = Math.round((frames / fps) * RATE), file = await draft(o.format, guessBytes(p, { ...o, audio: sound }, seconds));
  const format: OutputFormat = o.format === 'webm' ? new WebMOutputFormat() : o.format === 'mp3' ? new Mp3OutputFormat() : o.format === 'wav' ? new WavOutputFormat({ large: samples * 4 > 4e9 }) : new Mp4OutputFormat({ fastStart: 'reserve' });
  const out = new Output({ format, target: file.target() }), canvas = codec && new OffscreenCanvas(width, height), renderer = canvas && new Renderer(canvas, pool), mixer = new Mixer(pool);
  let codecA: AudioCodec | null = null; const older = new Set(encoders);
  try {
    const video = canvas && new CanvasSource(canvas, { codec: codec!, fullCodecString, bitrate, keyFrameInterval: 2, latencyMode: 'quality' });
    if (video) out.addVideoTrack(video, { frameRate: fps, maximumPacketCount: frames + 8 });
    let audio: AudioSampleSource | null = null;
    if (sound) { codecA = await pickAudio(o.format); audio = new AudioSampleSource({ codec: codecA, ...(o.format === 'wav' ? {} : { bitrate: SOUND_BITS.video }) } as ConstructorParameters<typeof AudioSampleSource>[0]); out.addAudioTrack(audio, { maximumPacketCount: Math.ceil(samples / 960) + 64 }); }
    await out.start();
    let done = 0;
    for (let i = 0; i < frames; i++) {
      if (signal.cancelled) throw new Error('Export cancelled');
      // Sound goes in just ahead of the picture, a second at a time.
      if (audio && done < samples && done / RATE <= i / fps) {
        const n = Math.min(RATE, samples - done), [l, r] = await mixer.mix(p, Math.round(from * RATE) + done, n), data = new Float32Array(n * 2); data.set(l); data.set(r, n); dither(data, done + level, level);
        const s = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: done / RATE }); await answered(audio.add(s), signal); s.close(); done += n;
      }
      if (video && renderer) {
        const at = (from + i / fps) * p.fps; await renderer.render(p, fps === p.fps ? Math.round(at) : at); renderer.prime(p, at, p.fps);
        if (renderer.comp.gl.isContextLost()) throw new Error('The graphics driver restarted during the export. Export again.');
        await answered(video.add(i / fps, 1 / fps), signal);
      }
      if (i % 5 === 0) progress(i / frames);
    }
    await answered(out.finalize(), signal, 60); file.done();
  } catch (e) { await Promise.race([out.cancel().catch(() => {}), new Promise(r => setTimeout(r, 1500))]); for (const w of [...encoders]) if (!older.has(w)) w.terminate(); throw await file.drop(e); }
  finally { free(renderer); mixer.reset(); }
  progress(1);
  return { file: file.name, bytes: file.size(), seconds, took: took(), width, height, video: codec, audio: codecA };
}
const free = (r: Renderer | null) => { r?.reset(); r?.comp.gl.getExtension('WEBGL_lose_context')?.loseContext(); };

/** A GIF: small, without sound, and with at most 256 colours in each picture. */
async function moving(p: Project, pool: MediaPool, o: ExportOptions, from: number, seconds: number, progress: (done: number) => void, signal: { cancelled: boolean }, took: () => number): Promise<ExportResult> {
  const { GIFEncoder, applyPalette, quantize } = await import('gifenc'), { width, height } = outputSize(p, Math.min(o.height ?? GIF.side, 1080)), frames = Math.max(1, Math.round((seconds * 1000) / GIF.hold));
  const file = await draft('gif', guessBytes(p, o, seconds)), renderer = new Renderer(new OffscreenCanvas(width, height), pool), flat = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!, gif = GIFEncoder({ auto: false });
  try {
    gif.writeHeader();
    for (let i = 0; i < frames; i++) {
      if (signal.cancelled) throw new Error('Export cancelled');
      const at = (from + (i * GIF.hold) / 1000) * p.fps; await renderer.render(p, Math.round(at)); renderer.prime(p, at, p.fps); flat.drawImage(renderer.comp.canvas as OffscreenCanvas, 0, 0);
      const { data } = flat.getImageData(0, 0, width, height), palette = quantize(data, 256); gif.writeFrame(applyPalette(data, palette), width, height, { palette, first: i === 0, delay: GIF.hold, repeat: 0 }); file.write(gif.bytes()); gif.reset(); progress(i / frames);
    }
    gif.finish(); file.write(gif.bytes()); file.done();
  } catch (e) { throw await file.drop(e); } finally { free(renderer); }
  progress(1); return { file: file.name, bytes: file.size(), seconds, took: took(), width, height, video: 'gif', audio: null };
}
