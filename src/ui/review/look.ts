import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { isTall } from '../../core/cover.ts';
import { bars, repair, review, type Fault, type Finding, type Known } from '../../core/review.ts';
import { audible } from '../../core/sound.ts';
import type { Clip, Project, TextProps } from '../../core/types.ts';
import { ed, useEd } from '../editor.ts';
import { croppable } from '../faces/faces.ts';
import { follow } from '../faces/Follow.tsx';
import { played } from '../sound/sound.ts';

/** What the editor knows about a project without asking. */
const about = (p: Project): Known => ({ lost: p.id === ed.project.id ? ed.missing : new Set(p.media.filter(m => !ed.files.has(m.id)).map(m => m.id)), levels: ed.levels, spoken: m => ed.talk(m) });

type Facts = Pick<Known, 'loud' | 'sizes'>;
const sized = new WeakMap<TextProps, { shape: string; w: number; h: number }>();
/** What the engine has to find out: how loud clips are, and how large text is in a tall video. */
async function measure(p: Project): Promise<Facts> {
  await ed.measured(); const files = new Map<string, Clip[]>(), loud = new Map<string, number>();
  for (const t of p.tracks) if (!t.muted) for (const c of t.clips) if (!c.duck && audible(p, c) && ed.files.has(c.mediaId!)) files.set(c.mediaId!, [...(files.get(c.mediaId!) ?? []), c]);
  // What is left of one file after cutting is judged together, because a soft sentence may stay soft.
  await Promise.all([...files].map(async ([file, list]) => { const v = await ed.work.call('loud', file, list.map(c => played(p, c))).catch(() => null); if (v !== null) for (const c of list) loud.set(c.id, v); }));
  if (!isTall(p)) return { loud };
  const shape = `${p.width}x${p.height}`, texts = p.tracks.flatMap(t => (t.hidden ? [] : t.clips.filter(c => c.text))), fresh = texts.filter(c => sized.get(c.text!)?.shape !== shape);
  if (fresh.length) (await ed.work.call('sizes', fresh, p.width, p.height).catch(() => [])).forEach((s, i) => sized.set(fresh[i].text!, { shape, ...s }));
  return { loud, sizes: new Map(texts.flatMap(c => { const s = sized.get(c.text!); return s ? [[c.id, s] as const] : []; })) };
}
/** Everything the checks can know about a project. */
export const known = async (p: Project): Promise<Known> => ({ ...about(p), ...(await measure(p)) });

let last: { project: string; facts: Facts } | null = null;
/** What is worth a look, kept up to date while somebody edits. `busy` until everything was measured once. */
export function useReview(): { list: Finding[]; busy: boolean } {
  const e = useEd(), p = useDeferredValue(e.project), [measured, set] = useState(last), facts = measured?.project === p.id ? measured.facts : undefined, heard = e.levels.size, lost = e.missing.size;
  useEffect(() => { let on = true; const t = setTimeout(() => void measure(p).then(f => { if (on) set((last = { project: p.id, facts: f })); }), facts ? 250 : 0); return () => { on = false; clearTimeout(t); }; }, [p, heard, lost]);
  return { list: useMemo(() => review(p, { ...about(p), ...facts }), [p, facts, heard, lost]), busy: !facts };
}

export const things = (n: number) => `${n === 1 ? 'One thing' : `${n} things`} to look at`;
export function jump(frame: number) { if (ed.playing) ed.pause(); ed.seek(frame); }

/** Repairs these kinds of faults in one step. */
export function mend(kinds: Fault[], label: string): void {
  const p = ed.project, wide = kinds.includes('bars') ? bars(p).map(c => c.id) : [], ops = repair(p, { ...about(p), ...(last?.project === p.id ? last.facts : {}) }, kinds); if (!ops.length || !ed.do(ops, label)) return;
  // Filling the frame cuts off the sides, so whoever talks should be in what is left.
  if (croppable(wide).length) follow(wide, true);
}
