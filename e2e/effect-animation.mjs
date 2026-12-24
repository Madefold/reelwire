import assert from 'node:assert/strict';
import { start } from './lib.mjs';
import { listShaders } from '../src/core/registry.ts';

const x = await start({ port: 4776 }), { p } = x;
try {
  p.setDefaultTimeout(8000);
  await p.getByRole('button', { name: 'Open the sample' }).click();
  await p.waitForFunction(() => ed.length > 0);
  for (const kind of ['effect', 'transition']) {
    for (const d of listShaders(null, kind)) {
      assert.equal(await p.evaluate(def => ed.view.call('check', def), d), null, d.name);
    }
  }
  await p.evaluate(() => { ed.seek(0); ed.select(['shot1']); });
  await p.getByRole('tab', { name: 'Effects', exact: true }).click();
  await p.locator('.tiles button', { hasText: 'Shape mask' }).click();
  await p.getByRole('button', { name: 'Add Centre x keyframe' }).click();
  await p.evaluate(() => ed.seek(30));
  const field = p.getByLabel('Centre x value', { exact: true });
  await field.click();
  await field.fill('0.8');
  await field.press('Enter');
  const values = () => p.evaluate(() => {
    const c = ed.project.tracks.flatMap(t => t.clips).find(c => c.id === 'shot1');
    return c.keyframes[c.effects[0].id + '.centreX'].map(k => k.v);
  });
  assert.deepEqual(await values(), [.5, .8]);
  await p.evaluate(() => { ed.undo(); });
  assert.deepEqual(await values(), [.5]);
  await p.evaluate(() => { ed.redo(); ed.seek(15); });
  await p.waitForFunction(() => document.querySelector('[aria-label="Centre x value"]').value === '0.65');
  await p.waitForTimeout(1200);
  await p.reload();
  await p.waitForFunction(() => window.ed && !ed.loading && ed.length);
  assert.deepEqual(await values(), [.5, .8]);
  const bytes = await p.evaluate(async () => {
    ed.do([
      ...['splitTone','lensSplit','spotMosaic'].map(type => ({ op:'addEffect', clips:['shot2'], type })),
      ...['lightLeak','spinZoom','stagger'].map((type,i) => ({ op:'setTransition', clip:'shot'+(i+2), type, duration:.6 })),
    ], 'Try effects');
    const job = ed.export({ format:'mp4', height:360, quality:'draft', to:10 }, async f => f.size);
    await job.promise;
    return job.result;
  });
  assert.ok(bytes > 10000);
  assert.deepEqual(x.errors, []);
  console.log('Passed shader compilation, keyframes, undo, reload, MP4 export', bytes);
} finally { await x.close(); }
