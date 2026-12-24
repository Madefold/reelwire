import { startModel, Tensor, type InferenceSession } from '../onnx.ts';
import { Spectrum } from './spectrum.ts';

/** Runs the noise model away from the pictures, so that playing stays smooth. The sound never leaves the computer; only the model is downloaded, once. */

/** DeepFilterNet 3, MIT licence. The check sum makes sure that it is this file and no other, wherever it comes from. */
const MODEL = {
  bytes: 8608859, sum: 'e1157049059434ae0d5857e32c812abea227b975e946b2eb64d001abbce156d3',
  from: ['https://huggingface.co/soniqo/DeepFilterNet3-ONNX/resolve/63d8ba442ba900143c468b798e94a04009b2f0c9/deepfilter.onnx', 'https://huggingface.co/Allinsama/soniqo__DeepFilterNet3-ONNX/resolve/9aee921bae37ffa5f7ea68614ed65b37948fcc49/deepfilter.onnx'],
};
const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);

async function download(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(300000) }); if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const out = new Uint8Array(MODEL.bytes); let n = 0, told = 0;
  for (const from = res.body.getReader(); ;) { const { done, value } = await from.read(); if (done) break; if (n + value.length > out.length) throw new Error('This is another file'); out.set(value, n); n += value.length; if (performance.now() - told > 100) { told = performance.now(); post({ done: n / out.length }); } }
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', out)); if (n !== out.length || [...sum].map(b => b.toString(16).padStart(2, '0')).join('') !== MODEL.sum) throw new Error('This is another file'); return out;
}
/** Two engines may ask at the same time. The second one waits, and finds what the first one stored. */
const fetchModel = () => navigator.locks.request('reelwire:noise-model', async (): Promise<Uint8Array> => {
  const store = await caches.open('reelwire-models'), old = await store.match(MODEL.from[0]); if (old) return new Uint8Array(await old.arrayBuffer());
  for (const url of MODEL.from) try { const m = await download(url); await store.put(MODEL.from[0], new Response(m)).catch(() => {}); return m; } catch (e) { console.warn('Noise model:', e); }
  throw new Error('The noise remover could not be downloaded. Check the internet connection and try again.');
});

let model: Promise<InferenceSession> | null = null;
const ready = () => (model ??= fetchModel().then(m => startModel(m)).catch(e => { model = null; throw e; }));

async function clean(l: Float32Array, r: Float32Array) {
  const net = await ready(), s = new Spectrum(l, r), n = s.count, { bands, low } = s.features();
  const a = await net.run({ feat_erb: new Tensor('float32', bands, [1, 1, n, 32]), feat_spec: new Tensor('float32', low, [1, 2, n, 96]) });
  s.keep(a.erb_mask.data as Float32Array, a.df_coefs.data as Float32Array); return s.sound();
}
let last: Promise<unknown> = Promise.resolve();
self.onmessage = (e: MessageEvent<{ id: number; l?: Float32Array; r?: Float32Array }>) => {
  const { id, l, r } = e.data;
  last = last.then(async () => { try { if (!l || !r) { await ready(); post({ id }); } else { const [a, b] = await clean(l, r); post({ id, l: a, r: b }, [a.buffer, b.buffer]); } } catch (err) { post({ id, e: (err as Error).message }); } });
};
