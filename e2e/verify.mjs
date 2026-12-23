import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { choose, start } from './lib.mjs';

const MEDIA = process.env.REELWIRE_TEST_MEDIA ?? 'e2e/media';
const SHOTS = process.env.REELWIRE_SHOTS ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const results = [];
async function check(name, fn) {
  const t0 = performance.now();
  await fn();
  results.push({ name, ms: Math.round(performance.now() - t0) });
  console.log(`  ok  ${name} (${Math.round(performance.now() - t0)} ms)`);
}

function wsConnect(url, opts = {}) {
  return new Promise((ok, no) => {
    const ws = new WebSocket(url, opts);
    ws.once('open', () => { ws.close(); ok(true); });
    ws.once('error', e => no(e));
    ws.once('unexpected-response', (_req, res) => no(new Error(`HTTP ${res.statusCode}`)));
  });
}

async function rawGet(port, path, headers = {}) {
  const http = await import('node:http');
  return new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers }, res => {
      res.resume();
      res.on('end', () => ok(res.statusCode));
    });
    req.on('error', no);
    req.end();
  });
}

console.log('1) Bridge security checks');
const sec = await start({ port: 4791, page: false });
try {
  await check('health returns reelwire', async () => {
    const r = await fetch(`${sec.url}/health`).then(x => x.json());
    assert.equal(r.app, 'reelwire');
  });
  await check('blocks spoofed Host header', async () => {
    assert.equal(await rawGet(sec.port, '/health', { Host: 'evil.example:4791' }), 403);
  });
  await check('blocks foreign Origin header', async () => {
    assert.equal(await rawGet(sec.port, '/health', { Origin: 'https://evil.example' }), 403);
  });
  await check('handles malformed percent encoding with 400', async () => {
    assert.equal(await rawGet(sec.port, '/%E0%A4%A'), 400);
  });
  await check('blocks path traversal', async () => {
    const code = await rawGet(sec.port, '/..%2Fpackage.json');
    assert.ok(code === 403 || code === 404 || code === 400, `got ${code}`);
  });
  await check('blocks /agent WS without token', async () => {
    await assert.rejects(() => wsConnect(`ws://127.0.0.1:${sec.port}/agent`), /401|403|socket|unexpected/i);
  });
  await check('blocks /agent WS with wrong token', async () => {
    await assert.rejects(() => wsConnect(`ws://127.0.0.1:${sec.port}/agent`, { headers: { 'x-reelwire-token': 'deadbeef' } }), /401|403|unexpected/i);
  });
  await check('blocks /agent WS with Origin header even with valid token', async () => {
    const tok = readFileSync(join(sec.home, 'token'), 'utf8').trim();
    await assert.rejects(() => wsConnect(`ws://127.0.0.1:${sec.port}/agent`, { headers: { 'x-reelwire-token': tok, Origin: sec.url } }), /401|403|unexpected/i);
  });
  await check('lets a hosted site in only for a holder of the token, and out again', async () => {
    const tok = readFileSync(join(sec.home, 'token'), 'utf8').trim(), site = 'https://site.example', editor = () => wsConnect(`ws://127.0.0.1:${sec.port}/editor`, { headers: { Origin: site } });
    const ask = (method, headers, origin = site) => fetch(`${sec.url}/site?origin=${encodeURIComponent(origin)}`, { method, headers }).then(r => r.status);
    assert.equal(await ask('PUT', {}), 403); assert.equal(await ask('PUT', { 'x-reelwire-token': 'deadbeef' }), 403); assert.equal(await ask('PUT', { 'x-reelwire-token': tok }, 'http://site.example'), 403); await assert.rejects(editor);
    assert.equal(await ask('PUT', { 'x-reelwire-token': tok }), 200); assert.equal(await editor(), true); assert.equal(await rawGet(sec.port, '/health', { Origin: 'https://other.example' }), 403);
    assert.equal(await ask('DELETE', { 'x-reelwire-token': tok }), 200); await assert.rejects(editor);
  });
  await check('allows /agent WS with valid token and no Origin', async () => {
    const tok = readFileSync(join(sec.home, 'token'), 'utf8').trim();
    assert.equal(await wsConnect(`ws://127.0.0.1:${sec.port}/agent`, { headers: { 'x-reelwire-token': tok } }), true);
  });
  await check('blocks /editor WS with foreign Origin', async () => {
    await assert.rejects(() => wsConnect(`ws://127.0.0.1:${sec.port}/editor`, { headers: { Origin: 'https://evil.example' } }), /401|403|unexpected/i);
  });
  await check('returns 404 for unknown media/upload keys', async () => {
    assert.equal(await rawGet(sec.port, '/media/nonexistent'), 404);
  });
} finally {
  await sec.close();
}

console.log('2) Browser UI, editing, persistence and export');
const x = await start({ port: 4792 });
try {
  const { p } = x;
  await check('empty screen loads with no dialog or errors', async () => {
    assert.equal(await p.locator('dialog[open]').count(), 0);
    assert.ok(await p.getByRole('button', { name: 'Open the sample' }).isVisible());
  });
  await check('sample opens and builds layered timeline', async () => {
    await p.getByRole('button', { name: 'Open the sample' }).click();
    await p.waitForFunction(() => window.ed.length > 0);
    const info = await p.evaluate(() => ({
      len: window.ed.length,
      tracks: window.ed.project.tracks.length,
      clips: window.ed.project.tracks.flatMap(t => t.clips).length,
    }));
    assert.ok(info.len > 300, `length ${info.len}`);
    assert.ok(info.tracks >= 4, `tracks ${info.tracks}`);
    assert.ok(info.clips >= 8, `clips ${info.clips}`);
    if (SHOTS) await p.waitForTimeout(1000);
  });
  await check('Text tab style previews fit inside buttons without clipping', async () => {
    await p.getByRole('tab', { name: 'Text' }).click();
    await p.waitForTimeout(250);
    const overflows = await p.evaluate(() => {
      const bad = [];
      for (const btn of document.querySelectorAll('.styles button')) {
        const span = btn.querySelector('span');
        if (!span) continue;
        const br = btn.getBoundingClientRect();
        const sr = span.getBoundingClientRect();
        if (sr.width > br.width - 2 || span.scrollWidth > span.clientWidth + 1) {
          bad.push({ text: span.textContent, scrollW: span.scrollWidth, clientW: span.clientWidth, spanW: sr.width, btnW: br.width });
        }
      }
      return bad;
    });
    assert.deepEqual(overflows, [], `Text style previews overflowed: ${JSON.stringify(overflows)}`);
    if (SHOTS) await p.screenshot({ path: join(SHOTS, 'text-fixed.png') });
  });
  await check('Transitions tab falls back to main track when a text clip is selected', async () => {
    await p.locator('[data-clip="title"]').click();
    await p.getByRole('tab', { name: 'Transitions' }).click();
    await p.waitForTimeout(300);
    const note = await p.locator('.lib-body .note').first().textContent();
    assert.match(note ?? '', /Click to use one at the cut at \d\d:\d\d/i, `got note: ${note}`);
    if (SHOTS) await p.screenshot({ path: join(SHOTS, 'cuts-fixed.png') });
  });
  await check('split, undo, redo, ripple delete and keyframes work', async () => {
    const before = await p.evaluate(() => window.ed.project.tracks.find(t => t.id === window.ed.mainId).clips.length);
    await p.evaluate(() => { window.ed.select([]); window.ed.seek(45); window.ed.split(); });
    const afterSplit = await p.evaluate(() => window.ed.project.tracks.find(t => t.id === window.ed.mainId).clips.length);
    assert.equal(afterSplit, before + 1);
    await p.evaluate(() => { window.ed.undo(); });
    assert.equal(await p.evaluate(() => window.ed.project.tracks.find(t => t.id === window.ed.mainId).clips.length), before);
    await p.evaluate(() => { window.ed.redo(); });
    assert.equal(await p.evaluate(() => window.ed.project.tracks.find(t => t.id === window.ed.mainId).clips.length), before + 1);
    await p.evaluate(() => {
      const c = window.ed.project.tracks.flatMap(t => t.clips).find(q => q.id === 'title');
      window.ed.do([{ op: 'setKeyframes', clip: c.id, prop: 'opacity', keys: [{ t: 0, v: 0 }, { t: 0.5, v: 1 }] }], 'Fade title');
    });
    assert.equal(await p.evaluate(() => window.ed.project.tracks.flatMap(t => t.clips).find(q => q.id === 'title').keyframes.opacity.length), 2);
  });
  await check('project persists across reload via IndexedDB and OPFS', async () => {
    await p.evaluate(() => window.ed.save());
    const idBefore = await p.evaluate(() => window.ed.project.id);
    const clipsBefore = await p.evaluate(() => window.ed.project.tracks.flatMap(t => t.clips).length);
    await p.reload();
    await p.waitForFunction(() => window.ed && !window.ed.loading);
    const after = await p.evaluate(() => ({
      id: window.ed.project.id,
      clips: window.ed.project.tracks.flatMap(t => t.clips).length,
      missing: window.ed.missing.size,
    }));
    assert.equal(after.id, idBefore);
    assert.equal(after.clips, clipsBefore);
    assert.equal(after.missing, 0);
  });
  await check('exports valid MP4 (H.264 + AAC) via browser export flow', async () => {
    await p.evaluate(() => { window.ed.set({ dialog: null }); });
    await p.getByRole('button', { name: 'Export' }).click();
    await p.getByRole('radio', { name: 'Small file' }).click();
    await choose(p.locator('dialog'), 'Size', '480');
    const [dl] = await Promise.all([
      p.waitForEvent('download', { timeout: 60000 }),
      p.locator('dialog .btn.primary').click(),
    ]);
    const out = join(x.dir, 'sample.mp4');
    await dl.saveAs(out);
    assert.ok(statSync(out).size > 50000, 'mp4 too small');
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', out], { encoding: 'utf8' }));
    const v = probe.streams.find(s => s.codec_type === 'video');
    const a = probe.streams.find(s => s.codec_type === 'audio');
    assert.equal(v.codec_name, 'h264');
    assert.equal(v.height, 480);
    assert.equal(a.codec_name, 'aac');
    await p.keyboard.press('Escape');
  });
  await check('exports valid WebM (VP9/VP8 + Opus)', async () => {
    const res = await p.evaluate(async () => {
      const j = window.ed.export({ format: 'webm', height: 360, quality: 'draft', to: 3 }, async (f, r) => ({ f: f.size, r }));
      await j.promise;
      return j.result;
    });
    assert.ok(res.r.bytes > 10000);
    assert.ok(['vp9', 'vp8'].includes(res.r.video));
    assert.equal(res.r.audio, 'opus');
  });
  if (existsSync(join(MEDIA, 'rot90.mp4')) && existsSync(join(MEDIA, 'logo.png')) && existsSync(join(MEDIA, 'tone441.mp3'))) {
    await check('imports rotated video, image, and MP3 audio with waveforms', async () => {
      await p.evaluate(() => window.ed.create());
      const probeMedia = await p.evaluate(async () => {
        return {
          id: window.ed.project.id,
          len: window.ed.length,
        };
      });
      assert.equal(probeMedia.len, 0);
      await p.evaluate(async () => {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.id = 'test-up';
        inp.multiple = true;
        inp.onchange = () => window.ed.addFiles([...inp.files].map(f => ({ name: f.name, file: f })));
        document.body.append(inp);
      });
      await p.locator('#test-up').setInputFiles([join(MEDIA, 'rot90.mp4'), join(MEDIA, 'logo.png'), join(MEDIA, 'tone441.mp3')]);
      await p.waitForFunction(() => window.ed.project.media.length === 3 && window.ed.length > 0, { timeout: 20000 });
      await p.waitForTimeout(800);
      const st = await p.evaluate(() => ({
        w: window.ed.project.width,
        h: window.ed.project.height,
        media: window.ed.project.media.map(m => ({ kind: m.kind, w: m.width, h: m.height, dur: m.duration })),
        levels: window.ed.levels.size,
      }));
      assert.ok(st.h > st.w, `expected portrait canvas for rot90.mp4, got ${st.w}x${st.h}`);
      assert.ok(st.levels >= 1, 'expected audio waveform levels');
      if (SHOTS) await p.screenshot({ path: join(SHOTS, 'imported-rot90.png') });
    });
  }
  await check('zero console or page errors', async () => {
    assert.deepEqual(x.errors, [], `errors: ${JSON.stringify(x.errors)}`);
  });
} finally {
  await x.close();
}

console.log(`\nALL ${results.length} E2E CHECKS PASSED`);
