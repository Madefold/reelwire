import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { start } from './lib.mjs';

const x = await start({ port: 4794 }), { p } = x;
try {
  const video = x.dir + '/pauses.mp4';
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration=6',
    '-f','lavfi','-i','sine=frequency=440:duration=6','-af',"volume=0:enable='between(t,1,2.5)+between(t,3,5)'",
    '-c:v','libx264','-c:a','aac',video]);
  const [fc] = await Promise.all([p.waitForEvent('filechooser'),p.locator('.drop').click()]);
  await fc.setFiles(video);
  await p.waitForFunction(() => ed.length > 0);
  const original = await p.evaluate(() => ed.length);
  await p.getByRole('tab',{name:'Review'}).click();
  const button = name => p.getByRole('button',{name,exact:true});
  await button('Find pauses').click();
  await p.locator('.pauses').waitFor();
  const boxes = p.locator('.pauses input');
  assert.equal(await boxes.count(),2);
  await boxes.first().uncheck();
  await p.getByLabel('Target seconds').fill('5');
  await button('Hear').click();
  await button('Stop').waitFor();
  await button('Hear').waitFor({ timeout: 5000 });
  assert.equal(await p.evaluate(()=>ed.length),original);
  await button('Apply 1 cut to all tracks').click();
  assert.equal(await p.evaluate(()=>ed.length),150);
  const bytes = await p.evaluate(async () => {
    const job = ed.export({ format:'mp4', height:360, quality:'draft' }, async f => f.size);
    await job.promise;
    return job.result;
  });
  assert.ok(bytes > 10000);
  await p.evaluate(()=>{ ed.undo(); });
  assert.equal(await p.evaluate(()=>ed.length),original);
  await p.evaluate(()=>ed.run([{op:'addCaptions', cues:[
    {start:0,end:.2,text:'Here we go'}, {start:3,end:3.2,text:'Here we go!'}
  ]}],'Test lines'));
  await button('Compare at 00:00.00').click();
  assert.equal(await p.evaluate(()=>ed.frame),0);
  await button('Extend 2 rushed captions').click();
  assert.equal(await p.locator('.review article').count(),1);
  assert.deepEqual(x.errors,[]);
  console.log('Passed pause scan, veto, target runtime, undo, dialogue comparison and caption repair');
} finally { await x.close(); }
