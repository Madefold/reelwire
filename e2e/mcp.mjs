import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { start } from './lib.mjs';
import { media } from './media.mjs';

const MEDIA = process.env.REELWIRE_TEST_MEDIA ?? (await media());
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

  await check('lists all 19 MCP tools', async () => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 19, `expected 19 tools, got ${tools.map(t => t.name).join(', ')}`);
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

  await check('a font file can be imported and used in a text', async () => {
    const r = await call('import_media', { paths: [resolve('node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2')] }); assert.ok(!r.isError, textOf(r)); assert.match(textOf(r), /font:"anton latin 400 normal"/); assert.match(textOf(await call('catalog')), /FONTS: .*, anton latin 400 normal/);
    const write = font => call('edit', { label: 'Own font', ops: [{ op: 'addClip', type: 'text', text: { content: 'In our own font', font }, at: 0 }] }), bad = await write('Anton Latin'); assert.equal(bad.isError, true); assert.match(textOf(bad), /anton latin 400 normal/);
    const good = await write('anton latin 400 normal'); assert.ok(!good.isError, textOf(good)); assert.ok(!(await call('history', { action: 'undo' })).isError);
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

  const opened = () => x.p.evaluate(() => ({ id: ed.project.id, name: ed.project.name, size: [ed.project.width, ed.project.height], tracks: JSON.stringify(ed.project.tracks) })), finished = async r => { while (/Call wait with job (\d+)/.test(textOf(r))) r = await call('wait', { job: Number(/Call wait with job (\d+)/.exec(textOf(r))[1]) }); assert.ok(!r.isError, textOf(r)); return textOf(r); }, refused = async (name, args, why) => { const r = await call(name, args); assert.equal(r.isError, true, textOf(r)); assert.match(textOf(r), why); };
  const probe = file => { const v = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file], { encoding: 'utf8' })).streams; return [v.find(s => s.width).width, v.find(s => s.width).height, v.some(s => s.codec_type === 'audio')]; };

  await check('projects lists, copies, opens and starts projects, and saves the open one', async () => {
    const first = await opened(), list = textOf(await call('projects', { action: 'list' }));
    assert.match(list, new RegExp(`^\\[${first.id}\\] "MCP Demo" [\\d.]+s 1280x720, changed \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d, open now`, 'm'));
    const copy = /\[(prj_\w+)\] "Second try"/.exec(textOf(await call('projects', { action: 'duplicate', name: 'Second try' })))[1];
    assert.equal((await opened()).id, first.id, 'a copy does not open by itself');
    assert.match(textOf(await call('get_project', { project: copy })), /^Project \[prj_\w+\] "Second try"[^]*HELLO MCP/);
    await refused('look', { project: 'prj_nope' }, /There is no project "prj_nope"\. Call projects/); await refused('projects', { action: 'open' }, /Which project\?/);
    assert.match(textOf(await call('projects', { action: 'open', project: copy })), /"Second try" [^]* is open now/);
    await call('edit', { label: 'Change the copy', ops: [{ op: 'deleteClips', clips: ['t1'] }] });
    assert.match(textOf(await call('projects', { action: 'new', name: 'From an agent' })), /"From an agent" 0\.0s 1920x1080/); assert.equal((await opened()).name, 'From an agent');
    assert.doesNotMatch(textOf(await call('get_project', { project: copy })), /HELLO MCP/); await call('projects', { action: 'open', project: first.id });
    assert.deepEqual(await opened(), first, 'the first project is as it was left');
  });

  const film = JSON.parse(readFileSync(join(MEDIA, 'interview.json'), 'utf8'));
  await check('shorts finds the good parts of a talk and makes tall projects of them', async () => {
    await call('projects', { action: 'new', name: 'Long talk' }); const id = /\[(m_\w+)\]/.exec(textOf(await call('import_media', { paths: [join(MEDIA, 'interview.mp4')] })))[1]; await call('edit', { label: 'Add the talk', ops: [{ op: 'addClip', media: id }] });
    await refused('shorts', {}, /Call transcribe first/); await x.p.evaluate(({ id, words, duration }) => ed.learn(id, { words, heard: [[0, duration]], language: 'en' }), { id, ...film });
    const list = textOf(await call('shorts')); assert.match(list, /^2 parts can stand alone[^]*\n1\. [\d.]+-[\d.]+s, \d+s: "[^"]+\?"\n2\. /); const parts = [...list.matchAll(/^\d\. ([\d.]+)-([\d.]+)s, \d+s: "([^"]+)"/gm)].map(([, a, b, name]) => ({ from: Number(a), to: Number(b), name })), was = await opened();
    await refused('shorts', { make: [{ from: 20, to: 10 }] }, /Part 1 of make needs a from and a later to/); await refused('shorts', { make: [{ from: 0, to: 20 }], style: 'nope' }, /nope/);
    const made = await finished(await call('shorts', { make: [{ from: parts[0].from, to: parts[0].to }, { from: 30, to: 50, name: 'My own part' }], style: 'caption-box' })), ids = [...made.matchAll(/^\d\. \[(prj_\w+)\] "([^"]+)" [\d.]+s 1080x1920$/gm)];
    assert.deepEqual(ids.map(m => m[2]), [parts[0].name, 'My own part'], made); assert.deepEqual(await opened(), was, 'the long video is open and as it was');
    assert.match(textOf(await call('shorts')), new RegExp(`made before: project \\[${ids[0][1]}\\]`)); assert.match(await finished(await call('shorts', { make: [{ from: parts[0].from, to: parts[0].to }] })), /made before and left as it is/);
    assert.match(textOf(await call('get_project', { project: ids[1][1] })), new RegExp(`a short of project \\[${was.id}\\]`));
    const seen = await call('look', { project: ids[0][1], count: 4 }); assert.ok(!seen.isError, textOf(seen)); assert.ok(Buffer.from(seen.content.find(c => c.type === 'image').data, 'base64').length > 20000);
    const out = join(tmp, 'short.mp4'); await finished(await call('export_video', { path: out, project: ids[0][1], quality: 'draft', height: 540, to: 3 })); assert.deepEqual(probe(out), [540, 960, true]); assert.deepEqual(await opened(), was);
    await x.p.getByRole('tab', { name: 'Shorts' }).click(); await x.p.getByRole('article', { name: 'My own part' }).waitFor({ timeout: 5000 }); await x.p.getByRole('tab', { name: 'Media' }).click();
  });

  await check('follow_faces fills a tall frame and keeps whoever talks in it', async () => {
    await refused('follow_faces', {}, /fit into the frame/); await call('edit', { label: 'Make it vertical', ops: [{ op: 'setProject', width: 1080, height: 1920 }] }); await refused('follow_faces', { clips: ['nope'] }, /No clip "nope"/);
    assert.match(await finished(await call('follow_faces')), /stays on the face/); const { fit, moves } = await x.p.evaluate(() => { const c = ed.project.tracks[0].clips[0]; return { fit: c.fit, moves: c.keyframes.x?.length ?? 0 }; }); assert.equal(fit, 'cover'); assert.ok(moves > 10, `${moves} keyframes`);
    assert.match(textOf(await call('history', { action: 'list' })), /^1\. Follow the face \(claude-code-test|^1\. Follow the face \(Claude Code/);
  });

  await check('edit makes clips equally loud and lets music step back for voices', async () => {
    await call('projects', { action: 'new', name: 'Loudness' }); const made = await call('import_media', { paths: [join(MEDIA, 'talk.mp4'), join(MEDIA, 'soft.wav'), join(MEDIA, 'pad.wav')] }), [talk, soft, pad] = textOf(made).match(/\[[^\]]+\]/g).map(s => s.slice(1, -1));
    await call('edit', { label: 'Place', ops: [{ op: 'addClip', id: 'T', media: talk }, { op: 'addClip', id: 'S', media: soft, at: 22 }, { op: 'addClip', id: 'P', media: pad, at: 0, duck: 12 }] });
    const mixed = await call('edit', { label: 'x', ops: [{ op: 'matchVolume' }, { op: 'split', at: 2 }] }); assert.ok(mixed.isError); assert.match(textOf(mixed), /in a call of its own/);
    const done = textOf(await call('edit', { label: 'Same loudness', ops: [{ op: 'matchVolume' }] })), volume = id => Number(done.match(new RegExp(`\\b${id} ([\\d.]+)`))?.[1]); assert.ok(volume('T') < 1 && volume('S') > 3, done); assert.ok(Number.isNaN(volume('P')), 'music that steps back stays as it is');
    const p = textOf(await call('get_project')); assert.match(p, /\[P\].*duck=12/); assert.match(textOf(await call('edit', { label: 'x', ops: [{ op: 'matchVolume' }] })), /equally loud already/); const gone = await call('edit', { label: 'x', ops: [{ op: 'matchVolume', clips: ['nope'] }] }); assert.ok(gone.isError); assert.match(textOf(gone), /nope/);
  });

  await check('review finds what is easily missed and repairs it as one step', async () => {
    const quiet = (await opened()).id; await call('projects', { action: 'new', name: 'Rough cut' }); const id = /\[(m_\w+)\]/.exec(textOf(await call('import_media', { paths: [join(MEDIA, 'talk.mp4')] })))[1];
    await call('edit', { label: 'Rough cut', ops: [{ op: 'setProject', width: 1080, height: 1920 }, { op: 'addClip', id: 'A', media: id, duration: 8, volume: 0.05 }, { op: 'addClip', id: 'B', media: id, in: 10, duration: 6, at: 10, volume: 0.05 }, { op: 'addClip', id: 'T', type: 'text', at: 1, duration: 3, y: 0.42, text: { content: 'Down here' } }] });
    const first = textOf(await call('review')); assert.match(first, /^empty: Nothing to see for 2 s\. At 8s\. fix would close the gap\.$/m); assert.match(first, /^bars: 2 clips leave empty bars\. At 0\.6s \[A\], 10\.6s \[B\]\./m); assert.match(first, /^covered: .*\[T\]/m); assert.match(first, /^quiet: The voice is too quiet/m);
    const some = textOf(await call('review', { fix: ['empty'] })); assert.match(some, /^Done: close the gap\.\n/); assert.doesNotMatch(some, /^empty/m); assert.match(some, /^bars/m); assert.match(textOf(await call('history', { action: 'list' })), /^1\. Close the gap \(/);
    assert.match(textOf(await call('review', { fix: ['all'] })), /^Done: fill the frame, move text clear of the buttons, match volume\. The sides are cut off now, so call follow_faces if somebody talks\.\nNothing is wrong\.$/); assert.match(textOf(await call('review', { fix: ['all'] })), /^There was nothing to repair\.\nNothing is wrong\.$/);
    const p = textOf(await call('get_project')); assert.match(p, /\[B\] 8-14s/); assert.ok(!(await call('review', { project: quiet })).isError); await refused('review', { project: quiet, fix: ['all'] }, /Open "Loudness" with projects first/);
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
