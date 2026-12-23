import { AudioSample, AudioSampleSource, CanvasSource, Mp4OutputFormat, Output, StreamTarget, WebMOutputFormat, canEncodeAudio, canEncodeVideo, type AudioCodec, type VideoCodec } from 'mediabunny';
import { projectFrames, type Project } from '../core/types.ts';
import { dither } from './dither.ts';
import { MediaPool } from './media.ts';
import { Mixer, RATE } from './mixer.ts';
import { Renderer } from './renderer.ts';

export interface ExportOptions { format: 'mp4' | 'webm'; height?: number; fps?: number; quality?: 'draft' | 'good' | 'best'; from?: number; to?: number; audio?: boolean }
export interface ExportResult { file: string; bytes: number; seconds: number; took: number; width: number; height: number; video: string; audio: string | null }
const BITS = { draft: 0.05, good: 0.1, best: 0.2 };

let aac = false;
/** Workers the AAC encoder has running. One that loops for ever cannot be asked to stop, so it has to be ended from here. */
const encoders = new Set<Worker>();
function watchWorkers() {
  const Plain = self.Worker;
  self.Worker = class extends Plain { constructor(url: string | URL, o?: WorkerOptions) { super(url, o); encoders.add(this); } override terminate() { encoders.delete(this); super.terminate(); } };
}
async function pickAudio(format: string): Promise<AudioCodec> {
  if (format === 'webm') return 'opus';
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

/** Writes straight to disk, one second at a time, so length does not matter for memory. */
async function attempt(p: Project, pool: MediaPool, o: ExportOptions, progress: (done: number) => void, signal: { cancelled: boolean }, level: number): Promise<ExportResult> {
  const t0 = performance.now(), fps = o.fps ?? p.fps, q: Project = p;
  const total = projectFrames(p) / p.fps, from = Math.max(0, o.from ?? 0), to = Math.min(total, o.to ?? total), seconds = to - from;
  if (seconds <= 0) throw new Error('There is nothing on the timeline to export');
  const k = o.height ? o.height / Math.min(p.width, p.height) : 1, even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2), width = even(p.width), height = even(p.height);
  const canvas = new OffscreenCanvas(width, height), renderer = new Renderer(canvas, pool), mixer = new Mixer(pool);
  const bitrate = Math.round(width * height * fps * BITS[o.quality ?? 'good'] * (fps > 40 ? 0.75 : 1)), codecs: VideoCodec[] = o.format === 'webm' ? ['vp9', 'vp8'] : ['avc'];
  let codec: VideoCodec | null = null; for (const c of codecs) if (await canEncodeVideo(c, { width, height, bitrate })) { codec = c; break; }
  if (!codec) throw new Error(`This browser cannot encode ${o.format.toUpperCase()} at ${width}x${height}. Try ${o.format === 'mp4' ? 'WebM' : 'MP4'} or a smaller size.`);
  const frames = Math.max(1, Math.round(seconds * fps)), samples = Math.round((frames / fps) * RATE);
  const sound = o.audio !== false && p.tracks.some(t => !t.muted && t.clips.some(c => c.type === 'audio' || (c.type === 'video' && p.media.find(m => m.id === c.mediaId)?.hasAudio)));
  const need = ((bitrate + (sound ? 192000 : 0)) * seconds) / 8; if ((await room()) < need * 1.1) throw noRoom(need);
  const name = `export-${Date.now().toString(36)}.${o.format}`, dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('exports', { create: true });
  const handle = await dir.getFileHandle(name, { create: true }), file = await handle.createSyncAccessHandle(); let bytes = 0;
  const out = new Output({
    format: o.format === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'reserve' }),
    target: new StreamTarget(new WritableStream({ write(c) { file.write(c.data, { at: c.position }); bytes = Math.max(bytes, c.position + c.data.byteLength); } }), { chunked: true, chunkSize: 4 * 2 ** 20 }),
  });
  let codecA: AudioCodec | null = null; const older = new Set(encoders);
  try {
    const video = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2, latencyMode: 'quality' });
    out.addVideoTrack(video, { frameRate: fps, maximumPacketCount: frames + 8 });
    let audio: AudioSampleSource | null = null;
    if (sound) { codecA = await pickAudio(o.format); audio = new AudioSampleSource({ codec: codecA, bitrate: 192000 }); out.addAudioTrack(audio, { maximumPacketCount: Math.ceil(samples / 960) + 64 }); }
    await out.start();
    let done = 0;
    for (let i = 0; i < frames; i++) {
      if (signal.cancelled) throw new Error('Export cancelled');
      // Sound goes in just ahead of the picture, a second at a time.
      if (audio && done < samples && done / RATE <= i / fps) {
        const n = Math.min(RATE, samples - done), [l, r] = await mixer.mix(q, Math.round(from * RATE) + done, n), data = new Float32Array(n * 2); data.set(l); data.set(r, n); dither(data, done + level, level);
        const s = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: done / RATE }); await answered(audio.add(s), signal); s.close(); done += n;
      }
      const at = (from + i / fps) * p.fps; await renderer.render(q, fps === p.fps ? Math.round(at) : at); renderer.prime(q, at, p.fps);
      if (renderer.comp.gl.isContextLost()) throw new Error('The graphics driver restarted during the export. Export again.');
      await answered(video.add(i / fps, 1 / fps), signal);
      if (i % 5 === 0) progress(i / frames);
    }
    await answered(out.finalize(), signal, 60); file.flush(); file.close();
  } catch (e) { await Promise.race([out.cancel().catch(() => {}), new Promise(r => setTimeout(r, 1500))]); for (const w of [...encoders]) if (!older.has(w)) w.terminate(); try { file.close(); } catch { /* already closed */ } const left = await room(); await dir.removeEntry(name).catch(() => {}); if (e instanceof DOMException && (e.name === 'QuotaExceededError' || left < need - bytes)) throw noRoom(need); throw e; }
  finally { renderer.reset(); mixer.reset(); renderer.comp.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
  progress(1);
  return { file: name, bytes, seconds, took: (performance.now() - t0) / 1000, width, height, video: codec, audio: codecA };
}
