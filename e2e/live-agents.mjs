import assert from 'node:assert/strict';
import { start } from './lib.mjs';

const which = process.argv[2] ? [process.argv[2]] : ['claude', 'codex'];
const x = await start({ port: 4795 });
try {
  const { p } = x;
  await p.getByRole('button', { name: 'Open the sample' }).click();
  await p.waitForFunction(() => window.ed.length > 0);
  await p.waitForTimeout(500);

  for (const provider of which) {
    console.log(`Testing live ${provider} via Reelwire Agent side panel...`);
    const beforePast = await p.evaluate(() => window.ed.history.past.length);
    await p.evaluate(prov => {
      const a = document.querySelector('.status');
      a?.dispatchEvent(new Event('noop'));
      window.ed.set({ side: 'agent' });
      const sel = document.querySelector('.composer select');
      if (sel) {
        sel.value = prov;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, provider);

    const prompt = 'Call get_project and add one text clip at 12s lasting 2s with text "DONE BY AGENT" (label: "Add end card"). Reply in one short sentence with the new total length.';
    await p.locator('#prompt').fill(prompt);
    await p.locator('#prompt').press('Enter');

    try {
      await p.waitForFunction(
        () => {
          const all = document.querySelectorAll('.chat .them');
          const last = all[all.length - 1];
          return last && !last.classList.contains('running') && (last.textContent?.trim().length ?? 0) > 0;
        },
        undefined,
        { timeout: 120000 }
      );
    } catch (e) {
      const snap = await p.evaluate(() => {
        const all = document.querySelectorAll('.chat .them');
        const last = all[all.length - 1];
        return {
          chat: document.querySelector('.chat')?.textContent?.trim(),
          cls: last?.className,
          past: window.ed.history.past.map(h => ({ label: h.label, by: h.by })),
        };
      });
      console.error(`TIMEOUT SNAPSHOT (${provider}):`, JSON.stringify(snap));
      throw e;
    }

    const result = await p.evaluate(() => {
      const all = document.querySelectorAll('.chat .them');
      const last = all[all.length - 1];
      return {
        cls: last?.className,
        text: last?.textContent?.trim(),
        tools: [...(last?.querySelectorAll('ol li') ?? [])].map(li => li.textContent),
        past: window.ed.history.past.map(h => ({ label: h.label, by: h.by })),
        len: window.ed.length / window.ed.project.fps,
      };
    });
    console.log(`  ${provider} result:`, JSON.stringify(result));
    assert.ok(!result.cls?.includes('error'), `${provider} errored: ${result.text}`);
    assert.ok(result.past.length > beforePast, `${provider} made no timeline edit`);
    assert.ok(result.len >= 13.9, `${provider} expected length >= 14s, got ${result.len}`);

    // Undo the agent's batch in one step and clear chat for the next provider
    await p.evaluate(() => { window.ed.undo(); });
    const afterUndo = await p.evaluate(() => window.ed.history.past.length);
    assert.equal(afterUndo, beforePast, `${provider} edit did not undo cleanly in one step`);
    await p.getByRole('button', { name: 'Start a new conversation' }).click();
    console.log(`  ok  ${provider} completed end-to-end edit and undid in one step`);
  }
  assert.deepEqual(x.errors, [], `Browser errors: ${JSON.stringify(x.errors)}`);
} finally {
  await x.close();
}
