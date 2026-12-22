import ortCode from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { fitWords } from '../core/captions.ts';
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

env.allowLocalModels = false;
// Recognition runs on the CPU, so the plain engine is enough. It is half the size of the default one.
env.backends.onnx.wasm!.wasmPaths = { mjs: new URL(ortCode, self.location.href).href, wasm: new URL(ortWasm, self.location.href).href };
let model: Promise<AutomaticSpeechRecognitionPipeline> | null = null, loaded = '';
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<{ audio: Float32Array; language?: string; size?: 'base' | 'small' }>) => {
  try {
    const sizes = new Map<string, [number, number]>(), size = e.data.size === 'small' ? 'small' : 'base';
    if (loaded !== size) { const old = model; model = null; loaded = size; void old?.then(m => m.dispose()).catch(() => {}); }
    model ??= pipeline('automatic-speech-recognition', `onnx-community/whisper-${size}_timestamped`, { dtype: 'q8', device: 'wasm', progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => { if (p.status === 'progress' && p.file && p.total) { sizes.set(p.file, [p.loaded ?? 0, p.total]); const [a, b] = [...sizes.values()].reduce((s, v) => [s[0] + v[0], s[1] + v[1]], [0, 0]); post({ loading: a / b }); } } }) as Promise<AutomaticSpeechRecognitionPipeline>;
    model.catch(() => { model = null; });
    const asr = await model, { audio, language } = e.data, words: { text: string; start: number; end: number }[] = [], step = 28 * 16000;
    // Half-minute pieces, cut at the quietest nearby moment so no word is split.
    for (let a = 0; a < audio.length;) {
      let b = Math.min(audio.length, a + step);
      if (b < audio.length) { let best = Infinity, at = b; for (let k = b - 4 * 16000; k < b; k += 800) { let s = 0; for (let i = k; i < k + 1600; i++) s += Math.abs(audio[i] ?? 0); if (s < best) { best = s; at = k + 800; } } b = at; }
      const part = audio.subarray(a, b); let peak = 0; for (const v of part) peak = Math.max(peak, Math.abs(v));
      if (peak > 0.005) { const first = words.length, r = await asr(part, { return_timestamps: 'word', ...(language ? { language } : {}) } as never) as unknown as { chunks?: { text: string; timestamp: [number, number | null] }[] }; for (const c of r.chunks ?? []) { const start = a / 16000 + c.timestamp[0], end = a / 16000 + (c.timestamp[1] ?? c.timestamp[0] + 0.4); const last = words.at(-1); if (last && /^[-.,'’%:;!?।]/.test(c.text) && c.text.trim()) { last.text += c.text.trim(); last.end = Math.round(Math.max(end, last.end) * 100) / 100; } else if (c.text.trim() && !/^\s*[[(♪]/.test(c.text)) words.push({ text: c.text.trim(), start: Math.round(start * 100) / 100, end: Math.round(Math.max(end, start + 0.05) * 100) / 100 }); } words.push(...fitWords(words.splice(first), b / 16000)); }
      a = b; post({ done: a / audio.length });
    }
    post({ words });
  } catch (err) { post({ error: (err as Error).message }); }
};
