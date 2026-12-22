import { AudioSampleSink, EncodedPacketSink, VideoSampleSink } from 'mediabunny';
import { evaluate } from '../core/evaluate.ts';
import { defaultParams } from '../core/ops.ts';
import { projectFrames, type Media, type Project, type ShaderDef } from '../core/types.ts';
import { exportVideo, type ExportOptions } from './export.ts';
import { MediaPool, openFile } from './media.ts';
import { Mixer } from './mixer.ts';
import { Renderer } from './renderer.ts';
import { fontArrived, privateName } from './text.ts';

const pool = new MediaPool(), mixer = new Mixer(pool);
let project: Project | null = null;
let view: Renderer | null = null, side: Renderer | null = null;
const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);

// --- live preview -------------------------------------------------------------------------------------------------
let wanted: number | null = null, drawing = false, playing: { wall: number; frame: number } | null = null, last = -1;
const now = () => performance.timeOrigin + performance.now();
const stats = { drawn: 0, skipped: 0, ms: 0 };

/** Only the newest request matters: while one frame is being made, later requests replace each other. */
async function pump() {
  if (drawing || !view || !project) return;
  drawing = true;
  try { while (wanted !== null) { const f = wanted; wanted = null; const t = performance.now(); await view.render(project, f); stats.ms += performance.now() - t; stats.drawn++; post({ ev: 'frame', frame: f, boxes: playing ? undefined : view.comp.boxes }); } }
  catch (e) { post({ ev: 'error', message: (e as Error).message }); }
  finally { drawing = false; }
}
function tick() {
  if (!playing || !project) return;
  const pos = playing.frame + ((now() - playing.wall) / 1000) * project.fps, f = Math.floor(pos), end = projectFrames(project);
  if (f >= end) { playing = null; wanted = Math.max(0, end - 1); void pump(); post({ ev: 'ended' }); return; }
  if (f !== last && f >= 0) { if (last >= 0 && f > last + 1) stats.skipped += f - last - 1; last = f; wanted = f; view?.prime(project, f, project.fps * 1.2); void pump(); }
  setTimeout(tick, Math.max(1, ((Math.floor(pos) + 1 - pos) / project.fps) * 1000));
}

// --- off-screen work ----------------------------------------------------------------------------------------------
const quiet = () => (side ??= new Renderer(new OffscreenCanvas(640, 360), pool));
const need = () => { if (!project) throw new Error('No project is loaded'); return project; };
let busy: Promise<unknown> = Promise.resolve();
/** Exports, sheets and stills wait for the fonts. The live preview does not; it redraws when they arrive. */
let fontsReady: Promise<unknown> = Promise.resolve();
const inTurn = <T>(fn: () => Promise<T>): Promise<T> => { const r = busy.then(() => fontsReady).then(fn, fn); busy = r.catch(() => {}); return r; };
const cancels = new Map<number, { cancelled: boolean }>();
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

const api = {
  async fonts(list: { family: string; url: string; weight?: string; style?: string }[]) {
    const add = (self as unknown as { fonts: FontFaceSet }).fonts;
    await (fontsReady = Promise.all([...new Set(list.map(f => f.family))].map(async family => {
      const faces = await Promise.allSettled(list.filter(f => f.family === family).map(f => new FontFace(privateName(family), `url(${f.url})`, { weight: f.weight, style: f.style }).load()));
      const ok = faces.flatMap(f => (f.status === 'fulfilled' ? [f.value] : [])); if (!ok.length) return; // a system font stands in
      for (const f of ok) add.add(f); fontArrived(family); if (view && last >= 0 && !playing) { wanted = last; void pump(); }
    })));
  },
  async attach(canvas: OffscreenCanvas) { view = new Renderer(canvas, pool); canvas.addEventListener('webglcontextlost', () => post({ ev: 'lost' })); },
  async resize(w: number, h: number) { view?.comp.resize(w, h); wanted ??= Math.max(0, last); void pump(); },
  async project(p: Project, frame?: number) { project = p; if (frame !== undefined && !playing) { last = frame; wanted = frame; } else if (!playing) wanted = Math.max(0, last); void pump(); },
  async file(id: string, f: Blob | null) { if (f) pool.set(id, f); else pool.drop(id); if (!playing && last >= 0) { wanted = last; void pump(); } },
  async seek(frame: number) { last = frame; wanted = frame; void pump(); },
  async prepare(frame: number) { const p = need(); view?.prime(p, frame - 1, p.fps); if (view) for (const it of evaluate(p, frame)) void it; },
  async go(wall: number, frame: number) { playing = { wall, frame }; last = -1; stats.drawn = stats.skipped = stats.ms = 0; tick(); },
  async stop() { playing = null; mixer.reset(); },
  async stats() { return { ...stats, uploads: view?.comp.uploads ?? 0 }; },
  // Audition an alternate edit without changing the preview or the export project.
  audition: (p: Project, start: number, n: number) => inTurn(async () => {
    const m = new Mixer(pool);
    try { return await m.mix(p, start, n); }
    finally { m.reset(); }
  }),
  async mix(start: number, n: number) { return mixer.mix(need(), start, n); },

  async probe(f: Blob, name: string): Promise<Omit<Media, 'id' | 'stored'>> {
    if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(name)) { const b = await createImageBitmap(f); const r = { name, kind: 'image' as const, duration: 0, width: b.width, height: b.height }; b.close(); return r; }
    let o; try { o = await openFile(f); } catch { throw new Error(`"${name}" is not a video, sound or picture this browser can read`); }
    const { video, audio, input } = o;
    try {
      if (video && !(await video.canDecode())) throw new Error(`"${name}" uses ${video.codec ?? 'a codec'}, which this browser cannot play. Convert it to H.264 MP4 first.`);
      if (!video && !audio) throw new Error(`"${name}" has no picture or sound`);
      if (!video) return { name, kind: 'audio', duration: await audio!.computeDuration() };
      const st = await video.computePacketStats(120), fps = st.averagePacketRate, best = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60].sort((a, b) => Math.abs(a - fps) - Math.abs(b - fps))[0], near = Math.abs(best - fps) < 0.02 * best ? best : fps;
      return { name, kind: 'video', duration: await video.computeDuration(), width: video.displayWidth, height: video.displayHeight, fps: Math.round(near * 1000) / 1000, hasAudio: !!audio && (await audio.canDecode()) };
    } finally { input.dispose(); }
  },
  /** Small pictures for the timeline. `quick` uses the nearest key frames, which is many times faster. */
  async strip(id: string, count: number, height: number, quick = false) {
    const o = await pool.open(id); if (!o.video) return [];
    const sink = new VideoSampleSink(o.video), dur = await o.video.computeDuration(), first = await o.video.getFirstTimestamp(), w = Math.max(1, Math.round((o.video.displayWidth / o.video.displayHeight) * height)), out: ImageBitmap[] = [];
    const c = new OffscreenCanvas(w, height), g = c.getContext('2d')!;
    const times = Array.from({ length: count }, (_, i) => first + ((i + 0.5) / count) * (dur - first));
    if (quick) { const keys = new EncodedPacketSink(o.video); for (let i = 0; i < count; i++) times[i] = (await keys.getKeyPacket(times[i], { metadataOnly: true }))?.timestamp ?? first; }
    for await (const s of sink.samplesAtTimestamps(times)) { if (s) { s.draw(g, 0, 0, w, height); s.close(); } out.push(c.transferToImageBitmap()); }
    return out;
  },
  /** Loudness every 10 ms: peak and RMS pairs. Drives waveforms and silence detection. */
  async levels(id: string) {
    const o = await pool.open(id); if (!o.audio) return new Float32Array(0);
    const rate = o.audio.sampleRate, step = rate / 100, n = Math.ceil((await o.audio.computeDuration()) * 100), out = new Float32Array(n * 2), count = new Float32Array(n); let buf = new Float32Array(0);
    for await (const s of new AudioSampleSink(o.audio).samples()) {
      const len = s.numberOfFrames, at = Math.round(s.timestamp * rate); if (buf.length < len) buf = new Float32Array(len);
      s.copyTo(buf, { planeIndex: 0, format: 'f32-planar' }); s.close();
      for (let i = 0; i < len; i++) { const b = Math.floor((at + i) / step); if (b < 0 || b >= n) continue; const v = buf[i], a = v < 0 ? -v : v; if (a > out[b * 2]) out[b * 2] = a; out[b * 2 + 1] += v * v; count[b]++; }
    }
    for (let b = 0; b < n; b++) out[b * 2 + 1] = count[b] ? Math.sqrt(out[b * 2 + 1] / count[b]) : 0;
    return out;
  },
  /** One picture showing several moments, labelled with their times. */
  sheet: (times: number[], width: number, p: Project = need()) => inTurn(async () => {
    const r = quiet(), cols = times.length <= 1 ? 1 : times.length <= 4 ? 2 : times.length <= 9 ? 3 : 4, w = Math.round(width / cols), h = Math.max(2, Math.round((w * p.height) / p.width)), rows = Math.ceil(times.length / cols);
    r.comp.resize(w, h); const c = new OffscreenCanvas(cols * w, rows * h), g = c.getContext('2d')!; g.font = `600 ${Math.max(11, Math.round(h * 0.06))}px sans-serif`; g.textBaseline = 'bottom';
    for (let i = 0; i < times.length; i++) {
      await r.render(p, Math.round(times[i] * p.fps)); const x = (i % cols) * w, y = Math.floor(i / cols) * h; g.drawImage(r.comp.canvas, x, y);
      const s = `${clock(times[i])}  (${times[i].toFixed(2)}s)`, tw = g.measureText(s).width, th = Math.max(16, h * 0.085); g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(x, y + h - th, tw + 12, th); g.fillStyle = '#fff'; g.fillText(s, x + 6, y + h - th * 0.15);
      if (times.length > 1) { g.strokeStyle = '#444'; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1); }
    }
    return { blob: await c.convertToBlob({ type: 'image/jpeg', quality: 0.82 }), width: c.width, height: c.height };
  }),
  /** Single frames of small projects, used to preview effects and transitions with the real thing. */
  thumbs: (list: { project: Project; frame: number }[], w: number, h: number) => inTurn(async () => {
    const r = quiet(), out: ImageBitmap[] = []; r.comp.resize(w, h);
    // In time order, because going back in a video means decoding from its last key frame again.
    for (const i of list.map((_, i) => i).sort((a, b) => list[a].frame - list[b].frame)) { try { await r.render(list[i].project, list[i].frame); } catch { /* leave the previous picture */ } out[i] = await createImageBitmap(r.comp.canvas); }
    return out;
  }),
  still: (frame: number) => inTurn(async () => { const p = need(), r = quiet(); r.comp.resize(p.width, p.height); await r.render(p, frame); const c = new OffscreenCanvas(p.width, p.height); c.getContext('2d')!.drawImage(r.comp.canvas, 0, 0); return c.convertToBlob({ type: 'image/png' }); }),
  /** RMS loudness of the finished mix, one value every 20 ms. */
  loudness: (from: number, to: number) => inTurn(async () => {
    const p = need(), m = new Mixer(pool), out = new Float32Array(Math.max(0, Math.ceil((to - from) * 50))); let i = 0;
    for (let s = from; s < to - 1e-6; s += 5) { const n = Math.round(Math.min(5, to - s) * 48000), [l, r] = await m.mix(p, Math.round(s * 48000), n); for (let a = 0; a < n && i < out.length; a += 960, i++) { let e = 0; const b = Math.min(n, a + 960); for (let k = a; k < b; k++) e += l[k] * l[k] + r[k] * r[k]; out[i] = Math.sqrt(e / 2 / (b - a)); } }
    m.reset(); return out;
  }),
  /** Mono 16 kHz sound of the whole timeline, for speech recognition. */
  speech: (from: number, to: number) => inTurn(async () => {
    const p = need(), m = new Mixer(pool), out = new Float32Array(Math.ceil((to - from) * 16000)); const solo: Project = p;
    for (let s = from; s < to; s += 5) { const n = Math.round(Math.min(5, to - s) * 48000), [l, r] = await m.mix(solo, Math.round(s * 48000), n), o = Math.round((s - from) * 16000); for (let i = 0; i + 2 < n; i += 3) if (o + i / 3 < out.length) out[o + i / 3] = (l[i] + l[i + 1] + l[i + 2] + r[i] + r[i + 1] + r[i + 2]) / 6; }
    m.reset(); return out;
  }),
  /** Compiles a shader and returns the compiler's complaint, or null when it is fine. */
  async check(d: ShaderDef): Promise<string | null> { try { void defaultParams(d); quiet().comp.shader(d); return null; } catch (e) { return (e as Error).message; } },
  async export(job: number, o: ExportOptions, p: Project = need()) { const s = { cancelled: false }; cancels.set(job, s); try { await fontsReady; return await exportVideo(p, pool, o, done => post({ ev: 'progress', job, done }), s); } finally { cancels.delete(job); } },
  /** Timers in a hidden tab can be held back for a minute. Workers keep time. */
  async sleep(ms: number) { await new Promise(r => setTimeout(r, ms)); },
  async cancel(job: number) { const s = cancels.get(job); if (s) s.cancelled = true; },
};
export type Api = typeof api;

self.onmessage = async (e: MessageEvent<{ id: number; m: keyof Api; a: unknown[] }>) => {
  const { id, m, a } = e.data;
  try {
    const r = await (api[m] as (...x: unknown[]) => Promise<unknown>)(...a), t: Transferable[] = [];
    for (const v of Array.isArray(r) ? r : [r]) if (v instanceof Float32Array) t.push(v.buffer); else if (v instanceof ImageBitmap) t.push(v);
    post({ id, r }, t);
  } catch (err) { post({ id, e: (err as Error).message ?? String(err) }); }
};
