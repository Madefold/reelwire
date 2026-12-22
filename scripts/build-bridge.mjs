import { chmodSync } from 'node:fs';
import { build } from 'esbuild';
// One file and no dependencies, so an agent can start it instantly.
await build({ entryPoints: ['src/bridge/cli.ts'], outfile: 'dist/bridge/cli.js', bundle: true, platform: 'node', target: 'node20', format: 'esm', minify: true, legalComments: 'none',
  banner: { js: '#!/usr/bin/env node\nimport{createRequire as __cr}from"node:module";const require=__cr(import.meta.url);' }, external: ['bufferutil', 'utf-8-validate'] });
chmodSync('dist/bridge/cli.js', 0o755);
