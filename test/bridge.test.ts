import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Hub } from '../src/bridge/hub.ts';

const dir = mkdtempSync(join(tmpdir(), 'reelwire-bridge-')), web = join(dir, 'web'); let hub: Hub;
beforeAll(async () => {
  mkdirSync(join(web, 'assets'), { recursive: true }); writeFileSync(join(web, 'index.html'), '<title>Editor</title>'); writeFileSync(join(web, 'assets', 'index-new.js'), 'export {}'); writeFileSync(join(web, 'manifest.webmanifest'), '{}');
  process.env.REELWIRE_HOME = join(dir, 'home'); const { startHub } = await import('../src/bridge/hub.ts');
  for (let port = 47900; !hub; port++) try { hub = await startHub({ port, web, cli: [] }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e; }
});
afterAll(() => { hub.close(); rmSync(dir, { recursive: true, force: true }); });
const get = async (path: string) => { const r = await fetch(`${hub.url.replace(/\/$/, '')}${path}`); return { status: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), text: await r.text() }; };

it('serves the page for every address of the editor', async () => { for (const path of ['/', '/?debug', '/somewhere']) expect(await get(path)).toMatchObject({ status: 200, type: 'text/html; charset=utf-8', text: '<title>Editor</title>' }); });
it('says that a part of another version is not there, instead of sending the page for good', async () => {
  expect(await get('/assets/index-new.js')).toMatchObject({ status: 200, type: 'text/javascript' }); const old = await get('/assets/index-old.js'); expect(old.status).toBe(404); expect(old.cache).toBeNull();
});
it('names the type of the app description', async () => { expect((await get('/manifest.webmanifest')).type).toBe('application/manifest+json'); });
