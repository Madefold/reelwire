import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { start } from './lib.mjs';

const MEDIA = process.env.REELWIRE_TEST_MEDIA ?? 'e2e/media';
const tmp = mkdtempSync(join(tmpdir(), 'reelwire-mcp-'));
mkdirSync(tmp, { recursive: true });

const results = [];
async function check(name, fn) {
  const t0 = performance.now();
  await fn();
  results.push({ name, ms: Math.round(performance.now() - t0) });
  console.log(`  ok  ${name} (${Math.round(performance.now() - t0)} ms)`);
}

const x = await start({ port: 4793 });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/bridge/cli.js', 'mcp'],
  env: { ...process.env, REELWIRE_PORT: '4793', REELWIRE_HOME: x.home, REELWIRE_NO_OPEN: '1' },
});
const client = new Client({ name: 'claude-code-test', version: '1.0.0' });

try {
  await client.connect(transport);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const textOf = r => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');

  await check('lists all 15 MCP tools', async () => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 15, `expected 15 tools, got ${tools.map(t => t.name).join(', ')}`);
  });

  await check('open_editor confirms connected tab', async () => {
    const r = await call('open_editor');
    assert.ok(!r.isError, textOf(r));
    assert.match(textOf(r), /editor is open/i);
  });

  await check('agent badge turns live with Claude Code name', async () => {
    await x.p.waitForFunction(() => document.querySelector('.status')?.textContent?.includes('Claude Code'), { timeout: 5000 });
  });

  await check('catalog lists built-in effects, transitions, generators and fonts', async () => {
    const r = await call('catalog');
    assert.ok(!r.isError);
    assert.match(textOf(r), /blur/i);
    assert.match(textOf(r), /dissolve/i);
    assert.match(textOf(r), /Inter/);
  });

  await check('list_files lists test media folder', async () => {
    const r = await call('list_files', { folder: MEDIA });
    assert.ok(!r.isError, textOf(r));
    assert.match(textOf(r), /clip60\.mp4/);
  });

  await check('import_media imports multiple files cleanly without OPFS collision', async () => {
    const r = await call('import_media', { paths: [join(MEDIA, 'logo.png'), join(MEDIA, 'tone441.mp3')] });
    assert.ok(!r.isError, textOf(r));
    assert.match(textOf(r), /logo\.png/);
    assert.match(textOf(r), /tone441\.mp3/);
  });

  await check('edit creates timeline atomically and rejects invalid batches without mutating', async () => {
    const bad = await call('edit', { label: 'Bad batch', ops: [{ op: 'addClip', type: 'text', text: { content: 'Should vanish' } }, { op: 'moveClip', clip: 'nope', at: 2 }] });
    assert.equal(bad.isError, true);
    const proj0 = await call('get_project');
    assert.doesNotMatch(textOf(proj0), /Should vanish/);

    const good = await call('edit', {
      label: 'Build MCP scene',
      ops: [
        { op: 'setProject', name: 'MCP Demo', width: 1280, height: 720, fps: 30 },
        { op: 'addClip', id: 'bg1', generator: { type: 'waves' }, at: 0, duration: 4 },
        { op: 'addClip', id: 'bg2', generator: { type: 'gradient' }, at: 4, duration: 4 },
        { op: 'setTransition', clip: 'bg2', type: 'iris', duration: 0.8 },
        { op: 'addClip', id: 't1', type: 'text', textStyle: 'title', text: { content: 'HELLO MCP' }, at: 0.5, duration: 3, animIn: { type: 'pop', duration: 0.4 } },
        { op: 'addCaptions', srt: '1\n00:00:01,000 --> 00:00:03,000\nTesting captions from MCP\n' },
      ],
    });
    assert.ok(!good.isError, textOf(good));
    assert.match(textOf(good), /8s long/);
  });

  await check('create_effect returns GLSL compile error on bad code, then accepts fixed shader', async () => {
    const bad = await call('create_effect', { kind: 'effect', id: 'badfx', name: 'Bad', glsl: 'vec4 effect(vec2 uv){ return oops; }' });
    assert.equal(bad.isError, true);
    assert.match(textOf(bad), /does not compile|oops/i);

    const ok = await call('create_effect', {
      kind: 'effect',
      id: 'warm-sepia',
      name: 'Warm sepia',
      description: 'Soft warm tint.',
      params: [{ name: 'amount', type: 'number', default: 0.6, min: 0, max: 1 }],
      glsl: 'vec4 effect(vec2 uv){ vec4 c = src(uv); float g = dot(c.rgb, vec3(0.299,0.587,0.114)); vec3 sep = vec3(g*1.1, g*0.95, g*0.75); return vec4(mix(c.rgb, sep, amount), c.a); }',
    });
    assert.ok(!ok.isError, textOf(ok));

    const apply = await call('edit', { label: 'Apply warm sepia', ops: [{ op: 'addEffect', clips: ['bg1'], type: 'warm-sepia', params: { amount: 0.7 } }] });
    assert.ok(!apply.isError, textOf(apply));
  });

  await check('look returns a valid JPEG contact sheet image', async () => {
    const r = await call('look', { times: [1, 4, 6] });
    assert.ok(!r.isError, textOf(r));
    const img = r.content.find(c => c.type === 'image');
    assert.ok(img, 'missing image content');
    assert.equal(img.mimeType, 'image/jpeg');
    const buf = Buffer.from(img.data, 'base64');
    assert.ok(buf.length > 5000, `image too small: ${buf.length}`);
    assert.equal(buf[0], 0xff);
    assert.equal(buf[1], 0xd8);
  });

  await check('listen measures silence and loudness on the timeline', async () => {
    const r = await call('listen', { from: 0, to: 3 });
    assert.ok(!r.isError, textOf(r));
    assert.match(textOf(r), /silent|dB/i);
  });

  await check('show moves playhead and selects clips', async () => {
    const r = await call('show', { time: 2, select: ['t1'] });
    assert.ok(!r.isError, textOf(r));
    const st = await x.p.evaluate(() => ({ f: window.ed.frame, sel: window.ed.selection }));
    assert.equal(st.f, 60);
    assert.deepEqual(st.sel, ['t1']);
  });

  await check('history lists labelled agent edits and undoes one step', async () => {
    const list = await call('history', { action: 'list' });
    assert.match(textOf(list), /Apply warm sepia/);
    assert.match(textOf(list), /Build MCP scene/);
    const undo = await call('history', { action: 'undo', steps: 1 });
    assert.match(textOf(undo), /Undid: Apply warm sepia/);
    const redo = await call('history', { action: 'redo', steps: 1 });
    assert.match(textOf(redo), /Redid: Apply warm sepia/);
  });

  await check('export_video renders and saves MP4 to disk, refusing accidental overwrite', async () => {
    const out = join(tmp, 'mcp-demo.mp4');
    const r = await call('export_video', { path: out, height: 360, quality: 'draft', from: 0, to: 4 });
    assert.ok(!r.isError, textOf(r));
    assert.ok(existsSync(out), 'export missing');
    assert.ok(statSync(out).size > 10000);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', out], { encoding: 'utf8' }));
    assert.equal(probe.streams.find(s => s.codec_type === 'video').codec_name, 'h264');

    const dup = await call('export_video', { path: out, height: 360, quality: 'draft', from: 0, to: 2 });
    assert.equal(dup.isError, true);
    assert.match(textOf(dup), /already exists/i);
  });

  await check('script reads what is said and edits by the words', async () => {
    const none = await call('script');
    assert.equal(none.isError, true);
    assert.match(textOf(none), /Call transcribe first/);

    const id = await x.p.evaluate(() => { const m = ed.project.media.find(m => m.name === 'tone441.mp3'), words = 'Hello there. This is um the first line. And this is the last one.'.split(' ').map((text, i) => ({ text, start: i * 0.42, end: i * 0.42 + 0.36 })); ed.learn(m.id, { words, heard: [[0, 6]], language: 'en' }); return m.id; });
    await call('edit', { label: 'Add the voice', ops: [{ op: 'addClip', media: id, at: 0, id: 'voice' }] });
    assert.match(textOf(await call('get_project')), /words known \(en\)/);
    assert.match(textOf(await call('script')), /14 words in 3 lines[^]*\n1 0\.00-0\.78 Hello there\.\n2 0\.84-3\.30 This is um the first line\.\n3 [^]*1 filler word/);

    const wrong = await call('script', { action: 'cut', parts: [{ line: 2, words: 'second line' }] });
    assert.equal(wrong.isError, true);
    assert.match(textOf(wrong), /which says: This is um the first line\./);

    const cut = await call('script', { action: 'cut', parts: [{ line: 1 }, { line: 2, words: 'um' }] });
    assert.ok(!cut.isError, textOf(cut));
    assert.match(textOf(cut), /Cut 3 words[^]*\n1 [\d.-]+ This is the first line\.\n2 [\d.-]+ And this is the last one\.$/);
    assert.match(textOf(await call('script', { action: 'correct', parts: [{ line: 2, words: 'last' }], text: 'final' })), /And this is the final one\./);
    assert.match(textOf(await call('history', { action: 'undo', steps: 2 })), /Undid: Correct "last"[^]*Cut 3 words/);
  });

  await check('export_video saves the sound alone and says so in plain numbers', async () => {
    const out = join(tmp, 'mcp-demo.mp3'), r = await call('export_video', { path: out, from: 0, to: 2 });
    assert.ok(!r.isError, textOf(r));
    assert.match(textOf(r), /mcp-demo\.mp3: 2\.0s, 0\.\d MB/);
  });

  await check('zero browser console/page errors during MCP session', async () => {
    assert.deepEqual(x.errors, [], JSON.stringify(x.errors));
  });
} finally {
  await client.close().catch(() => {});
  await x.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`\nALL ${results.length} MCP CHECKS PASSED`);
