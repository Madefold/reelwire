// Real bundled editor and Android document-start script, with the platform ports
// replaced at the WebView boundary. No device, ad SDK or personal profile.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checks, choose, start } from './lib.mjs';

const x = await start({ port: 4832, phone: true }), { p } = x, { test, done } = checks();
const button = name => p.getByRole('button', { name, exact: true });
const adState = () => p.evaluate(() => window.browse.at(-1));
const back = () => p.evaluate(() => window.studioBack());
const settle = () => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

try {
  await p.addInitScript({ content: `
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Permission denied", "NotAllowedError"); };
    window.browse = [];
    window.StudioBrowse = { postMessage(value) { browse.push(value); } };
    window.StudioPort = { postMessage(data) {
      if (data === 'abort') return;
      if (data === 'finish') { window.finished = true; return; }
      if (typeof data === 'string') {
        window.file = JSON.parse(data);
        window.received = 0;
        window.finished = false;
      } else window.received += data.byteLength;
      queueMicrotask(() => this.onmessage({ data: 'ok' }));
    }};
    ${readFileSync('android/src/main/assets/export.js', 'utf8')}
  ` });
  await p.reload();
  await p.locator('.welcome').waitFor();
  await settle();
  await test('Android omits desktop-only agent controls', async () => {
    assert.equal(await p.getByRole('tab', { name: 'Agent', exact: true }).count(), 0);
    assert.equal(await p.locator('#prompt').count(), 0);
  });
  await test('opening an editing panel or Help ends the browsing placement', async () => {
    assert.equal(await adState(), 'browse');
    await p.getByRole('tab', { name: 'Media', exact: true }).tap();
    await settle();
    assert.equal(await adState(), 'edit');
    await p.getByRole('tab', { name: 'Timeline' }).tap();
    await settle();
    assert.equal(await adState(), 'browse');
    await button('Help and settings').tap();
    await p.getByRole('menuitem', { name: 'Help', exact: true }).tap();
    assert.equal(await p.getByRole('link', { name: 'Privacy policy' }).getAttribute('href'), 'https://reelwire.royalpinto007.com/android-privacy');
    await settle();
    assert.equal(await adState(), 'edit');
  });
  await p.evaluate(() => ed.set({ dialog: null, panel: null }));
  await test('Back unwinds menu, dialog and panel before offering to exit', async () => {
    await p.getByRole('tab', { name: 'Media', exact: true }).tap();
    await button('Help and settings').tap();
    assert.equal(await back(), true);
    await p.locator('.pop').waitFor({ state: 'hidden' });
    await p.locator('.path button').first().tap();
    await p.locator('dialog.projects').waitFor();
    await settle();
    assert.equal(await adState(), 'browse');
    assert.equal(await back(), true);
    await p.locator('dialog.projects').waitFor({ state: 'hidden' });
    assert.equal(await back(), true);
    await p.locator('.app[data-panel=""]').waitFor();
    assert.equal(await back(), false);
  });
  await p.keyboard.press('Escape');
  await p.evaluate(() => ed.set({ dialog: null, panel: null }));
  await test('recording denial explains Android permission recovery and keeps ads away', async () => {
    await p.locator('.welcome').getByRole('button', { name: 'Record' }).tap();
    await p.getByRole('alert').filter({ hasText: 'Android Settings' }).waitFor();
    assert.deepEqual(await p.getByRole('radio').allTextContents(), ['Camera', 'Voice']);
    await settle();
    assert.equal(await adState(), 'edit');
    await back();
    await p.locator('dialog.rec').waitFor({ state: 'hidden' });
  });
  await button('Open the sample').tap();
  await p.waitForFunction(() => ed.length > 0);
  await button('Export').tap();
  const dialog = p.locator('dialog');
  await choose(dialog, 'Format', 'png');
  const save = async () => {
    await p.evaluate(() => { window.finished = false; });
    await dialog.getByRole('button', { name: /^Export .*png$/ }).tap();
    await p.waitForFunction(() => window.finished);
    assert.ok(await p.evaluate(() => file.size > 1000 && file.size === received));
  };
  await test('Android PNG waits for completion and can retry a cancelled save', async () => {
    await save();
    assert.equal(await dialog.isVisible(), true);
    assert.equal(await p.getByText(/in your downloads/).count(), 0);
    await p.evaluate(() => StudioPort.onmessage({ data: 'Save cancelled' }));
    await save();
    await p.evaluate(() => StudioPort.onmessage({ data: 'Storage full' }));
    await dialog.getByText('Storage full').waitFor();
    await save();
    await p.evaluate(() => StudioPort.onmessage({ data: 'ok' }));
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await p.getByText(/in your downloads/).count(), 0);
  });
  await test('the Android export view does not claim the suggested filename was used', async () => {
    await button('Export').tap();
    await choose(dialog, 'Format', 'wav');
    await p.evaluate(() => { window.finished = false; });
    await dialog.getByRole('button', { name: /^Export .*wav$/ }).tap();
    await p.waitForFunction(() => window.finished);
    await p.evaluate(() => StudioPort.onmessage({ data: 'ok' }));
    await dialog.getByText('Saved to your device', { exact: true }).waitFor();
    assert.ok(!(await dialog.innerText()).includes(await p.evaluate(() => file.name)));
  });
  assert.deepEqual(x.errors, []);
  done();
} finally { await x.close(); }
