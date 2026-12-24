import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { FIELDS } from '../src/core/checks.ts';
import { FAULTS, ORDER } from '../src/core/review.ts';
import { TOOLS } from '../src/shared/tools.ts';

const edit = TOOLS.find(t => t.name === 'edit')!.description;
/** Operations the interface needs but agents reach through a tool of their own. */
const PRIVATE = ['pasteClips', 'addMedia', 'updateMedia', 'defineShader', 'removeShader'];

it('agents are told about every operation', () => expect(Object.keys(FIELDS).filter(op => !edit.includes(`op:"${op}"`))).toEqual(PRIVATE));
it('agents are told about every field of the operations', () => {
  const missing = Object.entries(FIELDS).filter(([op]) => !PRIVATE.includes(op)).flatMap(([op, fields]) => fields.split(' ').filter(f => !new RegExp(`\\b${f}\\b`).test(edit)).map(f => `${op}.${f}`));
  expect(missing).toEqual([]);
});
it('agents are told about everything the review finds and repairs', () => {
  const { description, schema } = TOOLS.find(t => t.name === 'review')!, fix = (schema.properties as { fix: { items: { enum: string[] } } }).fix.items.enum;
  expect(FAULTS.filter(f => !description.includes(`${f}: `))).toEqual([]); expect(fix).toEqual(['all', ...ORDER]);
});
it('no description is cut off by Claude Code, which keeps the first 4,096 characters', () => { for (const t of TOOLS) expect(t.description.length, t.name).toBeLessThan(4096); });
it('the README lists the same tools', () => {
  const rows = readFileSync(new URL('../README.md', import.meta.url), 'utf8').matchAll(/^\| `(\w+)` \|/gm);
  expect([...rows].map(m => m[1]).sort()).toEqual(TOOLS.map(t => t.name).sort());
});
