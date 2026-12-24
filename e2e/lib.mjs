import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** Chrome draws with the picture chip of this computer. Where there is none, as on GitHub, REELWIRE_TEST_GPU=none lets the processor do it, about ten times slower. */
export const SLOW = process.env.REELWIRE_TEST_GPU === 'none';
const DRAW = ['--ignore-gpu-blocklist', ...(SLOW ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-gpu', ...(process.platform === 'linux' ? ['--use-gl=angle', '--use-angle=gl-egl'] : [])])];
/** REELWIRE_TEST_BROWSER=firefox runs the checks there. Get it with "npx playwright-core install firefox". */
export const FIREFOX = process.env.REELWIRE_TEST_BROWSER === 'firefox';
/** A real Chrome without a window, with its own profile in `dir`. It has scrollbars, as most computers do. */
export async function chrome(dir, { args = [], ...o } = {}) {
  const { chromium, firefox } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
  if (FIREFOX) { const c = await firefox.launchPersistentContext(dir, { headless: true, viewport: { width: 1440, height: 900 }, acceptDownloads: true, firefoxUserPrefs: { 'dom.events.testing.asyncClipboard': true, 'network.dns.localDomains': 'reelwire.test', 'dom.securecontext.allowlist': 'reelwire.test', 'dom.serviceWorkers.testing.enabled': true }, ...o, isMobile: undefined }); c.grantPermissions = async () => {}; return c; }
  return chromium.launchPersistentContext(dir, { channel: 'chrome', headless: true, args: [...DRAW, ...args], ignoreDefaultArgs: ['--disable-gpu', '--hide-scrollbars'], viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...o });
}

/**
 * Starts Reelwire on a free port with its own home folder, and a real Chrome with its own profile.
 * `phone` gives it a small screen, fingers and a dense display.
 * With `models` the speech models that were downloaded stay for the next time. They belong to the address, so use the same port.
 * With `keep` the browser stores the editor's own files, as it does for people. All other checks leave that out, so that nothing runs beside them.
 */
export async function start({ port = 4799, home, phone = false, viewport = phone ? { width: 360, height: 740 } : { width: 1440, height: 900 }, page = true, models = false, keep = false, args = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'reelwire-e2e-')), H = home ?? join(dir, 'home'), url = `http://localhost:${port}`;
  const bridge = spawn(process.execPath, ['dist/bridge/cli.js', '--no-open'], { env: { ...process.env, REELWIRE_PORT: String(port), REELWIRE_HOME: H, REELWIRE_NO_OPEN: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${url}/health`)).ok) break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  if (!page) return { url, port, home: H, dir, bridge, close: async () => { bridge.kill(); rmSync(dir, { recursive: true, force: true }); } };
  const ctx = await chrome(models ? resolve(process.env.REELWIRE_TEST_MODELS ?? 'e2e/models', String(port)) : join(dir, 'profile'), { args, viewport, ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}), serviceWorkers: keep ? 'allow' : 'block' });
  const p = ctx.pages()[0] ?? await ctx.newPage(), errors = []; p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`${url}/?debug`); await p.waitForFunction(() => window.ed && !window.ed.loading);
  if (models) { await p.evaluate(async () => { localStorage.clear(); sessionStorage.clear(); for (const d of await indexedDB.databases()) indexedDB.deleteDatabase(d.name); const root = await navigator.storage.getDirectory(); for await (const n of root.keys()) await root.removeEntry(n, { recursive: true }).catch(() => {}); }); await p.goto(`${url}/?debug`); await p.waitForFunction(() => window.ed && !window.ed.loading); }
  return { url, port, home: H, dir, bridge, ctx, p, errors, close: async () => { await ctx.close(); bridge.kill(); rmSync(dir, { recursive: true, force: true }); } };
}

/** Imports files the way a person does, and waits until they are there. */
export async function add(p, ...files) {
  if (!(await p.getByRole('button', { name: 'Import files' }).isVisible())) await p.getByRole('tab', { name: 'Media', exact: true }).click();
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: 'Import files' }).click()]); await fc.setFiles(files); await p.waitForTimeout(50); await p.waitForFunction(() => !ed.importing, null, { timeout: 60000 });
}
/** Where something is, once it has stopped moving. A panel may still be scrolling to the spoken word. */
export const still = l => l.first().evaluate(el => new Promise(ok => { let was, same = 0; const look = () => { const { x, y, width, height } = el.getBoundingClientRect(); same = was?.x === x && was.y === y ? same + 1 : 0; was = { x, y }; if (same > 2) ok({ x, y, width, height }); else requestAnimationFrame(look); }; look(); }));
/** Picks an option of a dropdown the way a person does. `where` is a page or a part of it. */
export async function choose(where, name, id) { const b = where.getByRole('combobox', { name }).first(); await b.click(); await (where.page?.() ?? where).locator(`.pop [role=option][data-value="${id}"]`).click(); }
/** Runs named checks and remembers which ones failed. `only: 'chrome'` is for what the test tool cannot do in Firefox. */
export function checks() {
  const bad = [];
  return { bad, test: async (name, f, { only } = {}) => { if (only && FIREFOX) return console.log(`  --    ${name} (only in Chrome)`); const t = Date.now(); try { const r = await f(); console.log(`  ok    ${name}${r !== undefined ? '  ' + JSON.stringify(r) : ''} (${Date.now() - t} ms)`); } catch (e) { bad.push(name); console.log(`  FAIL  ${name}: ${e.message.split('\n').slice(0, 6).join(' | ')}`); } }, done: () => { if (bad.length) { console.log(`${bad.length} failed: ${bad.join('; ')}`); process.exitCode = 1; } else console.log('ok: everything passed'); } };
}
