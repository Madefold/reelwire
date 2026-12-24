import { EncodedPacketSink, VideoSampleSink, type VideoSample } from 'mediabunny';
import { evaluate } from '../core/evaluate.ts';
import { FONT_FILE } from '../core/fonts.ts';
import { defaultParams } from '../core/ops.ts';
import { merge, type Range } from '../core/ranges.ts';
import { loudnessOf } from '../core/sound.ts';
import { projectFrames, type Clip, type Media, type Project, type ShaderDef } from '../core/types.ts';
import { remover } from './clean/cleaner.ts';
import { cannotPlay, withoutSound } from './codecs.ts';
import { exportVideo, type ExportOptions } from './export.ts';
import { openFont, readFont } from './fonts.ts';
import { measure, type Measured } from './measure.ts';
import { AudioReader, GLANCE, MediaPool, openFile, readMoving, type Small } from './media.ts';
import { Mixer, cleaned } from './mixer.ts';
import { Renderer } from './renderer.ts';
import { fontArrived, ownFont, privateName, rasterText } from './text.ts';

const pool = new MediaPool(), mixer = new Mixer(pool);
let project: Project | null = null;
let view: Renderer | null = null, side: Renderer | null = null;
const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);

// --- live preview -------------------------------------------------------------------------------------------------
let wanted: number | null = null, drawing = false, playing: { wall: number; frame: number } | null = null, last = -1;
const now = () => performance.timeOrigin + performance.now();
const stats = { drawn: 0, skipped: 0, ms: 0 };

let asked = 0, pace = 0, shownAt = 0;
/** Many requests in a row mean that the playhead is being dragged. `pace` is how many seconds of video go by per second then. */
function ask(f: number) { const t = performance.now(), dt = t - asked; pace = dt < 200 ? Math.max(pace * 0.7, Math.abs(f - last) / (project?.fps ?? 30) / Math.max(0.008, dt / 1000)) : 0; asked = t; last = f; wanted = f; void pump(); }

/**
 * Only the newest request matters: while one frame is being made, later requests replace each other.
 * When the playhead moves faster than the video can be decoded, the closest picture so far is shown, and the exact one as soon as it is there.
 */
async function pump() {
  if (drawing || !view || !project) return;
  drawing = true;
  try {
    for (let patient = false; wanted !== null && !view.comp.gl.isContextLost();) {
      const f = wanted, t = performance.now(); wanted = null;
      // The faster the hand, the less it matters which moment exactly is shown.
      const near = (off: number) => !(patient && wanted !== null) && (off < Math.max(0.35, pace * 0.12) || (pace > 0 && t - shownAt > 250));
      const r = await view.render(project, f, playing ? undefined : { quick: patient ? 0 : Math.max(0.06, pace * 0.08), late: patient ? () => wanted !== null : () => performance.now() - t > 60, near });
      if (r.drawn) { shownAt = performance.now(); stats.ms += shownAt - t; stats.drawn++; post({ ev: 'frame', frame: f, exact: r.exact, boxes: playing ? undefined : view.comp.boxes }); }
      // The exact frame can wait a moment for a hand that is still moving.
      if (!r.exact && wanted === null && !patient) await new Promise(ok => setTimeout(ok, 30));
      patient = !r.exact && wanted === null; if (patient) wanted = f;
    }
  }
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
const quiet = () => { if (side?.comp.gl.isContextLost()) { side.reset(); side = null; } return (side ??= new Renderer(new OffscreenCanvas(640, 360), pool)); };
const need = () => { if (!project) throw new Error('No project is loaded'); return project; };
let busy: Promise<unknown> = Promise.resolve();
/** Exports, sheets and stills wait for the fonts. The live preview does not; it redraws when they arrive. */
let fontsReady: Promise<unknown> = Promise.resolve();
interface FontFile { family: string; url: string; weight?: string; style?: string; part: string; range: string }
interface FontPart { family: string; part: string; files: FontFile[]; letters: RegExp; asked?: true }
const parts = new Map<string, FontPart>(), faces = (self as unknown as { fonts: FontFaceSet }).fonts, redraw = () => { if (view && last >= 0 && !playing) { wanted = last; void pump(); } };
function loadFont(p: FontPart) {
  p.asked = true; const all = Promise.allSettled(p.files.map(f => new FontFace(privateName(p.family, p.part), `url(${f.url})`, { weight: f.weight, style: f.style, unicodeRange: f.range }).load())).then(got => {
    const ok = got.flatMap(f => (f.status === 'fulfilled' ? [f.value] : [])); if (!ok.length) return; // a system font stands in
    for (const f of ok) faces.add(f); fontArrived(p.family, p.part); redraw();
  });
  fontsReady = Promise.all([fontsReady, all]);
}
/** Loads the other alphabets of a font as soon as a text uses them. */
function otherLetters(p: Project) {
  const open = [...parts.values()].filter(x => !x.asked); if (!open.length) return; const texts = new Map<string, string>();
  for (const t of p.tracks) for (const c of t.clips) if (c.text) texts.set(c.text.font, (texts.get(c.text.font) ?? '') + (c.text.uppercase ? c.text.content + c.text.content.toUpperCase() : c.text.content));
  for (const x of open) if (x.letters.test(texts.get(x.family) ?? '')) loadFont(x);
}
/** Fonts that belong to a project, by the id of their file. */
const own = new Map<string, { face?: FontFace }>();
function ownLetters(p: Project) {
  for (const m of p.media) {
    if (m.kind !== 'font') continue; const file = pool.files.get(m.id), name = privateName(m.family!, m.id), known = own.get(m.id); if (known || !file) { ownFont(m.family!, known?.face ? name : null); continue; }
    const f: { face?: FontFace } = {}; own.set(m.id, f); fontsReady = Promise.all([fontsReady, openFont(file, name).then(face => { if (own.get(m.id) !== f) return; f.face = face; faces.add(face); ownFont(m.family!, name); redraw(); }, () => {})]);
  }
}
/** Gets every font ready that a project needs. */
const letters = (p: Project) => { otherLetters(p); ownLetters(p); };
const inTurn = <T>(fn: () => Promise<T>): Promise<T> => { const r = busy.then(() => fontsReady).then(fn, fn); busy = r.catch(() => {}); return r; };
const cancels = new Map<number, { cancelled: boolean }>();
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

let ear: { id: string; reader: AudioReader } | null = null, rest: ReturnType<typeof setTimeout> | undefined;
/** Takes away what is too high for 16,000 values a second. Otherwise it would come back as noise. */
const LOW = (() => { const edge = 24, at = Array.from({ length: 2 * edge + 1 }, (_, i) => { const x = i - edge, s = x ? Math.sin((Math.PI * x * 0.92) / 3) / (Math.PI * x) : 0.92 / 3; return s * (0.5 + 0.5 * Math.cos((Math.PI * x) / (edge + 1))); }), all = at.reduce((n, v) => n + v, 0); return { edge, at: Float32Array.from(at, v => v / all) }; })();

const measures = new Map<string, Promise<Measured>>();
const listen = (id: string) => { let m = measures.get(id); if (!m) { measures.set(id, (m = measure(pool, id))); m.catch(() => measures.delete(id)); } return m; };
remover.onload = done => post({ ev: 'remover', done });
/** For listening to a mix. It is better without noise, but works with it too. */
const cleanIfPossible = async (p: Project) => { if (cleaned(p)) await remover.load().catch(() => {}); };

const api = {
  async fonts(list: FontFile[]) {
    for (const f of list) { const id = `${f.family} ${f.part}`, part = parts.get(id); if (part) part.files.push(f); else parts.set(id, { family: f.family, part: f.part, files: [f], letters: new RegExp(`[${f.range.replace(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?,?/gi, (_, a: string, b?: string) => `\\u{${a}}${b ? `-\\u{${b}}` : ''}`)}]`, 'u') }); }
    for (const p of parts.values()) if (p.part === 'latin') loadFont(p); if (project) letters(project); await fontsReady;
  },
  async attach(canvas: OffscreenCanvas) {
    view = new Renderer(canvas, pool);
    // Graphics drivers restart now and then: after sleep, or when another program crashes them. Everything on the card is gone then and has to be made again.
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); post({ ev: 'lost' }); });
    canvas.addEventListener('webglcontextrestored', () => { view?.reset(); view = new Renderer(canvas, pool); post({ ev: 'back' }); wanted = Math.max(0, last); void pump(); });
  },
  /** For tests: what a crashing graphics driver looks like from here. */
  async crash(ms: number) { const x = view?.comp.gl.getExtension('WEBGL_lose_context'); x?.loseContext(); await new Promise(r => setTimeout(r, ms)); x?.restoreContext(); },
  async resize(w: number, h: number) { view?.comp.resize(w, h); wanted ??= Math.max(0, last); void pump(); },
  async project(p: Project, frame?: number) { project = p; letters(p); if (frame !== undefined && !playing) ask(frame); else { if (!playing) wanted = Math.max(0, last); void pump(); } },
  async file(id: string, f: Blob | null) { if (f !== pool.files.get(id)) { measures.delete(id); mixer.forget(id); } if (f) pool.set(id, f); else { pool.drop(id); const { face } = own.get(id) ?? {}; if (face) faces.delete(face); own.delete(id); } if (!playing && last >= 0) { wanted = last; void pump(); } },
  async seek(frame: number) { ask(frame); },
  async prepare(frame: number) { const p = need(); view?.prime(p, frame - 1, p.fps); if (view) for (const it of evaluate(p, frame)) void it; },
  async go(wall: number, frame: number) { playing = { wall, frame }; last = -1; stats.drawn = stats.skipped = stats.ms = 0; tick(); },
  async stop() { playing = null; mixer.reset(); },
  async stats() { return { ...stats, uploads: view?.comp.uploads ?? 0 }; },
  // Audition an alternate edit without changing the preview or the export project.
  audition: (p: Project, start: number, n: number) => inTurn(async () => {
    const m = new Mixer(pool); await cleanIfPossible(p);
    try { return await m.mix(p, start, n, true); }
    finally { m.reset(); }
  }),
  async mix(start: number, n: number) { return mixer.mix(need(), start, n, true); },
  /** Gets the noise remover ready. The first time it has to be downloaded. */
  async remover() { await remover.load(); },

  /** What a file is. `note` says what will be missing, in words for people. */
  async probe(f: Blob, name: string): Promise<Omit<Media, 'id' | 'stored'> & { note?: string }> {
    if (FONT_FILE.test(name)) return readFont(f, name);
    if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp|hei[cf])$/i.test(name)) {
      let b: ImageBitmap; try { b = await createImageBitmap(f); } catch { throw new Error(/\.hei[cf]$/i.test(name) || /hei[cf]/.test(f.type) ? `"${name}" is an iPhone photo in a format this browser cannot read. Save it as JPG first.` : `"${name}" is a damaged picture, or a kind this browser cannot read. Save it as PNG or JPG first.`); }
      const moving = await readMoving(f).catch(() => null), r = { name, kind: 'image' as const, duration: moving?.round ?? 0, width: b.width, height: b.height }; moving?.close(); b.close(); return r;
    }
    let o; try { o = await openFile(f); } catch { throw new Error(`"${name}" is not a video, sound or picture this browser can read`); }
    const { video, audio, input } = o;
    try {
      if (video && !(await video.canDecode())) throw new Error(cannotPlay(name, video.codec, 'H.264 MP4'));
      if (!video && !audio) throw new Error(`"${name}" has no picture or sound`);
      const heard = !!audio && (await audio.canDecode());
      if (!video) { if (!heard) throw new Error(cannotPlay(name, audio?.codec, 'MP3 or WAV')); return { name, kind: 'audio', duration: await audio!.computeDuration() }; }
      const st = await video.computePacketStats(120), fps = st.averagePacketRate, best = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60].sort((a, b) => Math.abs(a - fps) - Math.abs(b - fps))[0], near = Math.abs(best - fps) < 0.02 * best ? best : fps;
      return { name, kind: 'video', duration: await video.computeDuration(), width: video.displayWidth, height: video.displayHeight, fps: Math.round(near * 1000) / 1000, hasAudio: heard, ...(audio && !heard ? { note: withoutSound(name, audio.codec) } : {}) };
    } finally { input.dispose(); }
  },
  /**
   * Small pictures for the timeline. `quick` uses the nearest key frames, which is many times faster.
   * The exact ones come with larger pictures of the whole video, for dragging the playhead.
   */
  async strip(id: string, count: number, height: number, quick = false): Promise<{ strip: ImageBitmap[]; glances: Small[] }> {
    const o = await pool.open(id), strip: ImageBitmap[] = [], glances: Small[] = []; if (!o.video) return { strip, glances };
    const sink = new VideoSampleSink(o.video), keys = new EncodedPacketSink(o.video), dur = await o.video.computeDuration(), first = await o.video.getFirstTimestamp(), dw = o.video.displayWidth, dh = o.video.displayHeight;
    const spread = (n: number) => Array.from({ length: n }, (_, i) => first + ((i + 0.5) / n) * (dur - first)), key = async (t: number) => (await keys.getKeyPacket(t, { metadataOnly: true }))?.timestamp ?? first;
    const draw = (s: VideoSample, w: number, h: number) => { const c = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))); s.draw(c.getContext('2d')!, 0, 0, c.width, c.height); return c.transferToImageBitmap(); };
    const want: { t: number; big: boolean }[] = spread(count).map(t => ({ t, big: false }));
    if (quick) for (const w of want) w.t = await key(w.t);
    else {
      // In a long video these are far apart, so key frames will do and nothing else has to be decoded.
      const n = Math.min(GLANCE.most, Math.max(8, Math.ceil((dur - first) / 0.25))), k = GLANCE.side / Math.max(dw, dh), times = spread(n), sparse = (dur - first) / n > 2; let before = -1;
      for (const t of times) { const at = sparse ? await key(t) : t; if (at !== before) want.push({ t: at, big: true }); before = at; }
      want.sort((a, b) => a.t - b.t); let i = 0;
      for await (const s of sink.samplesAtTimestamps(want.map(w => w.t))) { const { big } = want[i++]; if (s) { if (big) glances.push({ t: s.timestamp, image: draw(s, dw * k, dh * k), w: dw, h: dh }); else strip.push(draw(s, (dw / dh) * height, height)); s.close(); } }
      return { strip, glances };
    }
    for await (const s of sink.samplesAtTimestamps(want.map(w => w.t))) if (s) { strip.push(draw(s, (dw / dh) * height, height)); s.close(); }
    return { strip, glances };
  },
  async glance(id: string, list: Small[]) { pool.glance(id, list); },
  /** Loudness every 10 ms: peak and RMS pairs of the loudest channel. Drives waveforms and silence detection. */
  async levels(id: string) { return (await listen(id)).levels.slice(); },
  /** How loud these stretches of a file are together, in LUFS. */
  async loud(id: string, parts: Range[]) { const { power } = await listen(id); return loudnessOf(merge(parts).flatMap(([a, b]) => [...power.subarray(Math.max(0, Math.floor(a * 10)), Math.ceil(b * 10))])); },
  /** One picture showing several moments, labelled with their times. */
  sheet: (times: number[], width: number, p: Project = need()) => (letters(p), inTurn(async () => {
    const r = quiet(), cols = times.length <= 1 ? 1 : times.length <= 4 ? 2 : times.length <= 9 ? 3 : 4, w = Math.round(width / cols), h = Math.max(2, Math.round((w * p.height) / p.width)), rows = Math.ceil(times.length / cols);
    r.comp.resize(w, h); const c = new OffscreenCanvas(cols * w, rows * h), g = c.getContext('2d')!; g.font = `600 ${Math.max(11, Math.round(h * 0.06))}px sans-serif`; g.textBaseline = 'bottom';
    for (let i = 0; i < times.length; i++) {
      await r.render(p, Math.round(times[i] * p.fps)); const x = (i % cols) * w, y = Math.floor(i / cols) * h; g.drawImage(r.comp.canvas, x, y);
      const s = `${clock(times[i])}  (${times[i].toFixed(2)}s)`, tw = g.measureText(s).width, th = Math.max(16, h * 0.085); g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(x, y + h - th, tw + 12, th); g.fillStyle = '#fff'; g.fillText(s, x + 6, y + h - th * 0.15);
      if (times.length > 1) { g.strokeStyle = '#444'; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1); }
    }
    return { blob: await c.convertToBlob({ type: 'image/jpeg', quality: 0.82 }), width: c.width, height: c.height };
  })),
  /** How large these texts are in a frame of this size, as parts of it. */
  async sizes(texts: Clip[], width: number, height: number) { await fontsReady; const q = Math.min(1, 240 / Math.max(width, height)); return texts.map(c => { const r = rasterText(c, 0, 1, width, height, q); return { w: (r.w - 2 * r.pad) / width, h: (r.h - 2 * r.pad) / height }; }); },
  /** Single frames of small projects, used to preview effects and transitions with the real thing. */
  thumbs: (list: { project: Project; frame: number }[], w: number, h: number) => (list.forEach(x => letters(x.project)), inTurn(async () => {
    const r = quiet(), out: ImageBitmap[] = []; r.comp.resize(w, h);
    // In time order, because going back in a video means decoding from its last key frame again.
    for (const i of list.map((_, i) => i).sort((a, b) => list[a].frame - list[b].frame)) { try { await r.render(list[i].project, list[i].frame); } catch { /* leave the previous picture */ } out[i] = await createImageBitmap(r.comp.canvas); }
    return out;
  })),
  still: (frame: number) => inTurn(async () => { const p = need(), r = quiet(); r.comp.resize(p.width, p.height); await r.render(p, frame); const c = new OffscreenCanvas(p.width, p.height); c.getContext('2d')!.drawImage(r.comp.canvas, 0, 0); return c.convertToBlob({ type: 'image/png' }); }),
  /** One moment of a video file at its full size. */
  picture: (id: string, t: number) => inTurn(async () => {
    const o = await pool.open(id), s = o.video && (await new VideoSampleSink(o.video).getSample(t + 1e-4)); if (!s) throw new Error('There is no picture at this moment');
    try { const c = new OffscreenCanvas(s.displayWidth, s.displayHeight); s.draw(c.getContext('2d')!, 0, 0, c.width, c.height); return await c.convertToBlob({ type: 'image/png' }); } finally { s.close(); }
  }),
  /** RMS loudness of the finished mix, one value every 20 ms. */
  loudness: (from: number, to: number) => inTurn(async () => {
    const p = need(), m = new Mixer(pool), out = new Float32Array(Math.max(0, Math.ceil((to - from) * 50))); let i = 0; await cleanIfPossible(p);
    for (let s = from; s < to - 1e-6; s += 5) { const n = Math.round(Math.min(5, to - s) * 48000), [l, r] = await m.mix(p, Math.round(s * 48000), n, true); for (let a = 0; a < n && i < out.length; a += 960, i++) { let e = 0; const b = Math.min(n, a + 960); for (let k = a; k < b; k++) e += l[k] * l[k] + r[k] * r[k]; out[i] = Math.sqrt(e / 2 / (b - a)); } }
    m.reset(); return out;
  }),
  /** A stretch of one file as mono sound with 16,000 values a second, which is what speech models want. */
  voice: (id: string, from: number, to: number) => inTurn(async () => {
    if (ear?.id !== id) { ear?.reader.close(); ear = { id, reader: new AudioReader(pool, id) }; } const { reader } = ear, out = new Float32Array(Math.max(0, Math.floor((to - from) * 16000))), n = out.length * 3 + 2 * LOW.edge, l = new Float32Array(n), r = new Float32Array(n);
    if (!(await reader.read(l, r, from - LOW.edge / 48000, n, 1, 48000))) throw new Error('This file has no sound that can be read'); clearTimeout(rest); rest = setTimeout(() => { ear?.reader.close(); ear = null; }, 20000);
    for (let i = 0; i < out.length; i++) { let v = 0; for (let k = 0, j = i * 3; k < LOW.at.length; k++, j++) v += (l[j] + r[j]) * LOW.at[k]; out[i] = v / 2; } return out;
  }),
  /** Compiles a shader and returns the compiler's complaint, or null when it is fine. */
  async check(d: ShaderDef): Promise<string | null> { try { void defaultParams(d); quiet().comp.shader(d); return null; } catch (e) { return (e as Error).message; } },
  async export(job: number, o: ExportOptions, p: Project = need()) { const s = { cancelled: false }; cancels.set(job, s); const files = pool.copy(); letters(p); try { await fontsReady; return await exportVideo(p, files, o, done => post({ ev: 'progress', job, done }), s); } finally { cancels.delete(job); files.close(); } },
  /** Timers in a hidden tab can be held back for a minute. Workers keep time. */
  async sleep(ms: number) { await new Promise(r => setTimeout(r, ms)); },
  async cancel(job: number) { const s = cancels.get(job); if (s) s.cancelled = true; },
};
export type Api = typeof api;

/** Sound and pictures move to the other side instead of being copied. */
const movable = (v: unknown): Transferable[] => (v instanceof Float32Array ? [v.buffer] : v instanceof ImageBitmap ? [v] : Array.isArray(v) ? v.flatMap(movable) : v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype ? Object.values(v).flatMap(movable) : []);

self.onmessage = async (e: MessageEvent<{ id: number; m: keyof Api; a: unknown[] }>) => {
  const { id, m, a } = e.data;
  try {
    const r = await (api[m] as (...x: unknown[]) => Promise<unknown>)(...a); post({ id, r }, movable(r));
  } catch (err) { post({ id, e: (err as Error).message ?? String(err) }); }
};
