// Editing by hand: copy and paste, menus, keys, groups, tracks, layers, dropdowns, the colour picker, and every export format.
// Usage: node e2e/timeline.mjs (makes its own media)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { add, checks, choose, FIREFOX, SLOW, start } from './lib.mjs';
import { media } from './media.mjs';

const M = await media(), f = n => join(M, n), x = await start({ port: Number(process.env.PORT ?? 4784) }), { p } = x, { test, done } = checks(), wait = ms => p.waitForTimeout(ms), SHOT = process.env.OUT;
const run = (ops, label = 'x') => p.evaluate(([o, l]) => ed.run(o, l), [ops, label]), clips = track => p.evaluate(t => ed.project.tracks.find(x => x.id === t)?.clips.map(c => ({ id: c.id, start: c.start, d: c.duration, in: +c.in.toFixed(3), type: c.type, name: c.name, volume: c.volume })), track), row = async t => (await clips(t)).map(c => [c.start, c.d]);
const seek = f => p.evaluate(f => ed.seek(f), f), frame = () => p.evaluate(() => ed.frame), undo = () => p.evaluate(() => ed.undo()), selection = () => p.evaluate(() => ed.selection), menu = name => p.getByRole('menuitem', { name, exact: true }).click(), clip = id => p.locator(`[data-clip="${id}"]`), focused = id => p.waitForFunction(id => document.activeElement?.dataset.clip === id, id, { timeout: 5000 }), press = async (...keys) => { for (const k of keys) await p.keyboard.press(k); await wait(60); };
/** Three shots on the main track, a title and music, the way a small project looks. */
const fresh = async () => {
  await p.evaluate(() => { ed.toasts = []; return ed.create(); }); await add(p, f('talk.mp4'), f('beat.wav'), f('rot90.mp4')); const m = await p.evaluate(() => Object.fromEntries(ed.project.media.map(m => [m.name.split('.')[0], m.id])));
  await p.evaluate(() => ed.run([{ op: 'deleteClips', clips: ed.project.tracks.flatMap(t => t.clips.map(c => c.id)) }], 'x'));
  await run([{ op: 'addClip', track: 'main', media: m.talk, at: 0, in: 0, out: 4, id: 'a' }, { op: 'addClip', track: 'main', media: m.talk, at: 4, in: 6, out: 9, id: 'b' }, { op: 'addClip', track: 'main', media: m.rot90, at: 7, in: 0, out: 3, id: 'c' }, { op: 'addTrack', kind: 'visual', id: 'top', name: 'Titles' }, { op: 'addClip', type: 'text', track: 'top', at: 1, duration: 2, text: { content: 'One' }, id: 't' }, { op: 'addClip', track: 'audio1', media: m.beat, at: 0, in: 0, out: 10, id: 'm' }]);
  await p.evaluate(() => { ed.discard(); ed.select([]); ed.seek(0); document.activeElement?.blur(); }); await press('Shift+Z'); await wait(250); return m;
};
await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);

await test('copy, cut and paste with the keys, several clips keep their distance', async () => {
  await fresh(); await clip('a').click(); await clip('t').click({ modifiers: ['Control'] }); assert.equal((await selection()).length, 2); await press('Control+c'); await seek(300); await press('Control+v');
  assert.deepEqual(await row('main'), [[0, 120], [120, 90], [210, 90], [300, 120]]); assert.deepEqual(await row('top'), [[30, 60], [330, 60]]); assert.equal((await selection()).length, 2, 'the pasted clips are selected');
  await clip('b').click(); await press('Control+x'); assert.deepEqual(await row('main'), [[0, 120], [120, 90], [210, 120]]); await undo(); assert.equal((await row('main')).length, 4);
});
await test('pasting in the middle makes room there', async () => { await fresh(); await clip('c').click(); await press('Control+c'); await seek(120); await press('Control+v'); assert.deepEqual(await row('main'), [[0, 120], [120, 90], [210, 90], [300, 90]]); assert.equal((await clips('main'))[1].name, 'rot90.mp4'); });
await test('text copied elsewhere is not mistaken for clips', async () => { await fresh(); await clip('a').click(); await press('Control+c'); await p.evaluate(() => navigator.clipboard.writeText('some words')); await press('Control+v'); assert.equal((await row('main')).length, 3); });
await test('a clip can be pasted into another project, with its file', async () => {
  await fresh(); await clip('c').click(); await press('Control+c'); await p.evaluate(() => ed.create()); await wait(100); await press('Control+v'); await p.waitForFunction(() => ed.length > 0); const r = await p.evaluate(() => ({ n: ed.project.media.map(m => m.name), missing: ed.missing.size })); assert.deepEqual(r, { n: ['rot90.mp4'], missing: 0 });
});
await test('paste look copies the style, not the words', async () => {
  await fresh(); await run([{ op: 'updateClips', clips: ['t'], set: { scale: 1.4, text: { color: '#ff0000', font: 'Anton' } } }, { op: 'addClip', type: 'text', track: 'top', at: 5, duration: 2, text: { content: 'Two' }, id: 'u' }]);
  await clip('t').click(); await press('Control+c'); await clip('u').click({ button: 'right' }); await menu('Paste look'); const u = await p.evaluate(() => { const c = ed.project.tracks.find(t => t.id === 'top').clips[1]; return [c.text.content, c.text.color, c.text.font, c.scale]; }); assert.deepEqual(u, ['Two', '#ff0000', 'Anton', 1.4]);
});
await test('dragging one of several selected clips moves all of them', async () => {
  await fresh(); await run([{ op: 'addClip', type: 'text', track: 'top', at: 5, duration: 1, text: { content: 'Two' }, id: 'u' }]); await clip('t').click(); await clip('u').click({ modifiers: ['Control'] }); await clip('m').click({ modifiers: ['Control'] });
  const b = await clip('t').boundingBox(), y = b.y + b.height / 2; await p.mouse.move(b.x + b.width / 2, y); await p.mouse.down(); await p.mouse.move(b.x + b.width / 2 + 30, y, { steps: 4 }); await p.mouse.move(b.x + b.width / 2 + 90, y, { steps: 6 }); if (SHOT) await p.screenshot({ path: join(SHOT, 'group-drag.png') }); await p.mouse.up(); await wait(80);
  const t = await row('top'), m = await row('audio1'), by = t[0][0] - 30; assert.ok(by > 5, `moved ${by}`); assert.deepEqual(t, [[30 + by, 60], [150 + by, 30]]); assert.deepEqual(m, [[by, 300]]); await undo(); assert.deepEqual(await row('top'), [[30, 60], [150, 30]], 'one step back undoes all of it');
});
await test('Q and W throw away what is before or after the line', async () => {
  await fresh(); await seek(150); await press('q'); assert.deepEqual(await row('main'), [[0, 120], [120, 60], [180, 90]]); assert.equal(await frame(), 120); await seek(150); await press('w'); assert.deepEqual(await row('main'), [[0, 120], [120, 30], [150, 90]]);
});
await test('Up, Down, J, L and K move and play', async () => { await fresh(); await press('ArrowDown'); assert.equal(await frame(), 30); await press('ArrowDown', 'ArrowDown'); assert.equal(await frame(), 120); await press('ArrowUp'); assert.equal(await frame(), 90); await press('l'); assert.equal(await frame(), 240); await press('j', 'j'); assert.equal(await frame(), 0); await press('k'); await wait(400); assert.ok(await p.evaluate(() => ed.playing)); await press('k'); assert.ok(!(await p.evaluate(() => ed.playing))); });
await test('a split title keeps its place in the list, and Delete closes the gap on the main track', async () => { await fresh(); await seek(60); await clip('t').click(); await press('s'); assert.deepEqual(await row('top'), [[30, 30], [60, 30]]); await clip('b').click(); await press('Delete'); assert.deepEqual(await row('main'), [[0, 120], [120, 90]]); });
await test('freeze frame holds the picture and pushes the rest along', async () => {
  await fresh(); await seek(60); await clip('a').click({ button: 'right', position: { x: 80, y: 30 } }); await seek(60); await menu('Freeze frame'); await p.waitForFunction(() => ed.project.tracks.find(t => t.id === 'main').clips.length === 5); const m = await clips('main'); assert.deepEqual(m.map(c => [c.start, c.d, c.type]), [[0, 60, 'video'], [60, 60, 'image'], [120, 60, 'video'], [180, 90, 'video'], [270, 90, 'video']]);
  const same = await p.evaluate(async () => { const at = async f => { const b = await createImageBitmap(await ed.work.call('still', f)), g = new OffscreenCanvas(160, 90).getContext('2d'); g.drawImage(b, 0, 0, 160, 90); return g.getImageData(0, 0, 160, 90).data; }, a = await at(90), b = await at(120); let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; }); assert.ok(same < 6, `the still differs from the video by ${same}`);
});
await test('the sound of a video goes to its own track', async () => { await fresh(); await clip('b').click({ button: 'right' }); await menu('Detach sound'); const v = (await clips('main'))[1], a = (await p.evaluate(() => ed.project.tracks.filter(t => t.kind === 'audio').flatMap(t => t.clips.filter(c => c.name.includes('talk')).map(c => ({ start: c.start, d: c.duration, in: c.in }))))); assert.equal(v.volume, 0); assert.deepEqual(a, [{ start: 120, d: 90, in: 6 }]); });
await test('another file takes the place of a clip', async () => { await fresh(); await clip('a').click({ button: 'right' }); const [fc] = await Promise.all([p.waitForEvent('filechooser'), menu('Replace file')]); await fc.setFiles(f('uhd.mp4')); await p.waitForFunction(() => ed.project.tracks.find(t => t.id === 'main').clips[0].name === 'uhd.mp4', null, { timeout: 20000 }); const m = await clips('main'); assert.equal(m[0].start, 0); assert.ok(m[1].start === m[0].d, 'no gap after it'); });
await test('tracks can be renamed, moved and deleted', async () => {
  await fresh(); await run([{ op: 'addTrack', kind: 'visual', id: 'top2', name: 'Logos' }]); const names = () => p.evaluate(() => ed.project.tracks.filter(t => t.kind === 'visual').map(t => t.name)), at = n => p.locator('.track-name', { hasText: n }); assert.deepEqual(await names(), ['Main', 'Titles', 'Logos']);
  await at('Logos').click(); await menu('Move down'); assert.deepEqual(await names(), ['Main', 'Logos', 'Titles']); await at('Titles').dblclick(); await p.keyboard.type('Words'); await press('Enter'); assert.deepEqual(await names(), ['Main', 'Logos', 'Words']); await at('Logos').click(); await menu('Delete track'); assert.deepEqual(await names(), ['Main', 'Words']);
});
await test('a layer with sound can be muted', async () => { await fresh(); await p.getByRole('button', { name: 'Mute Main' }).click(); assert.equal(await p.evaluate(() => ed.project.tracks[0].muted), true); const loud = await p.evaluate(async () => { const [l] = await ed.view.call('audition', { ...ed.project, tracks: ed.project.tracks.filter(t => t.id === 'main') }, 0, 48000); return Math.max(...l.map(Math.abs)); }); assert.equal(loud, 0); assert.equal(await p.getByRole('button', { name: 'Mute Titles' }).count(), 0, 'a track with only text has nothing to mute'); });
await test('"Close gaps" closes the gaps that are there', async () => { await fresh(); await p.getByRole('button', { name: /^Close gaps/ }).click(); await clip('b').click(); await press('Shift+Delete'); assert.deepEqual(await row('main'), [[0, 120], [210, 90]]); await p.getByRole('button', { name: /^Close gaps/ }).click(); assert.deepEqual(await row('main'), [[0, 120], [120, 90]]); });
await test('text added near the end stays inside the video', async () => { await fresh(); await seek(290); await p.getByRole('tab', { name: 'Text', exact: true }).click(); await p.locator('.styles button').first().click(); await wait(100); const n = await p.evaluate(() => ({ end: Math.max(...ed.project.tracks.flatMap(t => t.clips.filter(c => c.type === 'text').map(c => c.start + c.duration))), length: ed.length })); assert.equal(n.length, 300); assert.ok(n.end <= 300); await p.getByRole('tab', { name: 'Media', exact: true }).click(); });
await test('everything can be reached with the keyboard', async () => {
  await fresh(); await p.getByRole('button', { name: /^Snap/ }).focus(); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab'); const was = await p.evaluate(() => ed.snap); await press(' '); assert.equal(await p.evaluate(() => ed.snap), !was, 'Space presses the button that has the focus'); assert.equal(await p.evaluate(() => ed.playing), false); await press(' ');
  await clip('a').focus(); await press('Enter'); assert.deepEqual(await selection(), ['a']); await press('ArrowRight'); await focused('b'); await press('ArrowUp'); await focused('t'); if (FIREFOX) return; await press('Shift+F10'); await p.getByRole('menu').waitFor(); await press('Escape'); await p.getByRole('menu').waitFor({ state: 'detached' });
});
await test('dropdowns work with the keyboard', async () => {
  await fresh(); await clip('t').click(); const b = p.getByRole('combobox', { name: 'Font' }); await b.focus(); await press('Enter'); await p.keyboard.type('cav'); await press('Enter'); assert.equal(await p.evaluate(() => ed.project.tracks.find(t => t.id === 'top').clips[0].text.font), 'Caveat'); assert.equal(await p.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Font', 'the focus goes back'); await press('ArrowDown', 'ArrowDown', 'Escape'); assert.equal(await b.getAttribute('data-value'), 'Caveat', 'Escape changes nothing'); assert.deepEqual(await selection(), ['t'], 'and keeps the selection');
});
await test('a dropdown stays open right after its panel was scrolled, and goes when it is scrolled away', async () => {
  await fresh(); await clip('t').click(); const list = p.locator('.pop [role=option]').first(); await p.evaluate(() => { document.querySelector('.side-body').scrollTop = 60; document.querySelector('[role=combobox][aria-label=Font]').click(); }); await wait(250); assert.ok(await list.isVisible());
  await p.evaluate(() => { document.querySelector('.side-body').scrollTop = 90; }); await list.waitFor({ state: 'detached', timeout: 5000 });
});
await test('the colour picker drags in one step and takes a code', async () => {
  await fresh(); await clip('t').click(); const colour = () => p.evaluate(() => ed.project.tracks.find(t => t.id === 'top').clips[0].text.color), steps = () => p.evaluate(() => ed.history.past.length), before = await steps(); await p.locator('.swatch').first().click(); const b = await p.locator('.area').boundingBox(); await p.mouse.move(b.x + 20, b.y + 20); await p.mouse.down(); await p.mouse.move(b.x + b.width - 4, b.y + 6, { steps: 8 }); await p.mouse.up(); await wait(50); assert.notEqual(await colour(), '#ffffff'); assert.equal(await steps(), before + 1);
  await p.locator('.hex').fill('0af'); await press('Enter'); assert.equal(await colour(), '#00aaff'); await p.locator('.area').focus(); await press('ArrowDown'); assert.notEqual(await colour(), '#00aaff'); await press('Escape'); assert.equal(await p.locator('.colors').count(), 0); assert.deepEqual(await selection(), ['t']);
});

const probe = (file, ...what) => execFileSync('ffprobe', ['-v', 'error', ...what, '-of', 'csv=p=0', file]).toString().trim(), save = async (go, to) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), go()]), out = join(x.dir, to); await d.saveAs(out); return { out, name: d.suggestedFilename(), bytes: statSync(out).size }; };
const form = async kind => { await p.evaluate(() => { for (const j of ed.jobs.values()) j.seen = true; ed.set({ dialog: 'export' }); }); await choose(p.locator('dialog'), 'Format', kind); }, go = () => p.locator('dialog .btn.primary').click();
await test('exports GIF, MP3, WAV, WebM and a still picture', async () => {
  await fresh(); await run([{ op: 'cutRanges', ranges: [[2, 9.5]] }]); const s = await p.evaluate(() => ed.length / ed.project.fps), r = {};
  await form('gif'); let d = await save(go, 'a.gif'); r.gif = d.bytes; assert.match(probe(d.out, '-show_entries', 'stream=codec_name,width,height'), /^gif,853,480|^gif,854,480/); assert.ok(Math.abs(+probe(d.out, '-show_entries', 'format=duration') - s) < 0.2);
  await form('mp3'); d = await save(go, 'a.mp3'); r.mp3 = d.bytes; assert.equal(probe(d.out, '-show_entries', 'stream=codec_name'), 'mp3'); assert.ok(Math.abs(+probe(d.out, '-show_entries', 'format=duration') - s) < 0.15);
  await form('wav'); d = await save(go, 'a.wav'); r.wav = d.bytes; assert.equal(probe(d.out, '-show_entries', 'stream=codec_name,sample_rate,channels'), 'pcm_s16le,48000,2'); assert.ok(Math.abs(+probe(d.out, '-show_entries', 'format=duration') - s) < 0.05);
  await form('webm'); d = await save(go, 'a.webm'); r.webm = d.bytes; assert.match(probe(d.out, '-show_entries', 'stream=codec_name').replace(/\s+/g, ' '), /vp9 opus|vp8 opus|av1 opus/);
  await form('png'); d = await save(go, 'a.png'); r.png = d.bytes; assert.equal(probe(d.out, '-show_entries', 'stream=width,height'), '1280,720'); for (const n of ['gif', 'mp3', 'wav', 'webm']) assert.equal(execFileSync('ffmpeg', ['-v', 'error', '-i', join(x.dir, `a.${n}`), '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString(), ''); return r;
});
await test('no panel has to be scrolled sideways, and no label breaks in two', async () => {
  const wrong = new Set(), look = async what => { await wait(120); for (const w of await p.evaluate(() => { const all = s => [...document.querySelectorAll(s)].filter(e => e.checkVisibility()); return [...all('.lib-body, .side-body, .script-scroll, .transport, .top, .tl-bar').filter(e => e.scrollWidth > e.clientWidth + 1).map(e => `.${e.className} is ${e.scrollWidth} px wide and has ${e.clientWidth}`), ...all('.field > label').filter(e => e.offsetHeight > 30 || e.scrollWidth > e.offsetWidth + 1).map(e => `"${e.textContent}" does not fit in ${e.offsetWidth} px`)]; })) wrong.add(`${what}: ${w}`); };
  await fresh(); await run(['effect', 'transition', 'generator'].map(kind => ({ op: 'defineShader', def: { id: 'own', kind, name: 'Somebody made this with a long name', description: '', params: [], glsl: `vec4 ${kind === 'generator' ? 'generate(vec2 uv){return vec4(uv,0.,1.);}' : kind === 'effect' ? 'effect(vec2 uv){return src(uv);}' : 'transition(vec2 uv){return from(uv);}'}` } })));
  try {
    for (const width of [1440, 1280, 1024]) {
      await p.setViewportSize({ width, height: 700 });
      for (const lib of ['media', 'script', 'captions', 'shorts', 'text', 'transitions', 'effects']) { await p.evaluate(lib => ed.set({ lib }), lib); await look(`${lib} at ${width}`); }
      for (const side of ['review', 'agent', 'history', 'adjust']) { await p.evaluate(side => ed.set({ side }), side); await look(`${side} at ${width}`); }
      for (const id of ['a', 't', 'm']) { await p.evaluate(id => ed.select([id]), id); await look(`adjust ${id} at ${width}`); }
    }
  } finally { await p.evaluate(() => { ed.select([]); ed.set({ lib: 'media' }); }); await p.setViewportSize({ width: 1440, height: 900 }); }
  assert.equal([...wrong].join('; '), '');
});
await test('a low window keeps every tab, the picture and the timeline in sight', async () => {
  const bar = p.getByRole('separator', { name: 'Timeline height' }), wrong = [], high = () => p.locator('.timeline').evaluate(e => e.offsetHeight);
  const look = async what => { await wait(120); const r = await p.evaluate(() => { const box = s => document.querySelector(s).getBoundingClientRect(), nav = box('.library nav'); return { cut: [...document.querySelectorAll('.library nav button')].filter(b => { const r = b.getBoundingClientRect(); return r.top < nav.top || r.bottom > nav.bottom || b.scrollHeight > b.clientHeight + 1; }).map(b => b.textContent), stage: box('.stage').height, timeline: box('.timeline').height }; }); if (r.cut.length || r.stage < 250 || r.timeline < 170) wrong.push(`${what}: ${JSON.stringify(r)}`); };
  try {
    for (const dragged of [false, true]) {
      if (dragged) { await p.setViewportSize({ width: 1440, height: 1200 }); const b = await p.locator('.divider').boundingBox(); await p.mouse.move(700, b.y + 2); await p.mouse.down(); await p.mouse.move(700, 300, { steps: 4 }); await p.mouse.up(); assert.ok((await high()) > 800); assert.equal(await bar.evaluate(e => e === document.activeElement), false, 'the arrow keys keep moving the orange line'); }
      for (const [width, height] of [[1366, 650], [1280, 600], [1024, 540]]) { await p.setViewportSize({ width, height }); await look(`${width}x${height}${dragged ? ', dragged high on a big screen' : ''}`); }
    }
    assert.equal(wrong.join('\n'), ''); await p.setViewportSize({ width: 1440, height: 900 }); const h = await high(); await bar.focus(); await p.keyboard.press('ArrowDown'); assert.ok((await high()) < h, 'the arrow keys work too'); await bar.dblclick(); assert.equal(await high(), 292); await p.reload(); await p.waitForFunction(() => window.ed && !ed.loading); assert.equal(await high(), 292);
  } finally { await p.setViewportSize({ width: 1440, height: 900 }); }
});
await test('what is said about a project goes when another one opens, problems stay', async () => {
  const said = () => p.evaluate(() => ed.toasts.map(t => t.text)); await p.evaluate(() => { ed.toasts = []; ed.toast('Music can step back', false, { label: 'Turn on', run() {} }); ed.toast('The export did not finish', true); }); assert.equal((await said()).length, 2);
  await p.evaluate(() => ed.create()); assert.deepEqual(await said(), ['The export did not finish']); await p.setViewportSize({ width: 1280, height: 600 });
  try { await p.evaluate(() => ed.toast('Claude Code is connected')); await wait(200); const over = await p.evaluate(() => [...document.querySelectorAll('.stage button')].filter(b => { const r = b.getBoundingClientRect(); return r.width && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.toasts'); }).map(b => b.textContent || b.ariaLabel)); assert.deepEqual(over, [], 'and a message covers no button of an empty project'); }
  finally { await p.setViewportSize({ width: 1440, height: 900 }); await p.evaluate(() => { ed.toasts = []; ed.emit(); }); }
});
await test('a window that is higher than the screen can be scrolled by its bar, and closed from anywhere', async () => {
  try {
    await p.setViewportSize({ width: 1000, height: 480 }); await p.evaluate(() => ed.set({ dialog: 'help' })); const d = p.locator('dialog[open]'), close = d.getByRole('button', { name: 'Close', exact: true });
    const bar = await d.evaluate(n => { const s = [n, ...n.querySelectorAll('*')].find(e => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)), b = s.getBoundingClientRect(); return { wide: s.offsetWidth - s.clientWidth, x: b.right - 4, y: b.bottom - 30 }; }); assert.ok(bar.wide > 5, 'this browser has scrollbars');
    await p.mouse.move(bar.x, bar.y); await p.mouse.down(); await wait(100); await p.mouse.up(); await wait(100); assert.ok(await d.isVisible(), 'a press on the scrollbar leaves it open'); await p.getByRole('link', { name: 'Licences' }).scrollIntoViewIfNeeded(); const c = await close.boundingBox(); assert.ok(c.y > 0 && c.y < 80, `the way out stays in view, it is at ${c.y}`);
    await p.mouse.click(20, 300); await wait(100); assert.equal(await d.count(), 0, 'a press beside it closes it');
  } finally { await p.evaluate(() => ed.set({ dialog: null })); await p.setViewportSize({ width: 1440, height: 900 }); }
}, { only: 'chrome' });
await test('an export goes on when its window is closed, and says when it is done', async () => {
  await fresh(); if (SLOW) await run([{ op: 'cutRanges', ranges: [[2, 9]] }]); await form('mp4'); const d = p.waitForEvent('download', { timeout: 60000 }); await go(); await p.getByRole('button', { name: 'Cancel export' }).waitFor(); await press('Escape'); const warned = await p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; }); assert.ok(warned, 'leaving asks first'); await d; await p.getByRole('button', { name: 'Watch' }).click(); await p.locator('.exported video').waitFor(); if (SHOT) await p.screenshot({ path: join(SHOT, 'exported.png') }); await p.getByRole('button', { name: 'Export again' }).click(); await p.locator('dialog .btn.primary').waitFor(); await press('Escape');
  assert.ok(!(await p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; })), 'no question when nothing is running');
});
await test('only the selected clips can be exported', async () => { await fresh(); await clip('b').click(); await form('mp4'); await p.getByRole('radio', { name: 'Selected clip' }).click(); const d = await save(go, 'part.mp4'); assert.ok(Math.abs(+probe(d.out, '-show_entries', 'format=duration') - 3) < 0.1); await press('Escape'); });
assert.deepEqual(x.errors.filter(e => !/favicon/.test(e)), []); await x.close(); done();
