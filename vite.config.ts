import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Cross-origin isolation lets speech recognition use several threads.
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
/** The speech library points at a 27 MB engine that is never loaded, because speech.worker.ts picks the smaller one. */
const lean = { name: 'lean', generateBundle(_: unknown, files: Record<string, unknown>) { for (const f of Object.keys(files)) if (/\.asyncify-[\w-]+\.wasm$/.test(f)) delete files[f]; } };
export default defineConfig({
  base: './', // works at any address, such as example.com/reelwire/
  plugins: [react()],
  worker: { format: 'es', plugins: () => [lean] },
  build: { outDir: 'dist/web', target: 'es2023', chunkSizeWarningLimit: 1500 },
  server: { port: 5173, strictPort: true, headers },
  preview: { headers },
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
