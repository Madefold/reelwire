import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./src/main/assets/export.js', import.meta.url), 'utf8');
function editor(main = true) {
  const calls = [];
  const StudioPort = { postMessage: message => calls.push(message) };
  const window = { StudioPort };
  runInNewContext(source, { window, top: main ? window : {}, StudioPort });
  return { calls, save: window.saveStudioFile, reply: async (data = 'ok') => {
    StudioPort.onmessage({ data });
    await new Promise(resolve => setImmediate(resolve));
  } };
}

test('subframes have no save helper', () => assert.equal(editor(false).save, undefined));

test('one chunk at a time, including the last partial chunk', async () => {
  const { save, calls, reply } = editor();
  const file = new Blob([new Uint8Array(700000).fill(17)], { type: 'video/mp4' });
  const done = save(file, 'cut.mp4');
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls.shift()), { name: 'cut.mp4', size: file.size, type: file.type });
  await assert.rejects(save(file, 'other.mp4'), /previous file/);
  for (const length of [262144, 262144, 175712]) {
    await reply();
    assert.equal(calls.length, 1);
    const chunk = calls.shift();
    assert.equal(chunk.byteLength, length);
    assert.ok(new Uint8Array(chunk).every(n => n === 17));
  }
  await reply();
  assert.deepEqual(calls, ['finish']);
  await reply();
  await done;
});

test('cancellation and write errors release the next save', async () => {
  const { save, calls, reply } = editor();
  for (const reason of ['Save cancelled', 'Storage full']) {
    const done = assert.rejects(save(new Blob(['data']), 'clip.txt'), new RegExp(reason));
    assert.equal(JSON.parse(calls.shift()).name, 'clip.txt');
    await reply(reason);
    await done;
    assert.equal(calls.shift(), 'abort');
  }
});

test('only browsing state crosses the separate ad channel and changes are batched', () => {
  const messages = [];
  let visible = false, typing = false, frame, dirty;
  const window = { StudioBrowse: { postMessage: value => messages.push(value) } };
  const document = {
    querySelector: selector => selector.includes('input:focus') ? typing : visible,
    addEventListener() {},
  };
  runInNewContext(source, {
    window, top: window, document,
    MutationObserver: class { constructor(fn) { dirty = fn; } observe() {} },
    requestAnimationFrame(fn) { assert.equal(frame, undefined); frame = fn; },
  });
  function flush() { const fn = frame; frame = undefined; fn(); }
  flush();
  visible = true;
  dirty(); dirty(); flush();
  dirty(); flush();
  typing = true;
  dirty(); flush();
  typing = false; visible = false;
  dirty(); flush();
  assert.deepEqual(messages, ['edit', 'browse', 'edit']);
});

test('no browsing messages from subframes', () => {
  const window = { StudioBrowse: { postMessage() { assert.fail('unexpected message'); } } };
  runInNewContext(source, { window, top: {} });
});

test('WebView can capture on devices with a camera and microphone without requiring either at install', () => {
  const manifest = readFileSync(new URL('./src/main/AndroidManifest.xml', import.meta.url), 'utf8');
  for (const name of ['CAMERA', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS']) {
    assert.ok(manifest.includes('android.permission.' + name + '"'), name);
  }
  for (const feature of ['camera', 'camera.any', 'microphone']) {
    assert.ok(manifest.includes('android.hardware.' + feature + '" android:required="false"'), feature);
  }
});

test('release placements match the publisher declared by the website', () => {
  const settings = readFileSync(new URL('./studio.properties', import.meta.url), 'utf8');
  const ids = Object.fromEntries(settings.trim().split(/\r?\n/).map(line => line.split('=')));
  const publisher = /^ca-app-(pub-\d{16})~\d{10}$/.exec(ids.adsId)?.[1];
  assert.ok(publisher, 'expected an AdMob app ID');
  assert.notEqual(publisher, 'pub-3940256099942544', 'release should not use the demo account');
  for (const unit of [ids.banner, ids.reward]) assert.match(unit, new RegExp(`^ca-app-${publisher}/[0-9]{10}$`));
  assert.notEqual(ids.banner, ids.reward);
  const sellers = readFileSync(new URL('../public/app-ads.txt', import.meta.url), 'utf8');
  assert.ok(sellers.split(/\r?\n/).includes(`google.com, ${publisher}, DIRECT, f08c47fec0942fa0`));
});
