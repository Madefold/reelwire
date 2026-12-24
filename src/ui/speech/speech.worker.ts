import ortCode from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { AutoModelForSpeechSeq2Seq, AutoProcessor, AutoTokenizer, env, Tensor } from '@huggingface/transformers';
import { loudness, quietest, settle } from '../../core/hearing.ts';
import type { Word } from '../../core/types.ts';
import { HINGLISH, HINTS, MODELS, tested, type Size } from './languages.ts';
import { steady } from './steady.ts';

// The app keeps its own engine for times without a connection, see shell/sw.js. The library would store it a second time.
env.allowLocalModels = false; env.useWasmCache = false;
const download = steady((url, init) => fetch(url, init));
env.fetch = async (url, init) => { const at = tested(String(url)); return (await caches.match(at, { cacheName: env.cacheKey }).catch(() => undefined)) ?? download(at, init); };
// Recognition runs on the CPU, so the plain engine is enough. It is half the size of the default one.
env.backends.onnx.wasm!.wasmPaths = { mjs: new URL(ortCode, self.location.href).href, wasm: new URL(ortWasm, self.location.href).href };
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

/** What the library does not describe about the parts of Whisper. */
interface Model { dispose(): Promise<unknown>; generation_config: { decoder_start_token_id: number; lang_to_id: Record<string, number>; task_to_id: { transcribe: number }; eos_token_id: number | number[] }; (o: { input_features: Tensor; decoder_input_ids: Tensor }): Promise<{ logits: Tensor }>; generate(o: Record<string, unknown>): Promise<{ sequences: Tensor; token_timestamps: Tensor }> }
interface Tokens { (text: string, o: { add_special_tokens: boolean }): { input_ids: Tensor }; timestamp_begin: number; collateWordTimestamps(tokens: number[], times: [number, number][], language: string): { text: string; timestamp: [number, number] }[] }
interface Whisper { model: Model; tokens: Tokens; look: (audio: Float32Array) => Promise<{ input_features: Tensor }> }
let loaded: { size: Size; whisper: Promise<Whisper> } | null = null;

/** Loads the parts one by one. The library's own shortcut asks many more questions about the newest version of a model first. */
function load(size: Size) {
  if (loaded?.size === size) return loaded.whisper; const old = loaded?.whisper, m = MODELS[size], files = new Map<string, [number, number]>();
  const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => { if (p.status !== 'progress' || !p.file || !p.total) return; files.set(p.file, [p.loaded ?? 0, p.total]); const [a, b] = [...files.values()].reduce((s, v) => [s[0] + v[0], s[1] + v[1]], [0, 0]); post({ loading: Math.min(1, a / Math.max(b, m.mb * 0.9e6)), mb: m.mb }); };
  const whisper = (async () => {
    await (await old?.catch(() => null))?.model.dispose(); const from = { revision: m.revision, progress_callback }; // One model at a time: together they would fill the memory of a small computer.
    const [model, tokens, look] = await Promise.all([AutoModelForSpeechSeq2Seq.from_pretrained(m.repo, { ...from, dtype: m.dtype as 'q8', device: 'wasm' }), AutoTokenizer.from_pretrained(m.repo, from), AutoProcessor.from_pretrained(m.repo, from)]); return { model, tokens, look } as unknown as Whisper;
  })();
  loaded = { size, whisper }; whisper.catch(() => { if (loaded?.whisper === whisper) loaded = null; }); return whisper;
}

/** Which language is spoken, and how sure that is. */
async function detect(audio: Float32Array): Promise<{ language: string; sure: number }> {
  const { model, look } = await load('quick'), g = model.generation_config, { input_features } = await look(audio);
  const { logits } = await model({ input_features, decoder_input_ids: new Tensor('int64', [BigInt(g.decoder_start_token_id)], [1, 1]) }), l = logits.data as Float32Array, all = Object.entries(g.lang_to_id).map(([k, i]): [string, number] => [k.slice(2, -2), l[i]]).sort((a, b) => b[1] - a[1]);
  return { language: all[0][0], sure: 1 / all.reduce((n, x) => n + Math.exp(x[1] - all[0][1]), 0) };
}

async function decode({ model, tokens, look }: Whisper, audio: Float32Array, language: string): Promise<Word[]> {
  const g = model.generation_config, { input_features } = await look(audio), ids = (t: string) => (tokens(t, { add_special_tokens: false }).input_ids.tolist() as (bigint | number)[][])[0].map(Number);
  // The model for Hinglish was taught with English as its language.
  const code = language === HINGLISH ? 'en' : language, start = [...(HINTS[language] ? [...ids('<|startofprev|>'), ...ids(` ${HINTS[language]}`)] : []), g.decoder_start_token_id, g.lang_to_id[`<|${code}|>`] ?? g.lang_to_id['<|en|>'], g.task_to_id.transcribe];
  const out = await model.generate({ inputs: input_features, decoder_input_ids: start, return_token_timestamps: true, return_timestamps: true, num_frames: Math.floor(audio.length / 160) });
  const said = (out.sequences.tolist() as (bigint | number)[][])[0].map(Number).slice(start.length), times = (out.token_timestamps.tolist() as number[][])[0].slice(start.length), end = Array.isArray(g.eos_token_id) ? g.eos_token_id[0] : g.eos_token_id, words: Word[] = [];
  let run: number[] = [], when: [number, number][] = []; const flush = () => { if (run.length) for (const w of tokens.collateWordTimestamps(run, when, ({ ja: 'japanese', zh: 'chinese', th: 'thai', lo: 'lao', my: 'myanmar' } as Record<string, string>)[code] ?? 'english')) words.push({ text: w.text, start: w.timestamp[0], end: w.timestamp[1] }); run = []; when = []; };
  said.forEach((t, i) => { if (t >= tokens.timestamp_begin || t === end) flush(); else { run.push(t); when.push([times[i], times[i + 1] || times[i] + 0.2]); } }); flush();
  return words;
}

async function recognise(audio: Float32Array, language: string, size: Size): Promise<Word[]> {
  const whisper = await load(size), level = loudness(audio), raw = await decode(whisper, audio, language), words = settle(raw, level);
  // A model that has lost its way in a long piece finds it again in two short ones.
  if (raw.length < 40 || words.length > raw.length * 0.6 || audio.length < 10 * 16000) return words;
  const half = audio.length / 32000, cut = quietest(level, half - 3, half + 3), out: Word[] = [];
  for (const [a, b] of [[0, cut], [cut, audio.length / 16000]]) { const part = audio.slice(Math.round(a * 16000), Math.round(b * 16000)); out.push(...settle(await decode(whisper, part, language), loudness(part)).map(w => ({ ...w, start: w.start + a, end: w.end + a }))); }
  return out;
}

self.onmessage = async ({ data }: MessageEvent<{ id: number; audio: Float32Array; language?: string; size?: Size }>) => {
  try { post({ id: data.id, r: data.language ? await recognise(data.audio, data.language, data.size!) : await detect(data.audio) }); } catch (e) { post({ id: data.id, error: (e as Error).message }); }
};
