import { expect, it } from 'vitest';
import { allocate, pauses, review } from '../src/core/review.ts';
import { applyOps, type Op } from '../src/core/ops.ts';
import { emptyProject, projectFrames } from '../src/core/types.ts';

const project = (...extra: Op[]) => applyOps(emptyProject(), [
  { op:'addClip', type:'generator', generator:{type:'solid'}, track:'main', duration:6 }, ...extra
]).project;

it('keeps the opening, ending, breath handles and text intact', () => {
  const levels = new Float32Array(300);
  levels.fill(.2, 50,100).fill(.2,200,250);
  expect(pauses(project(), levels, -42)).toEqual([{ start:65, end:115 }]);
  const p = project({op:'addCaptions', cues:[{start:2.5,end:3.5,text:'Protected'}]});
  expect(pauses(p, levels, -42)).toEqual([{start:65,end:70},{start:110,end:115}]);
  expect(pauses(p, new Float32Array(300), -42)).toEqual([]);
});

it('hits every possible frame count, including over-budget requests', () => {
  const spans = [{start:10,end:20},{start:30,end:32},{start:67,end:104}];
  for (let n=0; n<=52; n++) {
    const cuts = allocate(spans,n);
    for (const cut of cuts) expect(spans.some(s => s.start<=cut.start && s.end>=cut.end)).toBe(true);
    if (!n) { expect(cuts).toEqual([]); continue; }
    const result = applyOps(project(), [{op:'cutRanges',ranges:cuts.map(s=>[s.start/30,s.end/30])}]);
    expect(projectFrames(result.project)).toBe(180-Math.min(n,49));
  }
});

it('compares repeats at frame zero and only extends captions with room', () => {
  const p = project({op:'addCaptions', cues:[
    {start:0,end:.2,text:'Here we go!'}, {start:.2,end:.4,text:'here we go.'}
  ]});
  const issues = review(p);
  expect(issues.find(i=>i.label==='Repeated line')?.earlier).toBe(0);
  const fixes = issues.flatMap(i=>i.fix ? [i.fix] : []);
  expect(fixes).toHaveLength(1);
  const fixed = applyOps(p,fixes).project;
  expect(review(fixed).filter(i=>i.label.includes('characters'))).toHaveLength(1);
  expect(projectFrames(fixed)).toBe(180);
});

it('flags gaps and flash cuts', () => {
  const p = project({op:'addClip',type:'generator',generator:{type:'solid'},track:'main',at:7,duration:.1});
  expect(review(p).map(i=>i.label)).toEqual(['Main track gap','Flash cut']);
});
