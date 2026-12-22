import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { start } from './lib.mjs';

const MEDIA = process.env.REELWIRE_TEST_MEDIA ?? 'e2e/media';
const OUT = process.env.OUT ?? '/tmp/reelwire-audit';
mkdirSync(OUT, { recursive: true });

const x = await start({ port: 4796, viewport: { width: 1280, height: 720 } });
try {
  const { p } = x;
  const shot = async name => { await p.waitForTimeout(300); await p.screenshot({ path: join(OUT, `${name}.png`) }); };

  // 1. Laptop 1280x720 empty screen
  await shot('01-laptop-empty');

  // 2. Load sample + open Adjust on video/generator clip, Captions with SRT, Media, Effects, Cuts, Keys modal, Project menu
  await p.getByRole('button', { name: 'Open the sample' }).click();
  await p.waitForFunction(() => window.ed.length > 0);
  await p.waitForTimeout(800);
  await shot('02-laptop-sample');

  // Import SRT captions and inspect Captions tab
  await p.evaluate(() => {
    window.ed.do([{ op: 'addCaptions', srt: '1\n00:00:00,500 --> 00:00:02,800\nWelcome to the night market\n\n2\n00:00:03,000 --> 00:00:05,800\nFresh street food all evening\n\n3\n00:00:06,200 --> 00:00:09,000\nLive music under the lights\n' }], 'Add sample captions');
    window.ed.set({ lib: 'captions', side: 'adjust' });
    window.ed.select([window.ed.project.tracks.find(t => t.kind === 'visual').clips[1].id]);
    window.ed.seek(110);
  });
  await p.waitForTimeout(600);
  await shot('03-captions-and-transition-adjust');

  // Select adjustment layer and check Adjust panel + Effects tab
  await p.evaluate(() => {
    const adj = window.ed.project.tracks.flatMap(t => t.clips).find(c => c.type === 'adjustment');
    window.ed.select([adj.id]);
    window.ed.set({ lib: 'effects', side: 'adjust' });
  });
  await p.waitForTimeout(600);
  await shot('04-adjustment-and-effects');

  // Select audio clip and check Adjust panel
  await p.evaluate(() => {
    const aud = window.ed.project.tracks.flatMap(t => t.clips).find(c => c.type === 'audio');
    window.ed.select([aud.id]);
    window.ed.set({ lib: 'media' });
  });
  await shot('05-audio-adjust-and-media');

  // Empty selection -> Project settings + Keys modal
  await p.evaluate(() => { window.ed.select([]); });
  await shot('06-project-settings');
  await p.getByRole('button', { name: 'All keys' }).click();
  await shot('07-keys-modal');
  await p.keyboard.press('Escape');

  // Project menu dropdown
  await p.locator('.project .menu-btn').click();
  await shot('08-project-menu');
  await p.keyboard.press('Escape');

  // Connect modal
  await p.locator('.status').click();
  await shot('09-connect-modal');
  await p.keyboard.press('Escape');

  // Real video + drag canvas handle + narrow 1024px viewport
  await p.setViewportSize({ width: 1024, height: 700 });
  await p.evaluate(() => {
    window.ed.select([]);
    window.ed.set({ side: 'agent', lib: 'media' });
  });
  await p.waitForTimeout(500);
  await shot('10-narrow-1024');

  // Check overflow / clipping issues programmatically across the DOM
  const layoutIssues = await p.evaluate(() => {
    const issues = [];
    for (const el of document.querySelectorAll('.top button, .tabs button, .tl-bar button, .transport button')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const parent = el.closest('header, .tabs, .tl-bar, .transport');
      if (!parent) continue;
      const pr = parent.getBoundingClientRect();
      if (r.right > pr.right + 2 || r.left < pr.left - 2) {
        issues.push({ text: el.textContent?.trim() || el.getAttribute('aria-label'), right: Math.round(r.right), parentRight: Math.round(pr.right) });
      }
    }
    return issues;
  });
  console.log('layoutIssues@1024:', JSON.stringify(layoutIssues));

  // Real video clip adjust panel + multi-select adjust panel
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.evaluate(() => { window.ed.create(); });
  await p.evaluate(() => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.id = 'aud-up'; inp.multiple = true;
    inp.onchange = () => window.ed.addFiles([...inp.files].map(f => ({ name: f.name, file: f })));
    document.body.append(inp);
  });
  await p.locator('#aud-up').setInputFiles([join(MEDIA, 'clip60.mp4'), join(MEDIA, 'logo.png')]);
  await p.waitForFunction(() => window.ed.project.media.length === 2 && window.ed.length > 0, undefined, { timeout: 30000 });
  await p.evaluate(() => {
    const vc = window.ed.project.tracks.flatMap(t => t.clips).find(c => c.type === 'video');
    window.ed.select([vc.id], true);
    window.ed.seek(120);
  });
  await p.waitForTimeout(900);
  await shot('11-real-video-adjust');

  // Programmatic canvas drag & scale test
  const dragCheck = await p.evaluate(async () => {
    const vc = window.ed.project.tracks.flatMap(t => t.clips).find(c => c.type === 'video');
    const before = { x: vc.x, y: vc.y, scale: vc.scale, rotation: vc.rotation };
    window.ed.do([{ op: 'updateClips', clips: [vc.id], set: { scale: 0.7, x: -0.1, y: 0.05, rotation: -4 } }, { op: 'addEffect', clips: [vc.id], type: 'color', params: { contrast: 1.25, warmth: 0.3 } }, { op: 'addEffect', clips: [vc.id], type: 'vignette' }], 'Frame and grade');
    return { before, effects: window.ed.project.tracks.flatMap(t => t.clips).find(c => c.id === vc.id).effects.length };
  });
  await p.waitForTimeout(600);
  await shot('12-video-graded-handles');
  console.log('dragCheck:', JSON.stringify(dragCheck));

  // Verify Canvas drag with real mouse pointer moves
  const boxEl = p.locator('.handles .box .br');
  const brBox = await boxEl.boundingBox();
  if (brBox) {
    const scaleBefore = await p.evaluate(() => window.ed.project.tracks.flatMap(t => t.clips).find(c => c.type === 'video').scale);
    await p.mouse.move(brBox.x + brBox.width / 2, brBox.y + brBox.height / 2);
    await p.mouse.down();
    await p.mouse.move(brBox.x - 40, brBox.y - 25, { steps: 5 });
    await p.mouse.up();
    await p.waitForTimeout(200);
    const scaleAfter = await p.evaluate(() => window.ed.project.tracks.flatMap(t => t.clips).find(c => c.type === 'video').scale);
    console.log('mouseScale:', { scaleBefore, scaleAfter });
  } else {
    console.log('mouseScale: NO BR HANDLE FOUND');
  }

  console.log('errors:', JSON.stringify(x.errors));
} finally {
  await x.close();
}
