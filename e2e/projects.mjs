// The list of projects: pictures, copies, deleting, and backups that come back on another computer or can be opened without Reelwire.
// Usage: node e2e/projects.mjs (makes its own media)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { add, checks, start } from './lib.mjs';
import { media } from './media.mjs';

const M = await media(), x = await start({ port: Number(process.env.PORT ?? 4782) }), { p } = x, { test, done } = checks(), wait = ms => p.waitForTimeout(ms), D = join(x.dir, 'files'); mkdirSync(D);
const button = name => p.getByRole('button', { name, exact: true }), list = async () => { if (!(await p.locator('dialog.projects').count())) await button('Projects').click(); await p.locator('dialog.projects').waitFor(); await wait(150); }, tile = name => p.locator('.projects li').filter({ has: p.getByRole('heading', { name, exact: true }) }), names = () => p.locator('.projects h4').allTextContents(), now = () => p.evaluate(() => ({ id: ed.project.id, name: ed.project.name }));
const more = async (name, what) => { await tile(name).getByRole('button', { name: `More for ${name}` }).click(); await p.getByRole('menuitem', { name: what }).click(); }, saved = id => p.evaluate(async id => { const d = await new Promise(ok => { const r = indexedDB.open('reelwire', 1); r.onsuccess = () => ok(r.result); }); return new Promise(ok => { const r = d.transaction('projects').objectStore('projects').get(id); r.onsuccess = () => { d.close(); ok(r.result?.project); }; }); }, id);
const files = () => p.evaluate(async () => { const out = {}, d = await (await navigator.storage.getDirectory()).getDirectoryHandle('media', { create: true }); for await (const [k, h] of d.entries()) out[k] = (await h.getFile()).size; return out; }), backup = async (name, to) => { const [d] = await Promise.all([p.waitForEvent('download'), more(name, 'Save a backup')]); const f = join(D, to ?? d.suggestedFilename()); await d.saveAs(f); return f; };
const openFile = async f => { const [c] = await Promise.all([p.waitForEvent('filechooser'), button('Open a backup').click()]); await c.setFiles(f); }, frame = () => p.evaluate(async () => { const b = await createImageBitmap(await ed.work.call('still', 60)), g = new OffscreenCanvas(32, 18).getContext('2d'); g.drawImage(b, 0, 0, 32, 18); return [...g.getImageData(0, 0, 32, 18).data]; });
const sure = () => p.getByRole('dialog', { name: /^Delete/ }).getByRole('button', { name: 'Delete' }).click();
const film = async () => { await p.evaluate(() => ed.create()); await add(p, join(M, 'talk.mp4'), join(M, 'beat.wav')); await p.evaluate(() => { const [v, a] = ed.project.media; ed.run([{ op: 'setProject', name: 'Ferien in Köln 🎬' }, ...(ed.length ? [] : [{ op: 'addClip', media: v.id }]), { op: 'addClip', media: a.id, at: 1, duration: 3 }, { op: 'addClip', type: 'text', text: { content: 'नमस्ते' }, at: 1, duration: 4 }], 'x'); ed.learn(v.id, { words: [{ text: 'Hello', start: 1, end: 1.4 }], heard: [[0, 5]], language: 'en' }); }); await p.evaluate(() => ed.save()); };

await test('the list shows a picture, the length and what is open now', async () => {
  await film(); await list(); const t = Date.now(); await p.waitForFunction(() => [...document.querySelectorAll('.projects .shot canvas')].some(c => c.width > 300)); const took = Date.now() - t;
  const seen = await tile('Ferien in Köln 🎬').locator('canvas').evaluate(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let lo = 255, hi = 0; for (let i = 0; i < d.length; i += 40) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); } return hi - lo; }); assert.ok(seen > 40, `an empty picture, ${seen}`);
  assert.match(await tile('Ferien in Köln 🎬').innerText(), /\d:\d\d\s+Ferien in Köln 🎬\s+Open now/); assert.match(await p.locator('.projects > .modal-body > .note').innerText(), /and take \d+ MB\. Clearing its data deletes them/); return `${took} ms`;
});
await test('a copy goes its own way', async () => {
  await more('Ferien in Köln 🎬', 'Duplicate'); await tile('Ferien in Köln 🎬 copy').waitFor(); assert.equal((await now()).name, 'Ferien in Köln 🎬', 'the copy stays closed'); const before = await now(); await button('Open Ferien in Köln 🎬 copy').click(); await p.waitForFunction(id => ed.project.id !== id, before.id); await wait(300); assert.equal(await p.locator('dialog[open]').count(), 0);
  assert.equal(await p.evaluate(() => ed.missing.size), 0); await p.evaluate(() => { ed.run([{ op: 'setProject', name: 'Only a test' }, { op: 'deleteClips', clips: ed.project.tracks.flatMap(t => t.clips.map(c => c.id)) }], 'x'); return ed.save(); }); assert.equal((await saved(before.id)).tracks.flatMap(t => t.clips).length, 4, 'the first one keeps its clips');
});
let file, whole;
await test('a backup is an archive that any computer can open', async () => {
  await list(); file = await backup('Ferien in Köln 🎬'); assert.match(file, /Ferien in Köln 🎬\.reelwire$/); const tar = (...a) => execFileSync('tar', a, { maxBuffer: 1e9 }), inside = tar('--quoting-style=literal', '-tf', file).toString().trim().split('\n'); assert.deepEqual(inside, ['reelwire.json', 'media/talk.mp4', 'media/beat.wav']);
  for (const f of ['talk.mp4', 'beat.wav']) assert.ok(tar('-xOf', file, `media/${f}`).equals(readFileSync(join(M, f))), `${f} is not the same`); whole = JSON.parse(tar('-xOf', file, 'reelwire.json').toString()).project; assert.equal(whole.media[0].words[0].text, 'Hello'); return `${Math.round(statSync(file).size / 1e6)} MB`;
});
await test('deleting asks first, and takes the files along once nobody uses them', async () => {
  await more('Ferien in Köln 🎬', 'Delete'); await p.getByText('Delete "Ferien in Köln 🎬"?').waitFor(); await button('Cancel').click(); assert.ok((await names()).includes('Ferien in Köln 🎬')); await more('Ferien in Köln 🎬', 'Delete'); await sure(); await tile('Ferien in Köln 🎬').waitFor({ state: 'detached' }); assert.equal(await saved(whole.id), undefined);
  // The open project can go too. An empty one takes its place.
  await more('Only a test', 'Delete'); await sure(); await tile('Only a test').waitFor({ state: 'detached' }); assert.equal((await now()).name, 'Untitled video'); assert.equal(await p.evaluate(() => ed.length), 0);
});
await test('a backup brings everything back, on a browser that never saw it', async () => {
  await p.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('media'); for await (const k of d.keys()) await d.removeEntry(k); }); assert.deepEqual(await files(), {}); await list(); await openFile(file); await p.waitForFunction(id => ed.project.id === id, whole.id, { timeout: 30000 }); await wait(400);
  assert.deepEqual(await p.evaluate(() => ed.project), whole); assert.equal(await p.evaluate(() => ed.missing.size), 0); const f = await files(); for (const m of whole.media) assert.equal(f[m.id], statSync(join(M, m.name)).size); assert.ok(Math.max(...(await frame())) > 60); assert.equal(await p.locator('dialog[open]').count(), 0); assert.deepEqual(await p.evaluate(() => ed.toasts.filter(t => t.bad)), []);
});
await test('opening it again changes nothing, and never overwrites newer work', async () => {
  await list(); await openFile(file); await p.locator('dialog.projects').waitFor({ state: 'detached' }); assert.equal((await now()).id, whole.id); await p.evaluate(() => { ed.run([{ op: 'setProject', name: 'Köln, newer' }], 'x'); return ed.save(); }); const before = await files();
  await list(); assert.equal((await names()).length, 1); await openFile(file); await p.waitForFunction(id => ed.project.id !== id, whole.id); assert.equal((await now()).name, 'Ferien in Köln 🎬 (backup)'); assert.equal((await saved(whole.id)).name, 'Köln, newer'); assert.deepEqual(await files(), before, 'the same videos are not stored twice'); assert.equal(await p.evaluate(() => ed.missing.size), 0);
});
await test('a file that is dropped on the window opens too, and work in between is not interrupted', async () => {
  await p.evaluate(() => ed.create()); await wait(200); const data = await p.evaluateHandle(async bytes => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], 'Holiday.reelwire')); return d; }, readFileSync(file).toString('base64'));
  await p.locator('.stage').first().dispatchEvent('drop', { dataTransfer: data }); await p.keyboard.press('Escape'); const toast = p.locator('.toasts').getByRole('button', { name: 'Open', exact: true }); await Promise.race([toast.waitFor({ timeout: 20000 }), p.waitForFunction(() => ed.project.media.length === 2, null, { timeout: 20000 })]); if (await toast.count()) await toast.click(); await p.waitForFunction(() => ed.project.media.length === 2);
});
await test('says what is wrong with a file that is cut off, damaged, or something else', async () => {
  const short = join(D, 'short.reelwire'); writeFileSync(short, readFileSync(file)); truncateSync(short, 700000); const other = join(D, 'other.reelwire'); writeFileSync(other, 'Hello '.repeat(200)); execFileSync('tar', ['-cf', join(D, 'tar.reelwire'), '-C', M, 'logo.png']); const before = Object.keys(await files()).length, error = p.locator('.projects .error'); await list();
  for (const [f, why] of [[short, 'This backup is not complete. Copy it again from where it came from.'], [other, 'This file is damaged, or it is not a backup.'], [join(D, 'tar.reelwire'), 'This file is not a Reelwire backup.']]) { await openFile(f); await error.filter({ hasText: why }).waitFor({ timeout: 5000 }); } assert.equal(Object.keys(await files()).length, before, 'nothing is left behind'); await p.keyboard.press('Escape');
});
await test('a project that is open in another tab cannot be deleted', async () => {
  const mine = await now(), q = await x.ctx.newPage(); await q.goto(`${x.url}/?debug`); await q.waitForFunction(() => window.ed && !ed.loading); await q.getByRole('button', { name: 'Projects' }).click(); const it = q.locator('.projects li').filter({ has: q.getByRole('heading', { name: mine.name, exact: true }) }).first(); await it.getByRole('button', { name: /^More/ }).click(); await q.getByRole('menuitem', { name: 'Delete' }).click(); await q.waitForFunction(() => ed.toasts.some(t => /is open in another tab/.test(t.text)), null, { timeout: 4000 }); await q.close(); assert.ok(await saved(mine.id));
});
await test('works with the keyboard alone', async () => {
  await p.locator('.stage').first().click({ position: { x: 5, y: 5 } }); await p.evaluate(() => ed.create()); await button('Projects').focus(); await p.keyboard.press('Enter'); await p.locator('.projects li').first().waitFor(); const first = p.locator('.projects li').first(); await first.getByRole('button', { name: /^More/ }).focus(); await p.keyboard.press('Enter'); await p.getByRole('menuitem', { name: 'Duplicate' }).waitFor(); await p.keyboard.press('Escape'); assert.equal(await p.locator('.pop').count(), 0); assert.equal(await p.locator('dialog.projects').count(), 1, 'Escape closes the menu only'); await p.keyboard.press('Escape'); await wait(100); assert.equal(await p.locator('dialog.projects').count(), 0);
});
await test('no errors on the page', () => assert.deepEqual(x.errors, []));
await x.close(); done();
