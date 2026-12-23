import { expect, it } from 'vitest';
import { FIELDS } from '../src/core/checks.ts';
import { TOOLS } from '../src/shared/tools.ts';

const edit = TOOLS.find(t => t.name === 'edit')!.description;
/** Operations the interface needs but agents reach through a tool of their own. */
const PRIVATE = ['pasteClips', 'addMedia', 'updateMedia', 'defineShader', 'removeShader'];

it('agents are told about every operation', () => expect(Object.keys(FIELDS).filter(op => !edit.includes(`op:"${op}"`))).toEqual(PRIVATE));
it('agents are told about every field of the operations', () => {
  const missing = Object.entries(FIELDS).filter(([op]) => !PRIVATE.includes(op)).flatMap(([op, fields]) => fields.split(' ').filter(f => !new RegExp(`\\b${f}\\b`).test(edit)).map(f => `${op}.${f}`));
  expect(missing).toEqual([]);
});
it('no description is cut off by Claude Code, which keeps the first 4,096 characters', () => { for (const t of TOOLS) expect(t.description.length, t.name).toBeLessThan(4096); });
