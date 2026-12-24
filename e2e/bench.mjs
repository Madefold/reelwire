import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { start } from './lib.mjs';

const MEDIA = process.env.REELWIRE_TEST_MEDIA ?? 'e2e/media';
const x = await start({ port: 4775 });
try {
  const { p } = x;
  await p.evaluate(() => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.id = 'bench-up';
    inp.onchange = () => window.ed.addFiles([...inp.files].map(f => ({ name: f.name, file: f })));
    document.body.append(inp);
  });
  await p.locator('#bench-up').setInputFiles(join(MEDIA, 'clip60.mp4'));
  await p.waitForFunction(() => window.ed.project.media.length === 1 && window.ed.length > 0, { timeout: 30000 });
  await p.waitForTimeout(1000);

  // Measure UI requestAnimationFrame fps during 5 seconds of active 1080p30 playback
  const pb = await p.evaluate(async () => {
    window.ed.seek(0);
    void window.ed.play();
    await new Promise(r => setTimeout(r, 400));
    const start = performance.now();
    let rafs = 0;
    let maxGap = 0;
    let prev = start;
    const f0 = window.ed.frame;
    await new Promise(resolve => {
      function step(now) {
        rafs++;
        maxGap = Math.max(maxGap, now - prev);
        prev = now;
        if (now - start >= 5000) return resolve();
        requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    });
    const f1 = window.ed.frame;
    const elapsed = (performance.now() - start) / 1000;
    const stats = await window.ed.view.call('stats');
    window.ed.pause();
    return { uiFps: +(rafs / elapsed).toFixed(1), maxUiGapMs: +maxGap.toFixed(1), framesPlayed: f1 - f0, elapsedS: +elapsed.toFixed(2), workerStats: stats };
  });
  console.log('playback:', JSON.stringify(pb));
  if (!process.argv.includes('--playback-only')) {
    // Measure 60s 1080p30 MP4 export (H.264 + AAC) through the real app export path
    const rss = () => {
      try {
        return Math.round(execSync("ps -eo rss,args | grep -E 'type=(renderer|gpu-process|utility)' | grep reelwire-e2e | grep -v grep || true").toString().trim().split('\n').filter(Boolean).reduce((a, l) => a + +l.trim().split(' ')[0], 0) / 1024);
      } catch { return 0; }
    };
    let maxRss = 0;
    const iv = setInterval(() => { maxRss = Math.max(maxRss, rss()); }, 500);
    const exp = await p.evaluate(async () => {
      const j = window.ed.export({ format: 'mp4', quality: 'good' }, async (f, r) => ({ ...r, fileSize: f.size }));
      await j.promise;
      return j.result;
    });
    clearInterval(iv);
    console.log('export60:', JSON.stringify({ ...exp, maxRssMB: maxRss }));
  }
  console.log('errors:', x.errors);
} finally {
  await x.close();
}
