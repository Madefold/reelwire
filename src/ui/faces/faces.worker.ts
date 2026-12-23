import ortCode from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { VideoSampleSink, type VideoSample } from 'mediabunny';
import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm';
import type { Look, Seen } from '../../core/framing.ts';
import type { Range } from '../../core/ranges.ts';
import { openFile } from '../../engine/media.ts';
import { apart, coarse, newShot, stir } from './pictures.ts';
import model from './yunet.onnx?url';
import { modelSize, planes, readFaces } from './yunet.ts';

/** Finds the faces in a video, a few pictures per second. The model is part of the app, so nothing is downloaded and nothing leaves the computer. */

const here = (url: string) => new URL(url, self.location.href).href;
env.wasm.wasmPaths = { mjs: here(ortCode), wasm: here(ortWasm) }; env.wasm.numThreads = self.crossOriginIsolated ? 2 : 1;

/** Pixels on the longer side: what the model sees, and the copy that mouths are cut out of. */
const SIDE = 480, COPY = 960;
/** A mouth is compared in this many pixels, for as many people at once. */
const MOUTH = { w: 20, h: 14, most: 5 };
/** Seconds between the two pictures that show whether a mouth moves. */
const BLINK = 0.07;

const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
const paint = (w: number, h: number) => new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
let finder: Promise<InferenceSession> | null = null;
const ready = () => (finder ??= (async () => InferenceSession.create(new Uint8Array(await (await fetch(here(model))).arrayBuffer()), { executionProviders: ['wasm'] }))());

/** Searches that nobody waits for any more. */
const stopped = new Set<number>();
async function look(id: number, file: Blob, spans: Range[], step: number): Promise<Seen[]> {
  const { video, input } = await openFile(file); if (!video) { input.dispose(); return []; }
  try {
    const session = await ready(), sink = new VideoSampleSink(video), W = video.displayWidth, H = video.displayHeight, [w, h] = modelSize(W, H, SIDE), k = Math.min(1, COPY / Math.max(W, H)), cw = Math.round(W * k), ch = Math.round(H * k);
    const first = paint(cw, ch), second = paint(cw, ch), small = paint(w, h), mouths = paint(2 * MOUTH.w, MOUTH.h * MOUTH.most), numbers = new Float32Array(w * h * 3), end = await video.computeDuration();
    // One picture earlier than asked for, so that a cut right at the start is seen too.
    const times = [...new Set(spans.flatMap(([a, b]) => { const out: number[] = []; for (let i = Math.max(0, Math.floor(a / step) - 1); i * step < Math.min(end, b + step); i++) out.push(i); return out; }))].sort((a, b) => a - b), pictures = sink.samplesAtTimestamps(times.flatMap(i => [i * step + 1e-3, i * step + BLINK]));
    const seen: Seen[] = [], changes: { at: Seen; from: number; sure: boolean }[] = []; let before: { i: number; t: number; view: Float32Array; face?: Look } | null = null, told = 0;
    for (const [n, i] of times.entries()) {
      if (stopped.has(id)) { await pictures.return(); throw new Error('Cancelled'); }
      const a = (await pictures.next()).value ?? null, b = (await pictures.next()).value ?? null; if (!a) { b?.close(); continue; }
      const t = a.timestamp; copy(a, first); if (b) copy(b, second); a.close(); b?.close(); if (before && t <= before.t) continue;
      small.drawImage(first.canvas, 0, 0, w, h); const px = small.getImageData(0, 0, w, h).data, view = coarse(px, w, h);
      const answer = await session.run({ input: new Tensor('float32', planes(px, numbers), [1, 3, h, w]) }), faces = readFaces(Object.fromEntries(Object.entries(answer).map(([name, v]) => [name, v.data as Float32Array])), w, h).sort((x, y) => y.w * y.h - x.w * x.h).slice(0, MOUTH.most);
      mouths.clearRect(0, 0, mouths.canvas.width, mouths.canvas.height);
      if (b) faces.forEach((f, r) => [first, second].forEach((c, s) => mouths.drawImage(c.canvas, ((f.mouth[0] + f.mouth[2]) / 2 - f.w * 0.3) * cw, ((f.mouth[1] + f.mouth[3]) / 2 - f.h * 0.14) * ch, f.w * 0.6 * cw, f.h * 0.36 * ch, s * MOUTH.w, r * MOUTH.h, MOUTH.w, MOUTH.h)));
      const cell = (r: number, s: number) => mouths.getImageData(s * MOUTH.w, r * MOUTH.h, MOUTH.w, MOUTH.h).data, now: Seen = { t, faces: faces.map(({ x, y, w, h, sure }, r): Look => ({ x, y, w, h, sure, lively: b ? stir(cell(r, 0), cell(r, 1)) : 0 })) }, face = now.faces[0]; seen.push(now);
      if (before && i === before.i + 1) {
        const f = before.face, cut = newShot(before.view, view);
        // The same place, but the face is suddenly somewhere else: words were cut out before the file was made.
        if (cut || (f && face && (Math.abs(f.x - face.x) > 0.35 * f.w || Math.abs(f.y - face.y) > 0.35 * f.h || Math.abs(Math.log(face.w / f.w)) > 0.22))) changes.push({ at: now, from: before.t, sure: cut });
      }
      before = { i, t, view, face }; if (performance.now() - told > 150) { told = performance.now(); post({ id, done: n / times.length }); }
    }
    for (const c of changes) { const at = await pin(sink, c.from, c.at.t, c.sure); if (at !== null) c.at.cut = at; }
    return seen;
  } finally { input.dispose(); }
}
function copy(s: VideoSample, to: OffscreenCanvasRenderingContext2D) { to.imageSmoothingQuality = 'medium'; s.draw(to, 0, 0, to.canvas.width, to.canvas.height); }

/** The time of the first picture after a change that happened between two moments. Null when the picture only moved. */
async function pin(sink: VideoSampleSink, from: number, to: number, sure: boolean): Promise<number | null> {
  const c = paint(96, 54), steps: { t: number; d: number }[] = []; let before: Float32Array | null = null;
  for await (const s of sink.samples(from, to + 1e-3)) try { copy(s, c); const v = coarse(c.getImageData(0, 0, 96, 54).data, 96, 54); if (before) steps.push({ t: s.timestamp, d: apart(before, v) }); before = v; } finally { s.close(); }
  if (!steps.length) return sure ? to : null; const top = steps.reduce((a, b) => (b.d > a.d ? b : a)), rest = steps.filter(s => s !== top).map(s => s.d).sort((a, b) => a - b), usual = rest[rest.length >> 1] ?? 0; return sure || (top.d > 1.5 && top.d > 3 * usual) ? top.t : null;
}

self.onmessage = async (e: MessageEvent<{ id: number; file: Blob; spans: Range[]; step: number } | { stop: number }>) => {
  if ('stop' in e.data) return void stopped.add(e.data.stop);
  const { id, file, spans, step } = e.data; try { post({ id, seen: await look(id, file, spans, step) }); } catch (x) { post({ id, error: (x as Error).message ?? String(x) }); } finally { stopped.delete(id); }
};
