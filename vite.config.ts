import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Cross-origin isolation lets speech recognition use several threads.
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
/** The speech library points at a 27 MB engine that is never loaded, because speech.worker.ts picks the smaller one. */
const lean = { name: 'lean', generateBundle(_: unknown, files: Record<string, unknown>) { for (const f of Object.keys(files)) if (/\.asyncify-[\w-]+\.wasm$/.test(f)) delete files[f]; } };
/** Tells the helper for times without a connection (src/ui/shell/sw.js) which files make up this version, the small ones first. */
const OUT = 'dist/web', offline = {
  name: 'offline', apply: 'build' as const,
  closeBundle() {
    const files = readdirSync(OUT, { recursive: true, withFileTypes: true }).filter(f => f.isFile() && f.name !== 'sw.js').map(f => relative(OUT, join(f.parentPath, f.name)).split(sep).join('/')).sort(), sum = createHash('sha256'), size = (f: string) => statSync(join(OUT, f)).size;
    for (const f of files) sum.update(f).update(readFileSync(join(OUT, f)));
    writeFileSync(join(OUT, 'sw.js'), readFileSync('src/ui/shell/sw.js', 'utf8').replace('__VERSION__', sum.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(files.filter(f => f !== 'index.html').sort((a, b) => size(a) - size(b)))));
  },
};
export default defineConfig({
  base: './', // works at any address, such as example.com/reelwire/
  plugins: [react(), offline],
  worker: { format: 'es', plugins: () => [lean] },
  build: { outDir: OUT, target: 'es2023', chunkSizeWarningLimit: 1500 },
  server: { port: 5173, strictPort: true, headers },
  preview: { headers },
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
