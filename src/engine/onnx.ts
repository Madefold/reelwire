import ortCode from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm';

const here = (url: string) => new URL(url, self.location.href).href;
env.wasm.wasmPaths = { mjs: here(ortCode), wasm: here(ortWasm) };

/** Starts a model on the processor of this computer. Each worker has one. */
export function startModel(model: Uint8Array, threads = 1): Promise<InferenceSession> { env.wasm.numThreads = self.crossOriginIsolated ? threads : 1; return InferenceSession.create(model, { executionProviders: ['wasm'] }); }
/** A file that belongs to the app. */
export const own = async (url: string) => new Uint8Array(await (await fetch(here(url))).arrayBuffer());
export { Tensor, type InferenceSession };
