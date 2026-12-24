// Words must appear in the order the browser itself gives them, in every script, and fonts of one's own look like themselves. Usage: node e2e/text.mjs
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { choose, start } from './lib.mjs';

const x = await start({ port: Number(process.env.PORT ?? 4798) }), { p } = x, SHOT = process.env.OUT;
const LINES = {
  English: 'cut the video here', Hebrew: 'שלום לכולם ברוכים הבאים', Arabic: 'مرحبا بكم في العرض اليوم', 'Arabic with Latin': 'مرحبا بكم في Reelwire Studio اليوم', 'Latin with Hebrew': 'the word שלום עולם means hello',
  'Hebrew with a number': 'יש לנו 25 סרטונים חדשים', Urdu: 'آج ہم ویڈیو بنائیں گے', Hindi: 'आज का वीडियो देखिए',
};
try {
  await p.evaluate(() => { ed.run([{ op: 'setProject', width: 1280, height: 720, background: '#000000' }], 'Test'); });
  for (const [name, line] of Object.entries(LINES)) {
    const r = await p.evaluate(async line => {
      const words = line.split(' '), el = document.createElement('div'); el.dir = 'auto'; el.textContent = line; el.style.cssText = 'position:fixed;top:0;white-space:nowrap;font:700 40px Inter,"Noto Sans",sans-serif'; document.body.append(el);
      let n = 0; const want = words.map((w, i) => { const q = document.createRange(); q.setStart(el.firstChild, n); q.setEnd(el.firstChild, n + w.length); n += w.length + 1; const b = q.getBoundingClientRect(); return [i, b.left + b.width / 2]; }).sort((a, b) => a[1] - b[1]).map(q => q[0]); el.remove();
      ed.run([{ op: 'addClip', id: 'probe', type: 'text', track: 'main', at: 0, duration: words.length, textStyle: 'caption', y: 0, text: { content: line, size: 6, maxWidth: 1, color: '#ffffff', highlight: '#00ff00', strokeWidth: 0, shadow: false }, words: words.map((text, i) => ({ text, start: i, end: i + 1 })) }], 'Test');
      const seen = []; for (let i = 0; i < words.length; i++) {
        const { blob } = await ed.work.call('sheet', [i + 0.5], 1280), b = await createImageBitmap(blob), c = new OffscreenCanvas(b.width, b.height), g = c.getContext('2d'); g.drawImage(b, 0, 0);
        const d = g.getImageData(0, 0, b.width, Math.round(b.height * 0.8)).data; let sum = 0, count = 0; for (let k = 0; k < d.length; k += 4) if (d[k + 1] > 120 && d[k] < 90 && d[k + 2] < 90) { sum += (k / 4) % b.width; count++; } seen.push([i, count ? sum / count : NaN]);
      }
      ed.run([{ op: 'deleteClips', clips: ['probe'] }], 'Test'); return { want, got: [...seen].sort((a, b) => a[1] - b[1]).map(q => q[0]), missing: seen.filter(q => Number.isNaN(q[1])).map(q => words[q[0]]) };
    }, line);
    assert.deepEqual(r.missing, [], `${name}: words that never light up`); assert.deepEqual(r.got, r.want, `${name}: order of the words`); console.log(`  ok  ${name}`);
  }
  // Every way to mark the spoken word, half a second into the second word.
  await p.evaluate(() => { ed.run(['color', 'box', 'grow', 'fill', 'appear'].map((spoken, i) => ({ op: 'addClip', id: spoken, type: 'text', at: i * 2, track: 'main', duration: 2, textStyle: 'caption', y: 0, text: { content: `say it with ${spoken}`, size: 9, spoken }, words: `say it with ${spoken}`.split(' ').map((text, k) => ({ text, start: k / 2, end: (k + 1) / 2 })) })), 'Test'); });
  const looks = await p.evaluate(async () => { const s = await ed.work.call('sheet', [0.6, 2.6, 4.56, 6.6, 8.6], 1440), f = new FileReader(); return new Promise(ok => { f.onload = () => ok(f.result); f.readAsDataURL(s.blob); }); }); if (SHOT) writeFileSync(`${SHOT}/spoken.jpg`, Buffer.from(looks.split(',')[1], 'base64'));
  // A word that grows pushes the others aside instead of covering them, and nothing of it is cut off.
  const grown = await p.evaluate(async () => {
    ed.run([{ op: 'deleteClips', clips: ['color', 'box', 'grow', 'fill', 'appear'] }], 'Test');
    const shot = async (text, word, background) => {
      ed.run([{ op: 'setProject', width: 1080, height: 1920, background }, { op: 'addClip', id: 'probe', type: 'text', track: 'main', at: 0, duration: 8, textStyle: 'caption-pop', y: 0, text: { content: text, maxWidth: 1 }, words: text.split(' ').map((text, i) => ({ text, start: i + 1, end: i + 2 })) }], 'Test');
      const [b] = await ed.work.call('thumbs', [{ project: ed.project, frame: Math.round((word + 1.5) * 30) }], 1080, 1920), g = new OffscreenCanvas(1080, 1920).getContext('2d'); g.drawImage(b, 0, 0); ed.run([{ op: 'deleteClips', clips: ['probe'] }], 'Test');
      const d = g.getImageData(0, 0, 1080, 1920).data, green = [1080, 0], black = [1080, 0]; let white = 0; for (let i = 0; i < d.length; i += 4) { const x = (i / 4) % 1080, [r, q, b] = [d[i], d[i + 1], d[i + 2]], to = Math.max(r, q, b) < 40 ? black : q > 180 && r < 120 ? green : null; if (Math.max(r, q, b) - Math.min(r, q, b) < 12) white += r / 255; if (to) { to[0] = Math.min(to[0], x); to[1] = Math.max(to[1], x); } } return { white, green, black };
    }, out = {};
    for (const [text, word, rest] of [['And a broken', 2, 'And a'], ['Every video', 0, 'video'], ['It is unbelievable', 2, 'It is'], ['Give up', 0, 'up']]) out[text] = (await shot(text, word, '#000000')).white / (await shot(rest, -1, '#000000')).white;
    const { green, black } = await shot('Responsibilities', 0, '#ffffff'); return { out, sides: [green[0] - black[0], black[1] - green[1]] };
  });
  for (const [text, part] of Object.entries(grown.out)) assert.ok(part > 0.985, `${text}: only ${Math.round(part * 100)}% of the other words can be seen`); for (const s of grown.sides) assert.ok(s >= 13, `the outline of a long word is ${s} pixels wide at the side`); console.log('  ok  a word that grows covers nothing', JSON.stringify(grown));
  // Two fonts the editor has anyway, as files with other names: what they look like is known.
  const file = (name, path) => ({ name, mimeType: '', buffer: path ? readFileSync(`node_modules/${path}`) : Buffer.from('nothing that could be read') }), BRAND = file('Brand_Sans-Black.woff2', '@fontsource/anton/files/anton-latin-400-normal.woff2'), SEVERAL = file('Several.woff2', '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2');
  const bring = async f => { const [c] = await Promise.all([p.waitForEvent('filechooser'), choose(p.locator('.side'), 'Font', '+')]); await c.setFiles(f); }, font = () => p.evaluate(() => ed.project.tracks.flatMap(t => t.clips).find(c => c.id === 'own').text.font), used = f => p.waitForFunction(f => ed.project.tracks.flatMap(t => t.clips).find(c => c.id === 'own').text.font === f, f, { timeout: 10000 });
  /** How much two fonts differ in a picture of the same words, from 0 to 255. */
  const apart = (a, b, weight = 700) => p.evaluate(async ({ a, b, weight }) => {
    const { project } = ed, as = font => ({ ...project, tracks: project.tracks.map(t => ({ ...t, clips: t.clips.map(c => (c.text ? { ...c, text: { ...c.text, font, weight } } : c)) })) }), all = await ed.work.call('thumbs', [a, b].map(f => ({ project: as(f), frame: 10 })), 640, 360);
    const [s, t] = all.map(i => { const g = new OffscreenCanvas(640, 360).getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, 640, 360).data; }); return s.reduce((n, v, i) => Math.max(n, Math.abs(v - t[i])), 0);
  }, { a, b, weight });
  await p.evaluate(() => { ed.run([{ op: 'setProject', width: 1280, height: 720, background: '#000000' }, { op: 'addClip', id: 'own', type: 'text', at: 0, duration: 4, text: { content: 'In my own font', size: 12 } }], 'Test'); ed.seek(10); ed.select(['own'], true); });
  await bring(BRAND); await used('Brand Sans Black'); assert.equal(await apart('Brand Sans Black', 'Anton'), 0, 'it is drawn with the file'); assert.ok(await apart('Brand Sans Black', 'Inter') > 200); assert.equal(await p.getByRole('slider', { name: 'Weight' }).count(), 0, 'one weight, nothing to choose');
  await bring(SEVERAL); await used('Several'); assert.deepEqual(await p.evaluate(() => ed.project.media.at(-1).weights), [100, 900]); assert.equal(await p.getByRole('slider', { name: 'Weight' }).count(), 1); assert.equal(await apart('Several', 'Inter', 250), 0); assert.ok(await apart('Several', 'Several', 250) === 0 && await apart('Several', 'Brand Sans Black') > 200);
  await bring(BRAND); await used('Brand Sans Black'); assert.equal(await p.evaluate(() => ed.project.media.length), 2, 'the same font again is not a second one');
  await bring(file('broken.ttf')); await p.getByText('"broken.ttf" is not a font this browser can read').waitFor({ timeout: 10000 }); assert.equal(await font(), 'Brand Sans Black'); console.log('  ok  fonts of one\'s own are drawn, and listed with their weights');
  await p.evaluate(() => ed.save()); await p.reload(); await p.waitForFunction(() => window.ed && !ed.loading && ed.length > 0, null, { timeout: 20000 }); assert.equal(await apart('Brand Sans Black', 'Anton'), 0, 'it is still there after a reload'); await p.waitForFunction(() => [...document.fonts].some(f => f.family.includes('Brand Sans Black')), null, { timeout: 10000 });
  await p.getByRole('tab', { name: 'Media' }).click(); await p.locator('.media.font').first().hover(); await p.getByRole('button', { name: 'Write in Brand Sans Black' }).click(); assert.equal(await p.evaluate(() => ed.project.tracks.flatMap(t => t.clips).find(c => c.id === ed.selection[0]).text.font), 'Brand Sans Black');
  await p.locator('.media.font').first().hover(); await p.getByRole('button', { name: 'Remove Brand_Sans-Black.woff2' }).click(); assert.equal(await font(), 'Inter', 'without it, the words are written in the usual font'); await p.evaluate(() => ed.undo()); assert.equal(await font(), 'Brand Sans Black'); console.log('  ok  they stay after a reload, and leave when they are removed');
  await p.locator('[data-clip=own]').click(); await p.keyboard.press('Control+c'); await p.evaluate(() => ed.create('Another')); await p.keyboard.press('Control+v'); await p.waitForFunction(() => ed.length > 0, null, { timeout: 10000 }); assert.deepEqual(await p.evaluate(() => ed.project.media.map(m => m.family)), ['Brand Sans Black']); assert.equal(await apart('Brand Sans Black', 'Anton'), 0); console.log('  ok  a text that is pasted into another project brings its font along');
  assert.deepEqual(x.errors, []); console.log('ok: words appear in the right order in every script, in every font');
} finally { await x.close(); }
