// small.mjs  - Reelwire on a phone: one panel at a time, and everything done with fingers. Also help, light and dark, and the covers of the apps.
import assert from 'node:assert/strict';
import { add, checks, start, still } from './lib.mjs';

const x = await start({ port: 4780, phone: true }), { p } = x, { test, done } = checks(), wait = ms => p.waitForTimeout(ms), cdp = await x.ctx.newCDPSession(p);
const M = 'e2e/media/', touch = (type, ...at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at.map(([x, y], id) => ({ x: Math.round(x), y: Math.round(y), id })) });
/** Fingers from here to there. `rest` is how long they stay before they move. */
const swipe = async (from, to, { rest = 0, steps = 12 } = {}) => { await touch('touchStart', ...from); if (rest) await wait(rest); for (let i = 1; i <= steps; i++) { await touch('touchMove', ...from.map(([a, b], n) => [a + ((to[n][0] - a) * i) / steps, b + ((to[n][1] - b) * i) / steps])); await wait(16); } await wait(60); await touch('touchEnd'); await wait(250); };
const middle = async sel => { const b = await still(p.locator(sel)); return [b.x + b.width / 2, b.y + b.height / 2]; }, left = () => p.locator('.tl-scroll').evaluate(e => e.scrollLeft), clip = id => p.evaluate(id => { const c = ed.project.tracks.flatMap(t => t.clips).find(c => c.id === id); return c && { start: c.start, duration: c.duration, scale: c.scale, rotation: c.rotation, x: c.x, y: c.y }; }, id);
const tab = name => p.getByRole('tab', { name, exact: true }), seen = sel => p.locator(sel).evaluate(e => { const s = getComputedStyle(e); return s.display !== 'none' && s.visibility !== 'hidden'; });
const fresh = async () => {
  await p.evaluate(() => { ed.set({ dialog: null }); return ed.create(); }); await add(p, M + 'talk.mp4', M + 'logo.png');
  await p.evaluate(() => { const m = n => ed.project.media.find(x => x.name.startsWith(n)).id; ed.run([{ op: 'deleteClips', clips: ed.project.tracks.flatMap(t => t.clips.map(c => c.id)) }], 'x'); ed.run([{ op: 'addClip', track: 'main', media: m('talk'), at: 0, in: 0, out: 6, id: 'a' }, { op: 'addClip', track: 'main', media: m('talk'), at: 6, in: 8, out: 20, id: 'b' }, { op: 'addTrack', kind: 'visual', id: 'top', name: 'Logos' }, { op: 'addClip', track: 'top', media: m('logo'), at: 1, duration: 3, id: 'c' }], 'x'); ed.setMagnet(false); ed.set({ panel: null }); ed.toasts = []; ed.emit(); dispatchEvent(new CustomEvent('reelwire:zoom', { detail: 'fit' })); });
  await wait(300); await p.evaluate(() => { for (let i = 0; i < 4; i++) dispatchEvent(new CustomEvent('reelwire:zoom', { detail: 'in' })); document.querySelector('.tl-scroll').scrollLeft = 0; ed.seek(0); }); await wait(300);
};

await test('an empty project fits: nothing is cut off or lies on something else', async () => {
  const r = await p.evaluate(() => { const at = s => document.querySelector(s).getBoundingClientRect(), a = at('.top'), b = at('.drop'), c = at('.or'), d = at('.dock'); return { wide: document.documentElement.scrollWidth, order: [a.bottom <= b.top, b.bottom <= c.top, c.bottom <= d.top, d.bottom <= innerHeight + 1] }; });
  assert.ok(r.wide <= 360, `${r.wide} px wide`); assert.deepEqual(r.order, [true, true, true, true]);
  assert.ok(!(await seen('.transport')) && !(await seen('.timeline')));
});
await test('compact start and project name stay within their panels', async () => {
  const wrong = [];
  for (const [width, height] of [[320, 480], [360, 640], [667, 300], [768, 1024], [1024, 620], [1280, 720]]) {
    await p.setViewportSize({ width, height });
    const issues = await p.evaluate(() => {
      const out = [], rect = selector => document.querySelector(selector).getBoundingClientRect();
      const welcome = rect('.welcome'), drop = rect('.drop'), name = rect('.path input');
      if (drop.top < welcome.top || drop.right > welcome.right + 1) out.push('import');
      if (name.right > rect('.path').right + 1) out.push('project name');
      return out;
    });
    if (issues.length) wrong.push({ width, issues });
  }
  await p.setViewportSize({ width: 360, height: 740 });
  assert.deepEqual(wrong, []);
});

await fresh();
await test('landscape playback controls have separate targets and project tiles can scroll as a whole', async () => {
  const wrong = [];
  for (const [width, height] of [[320, 520], [568, 300], [667, 300], [740, 360], [1024, 620]]) {
    await p.setViewportSize({ width, height });
    for (const ratio of ['16:9', '9:16']) {
      await p.evaluate(tall => ed.do([{ op: 'setProject', width: tall ? 1080 : 1920, height: tall ? 1920 : 1080 }], 'Shape'), ratio === '9:16');
      await still(p.locator('.play'));
      if (await p.evaluate(() => {
        const rects = [...document.querySelectorAll('.clock,.transport button')].filter(el => el.checkVisibility()).map(el => el.getBoundingClientRect());
        return rects.some((r, i) => i > 0 && rects[i - 1].right > r.left + 1);
      })) wrong.push([width, ratio]);
    }
  }
  await p.setViewportSize({ width: 667, height: 300 });
  await p.locator('.path button').first().tap();
  const list = p.locator('dialog.projects ul');
  await list.waitFor();
  if (await list.evaluate(el => el.clientHeight < el.querySelector('li').clientHeight)) wrong.push('clipped project tile');
  await p.locator('dialog.projects [aria-label="Close"]').tap();
  await p.setViewportSize({ width: 360, height: 740 });
  await fresh();
  assert.deepEqual(wrong, []);
});
await test('project renaming survives the phone keyboard and long names fit Export', async () => {
  const name = p.getByLabel('Project name'), title = 'EveningAtTheMarket'.repeat(7);
  await name.tap();
  await p.setViewportSize({ width: 360, height: 390 });
  await still(name);
  const focused = await name.evaluate(el => document.activeElement === el && el.checkVisibility());
  await p.setViewportSize({ width: 320, height: 600 });
  await name.fill(title);
  await name.press('Enter');
  await p.getByRole('button', { name: 'Export', exact: true }).tap();
  const overflow = await p.locator('dialog .modal-body').evaluate(el => el.scrollWidth - el.clientWidth);
  await p.locator('dialog [aria-label="Close"]').tap();
  await p.setViewportSize({ width: 360, height: 740 });
  assert.equal(focused, true);
  assert.ok(overflow <= 1, `Export is ${overflow}px too wide`);
});
await test('the timeline and the panels take turns', async () => {
  assert.ok(await seen('.timeline')); assert.equal(await tab('Timeline').getAttribute('aria-selected'), 'true');
  await tab('Media').tap(); assert.ok(await seen('.library')); assert.ok(!(await seen('.timeline'))); assert.ok(await p.getByRole('button', { name: 'Import files' }).isVisible());
  await tab('Adjust').tap(); assert.ok(await seen('.side')); assert.ok(!(await seen('.library'))); await tab('Timeline').tap(); assert.ok(await seen('.timeline')); assert.ok(!(await seen('.side')));
});
await test('no panel is wider than the phone, and every button is big enough for a finger', async () => {
  const wrong = []; await p.evaluate(() => ed.select(['a']));
  for (const t of ['Timeline', 'Adjust', 'Media', 'Text', 'Captions', 'Script', 'Shorts', 'Effects', 'Transitions', 'Review', 'Agent', 'History']) {
    await tab(t).tap(); await wait(120);
    wrong.push(...await p.evaluate(t => {
      const out = [], shown = e => e.checkVisibility({ visibilityProperty: true }); if (document.documentElement.scrollWidth > innerWidth) out.push(`${t}: the page is ${document.documentElement.scrollWidth} px wide`);
      for (const e of document.querySelectorAll('.lib-body, .side-body, .script-scroll, .transport, .top')) if (shown(e) && e.scrollWidth > e.clientWidth + 1) out.push(`${t}: ${e.className} is ${e.scrollWidth} px wide and has ${e.clientWidth}`);
      for (const e of document.querySelectorAll('button, [role=tab], input[type=range]')) { if (!shown(e) || e.closest('.clip') || e.matches('.cut, .swatches button')) continue; const r = e.getBoundingClientRect(); if (r.width && (r.width < 30 || r.height < 24)) out.push(`${t}: "${e.getAttribute('aria-label') ?? e.textContent}" is ${Math.round(r.width)} x ${Math.round(r.height)}`); }
      return out;
    }, t));
  }
  await tab('Timeline').tap(); assert.deepEqual([...new Set(wrong)], []);
});
await test('the agent has a field to write in, which grows with the text', async () => { await tab('Agent').tap(); const f = p.locator('#prompt'), tall = async () => (await f.boundingBox()).height, one = await tall(); assert.ok(one >= 28, `${one} px high`); await f.evaluate(e => { e.disabled = false; }); await f.fill('one\ntwo\nthree'); assert.ok(await tall() > one + 25); await f.fill(''); assert.equal(await tall(), one); await tab('Timeline').tap(); });
await test('a swipe over clips scrolls the timeline, and nothing else happens', async () => {
  await p.evaluate(() => { ed.select([]); ed.seek(10); }); const [cx, cy] = await middle('[data-clip=a]'), before = await clip('a'), past = await p.evaluate(() => ed.history.past.length);
  await swipe([[300, cy]], [[90, cy]]); const now = await left(); assert.ok(now > 120, `scrolled to ${now}`); assert.deepEqual(await clip('a'), before); assert.deepEqual(await p.evaluate(() => [ed.selection.length, ed.frame, ed.history.past.length]), [0, 10, past]); return { scrolled: Math.round(now), cx: Math.round(cx) };
});
await test('a swipe beside the clips scrolls too, and the orange line stays', async () => { await p.evaluate(() => { document.querySelector('.tl-scroll').scrollLeft = 0; ed.seek(5); }); const r = await p.locator('.row.audio .lane').first().boundingBox(); await swipe([[300, r.y + 20]], [[120, r.y + 20]]); assert.ok(await left() > 100); assert.equal(await p.evaluate(() => ed.frame), 5); });
await test('a tap chooses a clip, and a tap beside it moves the orange line', async () => {
  await p.evaluate(() => { document.querySelector('.tl-scroll').scrollLeft = 0; }); await wait(100); const at = await middle('[data-clip=c]'); await p.touchscreen.tap(...at); await wait(120); assert.deepEqual(await p.evaluate(() => ed.selection), ['c']); assert.ok(await seen('.timeline'), 'the timeline stays');
  const r = await p.locator('.row.audio .lane').first().boundingBox(); await p.touchscreen.tap(200, r.y + 20); await wait(120); assert.deepEqual(await p.evaluate(() => ed.selection), []); const f = await p.evaluate(() => ed.frame); assert.ok(f > 5, `at ${f}`);
});
await test('a clip that is held can be moved', async () => { await fresh(); const at = await middle('[data-clip=c]'), was = await clip('c'); await swipe([at], [[at[0] + 70, at[1]]], { rest: 480 }); const now = await clip('c'); assert.ok(now.start > was.start + 5, `${was.start} to ${now.start}`); assert.equal(await left(), 0); assert.equal(await p.locator('.pop').count(), 0, 'no menu opens'); return { from: was.start, to: now.start }; });
await test('the ends of the chosen clip trim it', async () => { await fresh(); await p.touchscreen.tap(...await middle('[data-clip=c]')); await wait(150); const g = await middle('[data-clip=c] .grip.r'), was = await clip('c'); await swipe([g], [[g[0] - 40, g[1]]]); const now = await clip('c'); assert.equal(now.start, was.start); assert.ok(now.duration < was.duration - 3, `${was.duration} to ${now.duration}`); assert.equal(await left(), 0); });
await test('two fingers zoom the timeline', async () => { await fresh(); const w = () => p.locator('[data-clip=a]').evaluate(e => e.getBoundingClientRect().width), y = (await middle('[data-clip=a]'))[1], before = await w(); await swipe([[150, y], [210, y]], [[90, y], [270, y]]); const after = await w(); assert.ok(after > before * 2 && after < before * 4, `${before} to ${after}`); assert.deepEqual(await p.evaluate(() => ed.selection), []); return { times: +(after / before).toFixed(2) }; });
await test('two fingers resize and turn a clip on the picture', async () => {
  await fresh(); await p.evaluate(() => { ed.select(['c']); ed.seek(60); }); await wait(300); const [cx, cy] = await middle('.box'); await swipe([[cx - 30, cy], [cx + 30, cy]], [[cx - 30, cy - 35], [cx + 30, cy + 35]]); const c = await clip('c');
  assert.ok(c.scale > 1.2 && c.scale < 2.2, `scale ${c.scale}`); assert.ok(c.rotation > 35 && c.rotation < 65, `turned ${c.rotation}`); assert.equal(await p.evaluate(() => ed.history.past.at(-1).label), 'Resize on canvas'); return { scale: c.scale, turned: c.rotation };
});
await test('text: a tap on a style opens the words, and the keyboard leaves room for the picture', async () => {
  await fresh(); await tab('Text').tap(); await p.locator('.styles button').first().tap(); await p.waitForFunction(() => document.activeElement?.matches('.adjust textarea'), null, { timeout: 10000 }); await p.setViewportSize({ width: 360, height: 400 }); await wait(200);
  const r = await p.evaluate(() => { const c = document.querySelector('.canvas').getBoundingClientRect(), t = document.activeElement.getBoundingClientRect(); return { picture: Math.round(c.height), field: t.top >= c.bottom && t.bottom <= innerHeight }; }); await p.setViewportSize({ width: 360, height: 740 }); assert.ok(r.picture > 90 && r.field, JSON.stringify(r)); return r;
});
await test('a track is muted and hidden from the button at its start', async () => { await fresh(); await p.locator('.head.one button[aria-label=Logos]').tap(); await p.getByRole('menuitem', { name: 'Hide' }).tap(); assert.equal(await p.evaluate(() => ed.project.tracks.find(t => t.id === 'top').hidden), true); });
await test('turned on its side, the picture is beside the timeline', async () => {
  await p.setViewportSize({ width: 740, height: 360 }); await wait(250); const r = await p.evaluate(() => { const at = s => document.querySelector(s).getBoundingClientRect(), s = at('.stage'), t = at('.timeline'), c = at('.canvas'), bar = document.querySelector('.tl-bar'); return { beside: s.right <= t.left + 1, tall: Math.round(c.height), wide: document.documentElement.scrollWidth, over: bar.scrollWidth - bar.clientWidth, broken: [...bar.querySelectorAll('button')].filter(b => { const q = document.createRange(); q.selectNodeContents(b); return new Set([...q.getClientRects()].filter(r => r.width && r.height < 30).map(r => Math.round(r.bottom / 12))).size > 1; }).map(b => b.textContent) }; }); await p.setViewportSize({ width: 360, height: 740 }); await wait(200); assert.ok(r.beside && r.tall > 140 && r.wide <= 740 && r.over <= 1 && !r.broken.length, JSON.stringify(r)); return r;
});
await test('what the apps cover is shown on tall videos only', async () => {
  assert.equal(await p.getByRole('button', { name: 'Show what the apps cover' }).count(), 0); await p.evaluate(() => ed.do([{ op: 'setProject', width: 1080, height: 1920 }], 'x')); await p.getByRole('button', { name: 'Show what the apps cover' }).tap(); assert.ok(await p.locator('svg.cover').isVisible());
  await p.keyboard.press('f'); await p.waitForFunction(() => document.fullscreenElement); await p.evaluate(() => document.exitFullscreen()); await p.waitForFunction(() => !document.fullscreenElement); assert.ok(await p.locator('svg.cover').isVisible(), 'F still means full screen');
  const same = await p.evaluate(() => { const a = document.querySelector('.cover').getBoundingClientRect(), b = document.querySelector('.canvas').getBoundingClientRect(); return Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1; }); assert.ok(same); await p.getByRole('button', { name: 'Show what the apps cover' }).tap(); assert.equal(await p.locator('svg.cover').count(), 0);
});
await test('light and dark: the choice stays, and going back follows the device again', async () => {
  const back = () => p.evaluate(() => [getComputedStyle(document.querySelector('.top')).backgroundColor, document.querySelector('meta[name=theme-color]').content]), light = ['rgb(248, 248, 246)', '#f8f8f6'], dark = ['rgb(34, 34, 35)', '#222223'], pick = async name => { await p.getByRole('button', { name: 'Help and settings' }).tap(); await p.getByRole('menuitem', { name }).tap(); await wait(80); };
  await p.emulateMedia({ colorScheme: 'light' }); assert.deepEqual(await back(), light); await pick('Dark mode'); assert.deepEqual(await back(), dark); await p.reload(); await p.waitForFunction(() => window.ed && !ed.loading); assert.deepEqual(await back(), dark);
  await pick('Light mode'); assert.deepEqual(await back(), light); assert.equal(await p.evaluate(() => localStorage.getItem('reelwire.theme')), null); await p.emulateMedia({ colorScheme: 'dark' }); assert.equal((await back())[0], dark[0]); await p.emulateMedia({ colorScheme: 'light' });
});
await test('help: every topic opens and leads somewhere', async () => {
  await p.getByRole('button', { name: 'Help and settings' }).tap(); await p.getByRole('menuitem', { name: 'Help' }).tap(); const n = await p.locator('.help section').count(); assert.ok(n >= 10);
  for (let i = 0; i < n; i++) {
    if (!(await p.locator('.help').count())) await p.evaluate(() => ed.set({ dialog: 'help' })); const s = p.locator('.help section').nth(i), head = s.locator('h3 button'); if (await head.getAttribute('aria-expanded') !== 'true') await head.tap();
    assert.equal(await s.locator('li').count(), 3); assert.equal(await p.locator('.help ol').count(), 1, 'one at a time'); await s.locator('.btn').tap(); await p.locator('.help').waitFor({ state: 'detached', timeout: 10000 }); await p.evaluate(() => ed.set({ dialog: null })); await wait(40);
  }
  assert.equal(await p.locator('.if-keys').count() ? await p.locator('.if-keys').first().isVisible() : false, false, 'phones have no keys'); return { topics: n };
});
await test('no errors in the console', async () => { assert.deepEqual([...new Set(x.errors)], []); });
await x.close(); done();
