import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { start } from './lib.mjs';

const x = await start({ port: 4795 }), { p } = x;
try {
  p.setDefaultTimeout(8000);
  const file = (name, seconds) => {
    const path = x.dir + '/' + name + '.mp4';
    execFileSync('ffmpeg', ['-loglevel','error','-f','lavfi','-i',name + '=size=320x180:rate=30:duration=' + seconds,'-c:v','libx264','-pix_fmt','yuv420p',path]);
    return path;
  };
  const pick = async (button, path) => {
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), button.click()]);
    await fc.setFiles(path);
  };
  const button = name => p.getByRole('button',{name,exact:true});
  const main = () => p.evaluate(() => ed.project.tracks[0].clips.map(c => [c.name,c.start,c.duration,c.in]));
  await pick(p.locator('.drop'), file('testsrc2',4));
  await p.waitForFunction(() => ed.length === 120);
  await p.evaluate(() => ed.seek(30));
  await button('Add video').click();
  await pick(button('Choose video from device'),file('smptebars',2));
  await p.waitForFunction(() => ed.length === 180);
  assert.deepEqual(await main(),[['testsrc2.mp4',0,30,0],['smptebars.mp4',30,60,0],['testsrc2.mp4',90,90,1]]);
  const size = await p.evaluate(async () => {
    const job = ed.export({ format:'mp4', height:360, quality:'draft' },async f => f.size);
    await job.promise;
    return job.result;
  });
  assert.ok(size > 10000);
  await p.evaluate(()=>{ ed.undo(); });
  assert.deepEqual(await main(),[['testsrc2.mp4',0,120,0]]);
  const reuse = async title => {
    await button('Add video').click();
    await p.getByRole('radio',{ name:new RegExp(title) }).check();
    await p.locator('.video-library button',{hasText:'smptebars.mp4'}).click();
  };
  await reuse('Add to end');
  assert.deepEqual((await main())[1],['smptebars.mp4',120,60,0]);
  await p.evaluate(()=>ed.seek(45));
  await reuse('Overlay at orange line');
  assert.equal((await main()).length,2);
  assert.equal(await p.evaluate(()=>ed.project.tracks[1].clips[0].start),45);
  assert.deepEqual(x.errors,[]);
  console.log('Passed exact insert, source resume, export, undo, append and overlay');
} finally { await x.close(); }
