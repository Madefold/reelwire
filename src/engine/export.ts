import { AudioSample, AudioSampleSource, CanvasSource, Mp4OutputFormat, Output, StreamTarget, WebMOutputFormat, canEncodeAudio, canEncodeVideo, type AudioCodec, type VideoCodec } from 'mediabunny';
import { projectFrames, type Project } from '../core/types.ts';
import { MediaPool } from './media.ts';
import { Mixer, RATE } from './mixer.ts';
import { Renderer } from './renderer.ts';

export interface ExportOptions { format: 'mp4' | 'webm'; height?: number; fps?: number; quality?: 'draft' | 'good' | 'best'; from?: number; to?: number; audio?: boolean }
export interface ExportResult { file: string; bytes: number; seconds: number; took: number; width: number; height: number; video: string; audio: string | null }
const BITS = { draft: 0.05, good: 0.1, best: 0.2 };

let aac = false;
async function pickAudio(format: string): Promise<AudioCodec> {
  if (format === 'webm') return 'opus';
  // Chrome on Linux has no AAC encoder. A silent switch to Opus would make MP4s that many players cannot play.
  if (!aac && !(await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: RATE, bitrate: 192000 }))) { const m = await import('@mediabunny/aac-encoder'); m.registerAacEncoder(); }
  aac = true; return 'aac';
}

/** Writes straight to disk, one second at a time, so length does not matter for memory. */
export async function exportVideo(p: Project, pool: MediaPool, o: ExportOptions, progress: (done: number) => void, signal: { cancelled: boolean }): Promise<ExportResult> {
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
  const name = `export-${Date.now().toString(36)}.${o.format}`, dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('exports', { create: true });
  const handle = await dir.getFileHandle(name, { create: true }), file = await handle.createSyncAccessHandle(); let bytes = 0;
  const out = new Output({
    format: o.format === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'reserve' }),
    target: new StreamTarget(new WritableStream({ write(c) { file.write(c.data, { at: c.position }); bytes = Math.max(bytes, c.position + c.data.byteLength); } }), { chunked: true, chunkSize: 4 * 2 ** 20 }),
  });
  let codecA: AudioCodec | null = null;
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
        const n = Math.min(RATE, samples - done), [l, r] = await mixer.mix(q, Math.round(from * RATE) + done, n), data = new Float32Array(n * 2); data.set(l); data.set(r, n);
        const s = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: done / RATE }); await audio.add(s); s.close(); done += n;
      }
      const at = (from + i / fps) * p.fps; await renderer.render(q, fps === p.fps ? Math.round(at) : at); renderer.prime(q, at, p.fps);
      await video.add(i / fps, 1 / fps);
      if (i % 5 === 0) progress(i / frames);
    }
    await out.finalize(); file.flush(); file.close();
  } catch (e) { await out.cancel().catch(() => {}); try { file.close(); } catch { /* already closed */ } await dir.removeEntry(name).catch(() => {}); throw e; }
  finally { renderer.reset(); mixer.reset(); renderer.comp.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
  progress(1);
  return { file: name, bytes, seconds, took: (performance.now() - t0) / 1000, width, height, video: codec, audio: codecA };
}
