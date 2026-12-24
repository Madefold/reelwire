import { joinWords } from './captions.ts';
import { fail } from './checks.ts';
import { unheard, voices } from './hearing.ts';
import type { Op } from './ops.ts';
import { cleanUp, correct, cutRuns, inOne, moveWords, places, playsOn, quote, said, sentences, type CleanUp, type Cut, type Levels, type Said } from './script.ts';
import { projectFrames, type Project } from './types.ts';

/** The script for agents: numbered lines, and edits that name a line and quote its words. Models count badly, so nothing here asks for the number of a word. */

export interface Part { line: number; to_line?: number; words?: string; nth?: number }
export interface Wish extends Omit<CleanUp, 'except'> { action?: string; parts?: Part[]; before?: number; text?: string; everywhere?: boolean; from?: number; to?: number }
/** What a wish comes to: the operations, a name for the undo history, and the answer once they are done. */
export interface Plan { ops: Op[]; label: string; answer: (after: Project) => string }

const MOST = 300, KINDS = [['pause', 'long pause'], ['filler', 'filler word'], ['repeat', 'repeat']] as const, some = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`, short = (s: string) => (s.length > 40 ? `${s.slice(0, 39).trimEnd()}…` : s);
const line = (words: Said[], [a, b]: [number, number], n: number) => `${n + 1} ${words[a].start.toFixed(2)}-${words[b - 1].end.toFixed(2)} ${joinWords(words.slice(a, b))}`;
const tell = (cuts: Cut[]) => KINDS.flatMap(([k, name]) => { const n = cuts.filter(c => c.kind === k); return n.length ? [`${some(n.length, name)} (${n.reduce((s, c) => s + c.to - c.from, 0).toFixed(1)} s)`] : []; }).join(', ');

/** The lines from one number to another, or all of them when there are few. */
function show(p: Project, from = 0, to = Infinity): string {
  const words = said(p), all = sentences(words); if (!all.length) return 'No words are left.'; const a = Math.max(0, all.length <= 40 && to < Infinity ? 0 : from), b = Math.min(all.length, all.length <= 40 ? all.length : to, a + MOST);
  return [...(a > 0 ? [`... ${some(a, 'line')} before`] : []), ...all.slice(a, b).map((l, i) => line(words, l, a + i)), ...(b < all.length ? [`... ${some(all.length - b, 'line')} after. Use from and to to see them.`] : [])].join('\n');
}

export function byWords(p: Project, levels: Levels, w: Wish): Plan {
  const words = said(p), all = sentences(words), action = w.action ?? 'read', name = (id: string) => `"${p.media.find(m => m.id === id)!.name}"`, silent = voices(p, levels).filter(id => unheard(p, p.media.find(m => m.id === id)!).length).map(name);
  if (!words.length) fail(p.tracks.some(t => t.clips.length) ? 'The words of this video are not known yet. Call transcribe first.' : 'There is nothing on the timeline.');
  const run = (x: Part): [number, number] => {
    const get = (n: number) => all[n - 1] ?? fail(`There is no line ${n}. The script has ${all.length}. Lines get new numbers with every change, so read it again.`), [a] = get(x?.line), b = get(x.to_line ?? x.line)[1]; if (b <= a) fail('to_line must not be before line'); if (!x.words) return [a, b - 1];
    const hits = quote(words, a, b, x.words); if (!hits.length) fail(`"${x.words}" is not in line ${x.line}, which says: ${joinWords(words.slice(a, b))}`); if (hits.length > 1 && !x.nth) fail(`"${x.words}" is in line ${x.line} ${hits.length} times. Say which one with nth, or quote more words.`);
    return hits[(x.nth ?? 1) - 1] ?? fail(`"${x.words}" is in line ${x.line} only ${hits.length === 1 ? 'once' : `${hits.length} times`}`);
  };
  const runs = () => (Array.isArray(w.parts) && w.parts.length ? w.parts.map(run) : fail(`${action} needs parts, for example [{"line": 2, "words": "you know"}]`)), only = () => { const r = runs(); return r.length === 1 ? r[0] : fail(`${action} takes one part at a time`); };
  const say = ([a, b]: [number, number]) => joinWords(words.slice(a, b + 1)), long = (q: Project) => `The video is ${(projectFrames(q) / q.fps).toFixed(2)}s long.`, near = (q: Project, i: number) => { const n = said(q), l = Math.max(0, sentences(n).findIndex(([, b]) => b > i)); return show(q, l - 4, l + 8); };
  switch (action) {
    case 'read': {
      const from = w.from ?? 0, to = w.to ?? Infinity, a = all.findIndex(l => words[l[1] - 1].end > from), b = all.findLastIndex(l => words[l[0]].start < to) + 1, cuts = cleanUp(p, { pauses: true, fillers: true, repeats: true }, levels), found = tell(cuts);
      if (a < 0 || b <= a) fail('Nobody speaks in that range.');
      return { ops: [], label: '', answer: () => `${some(words.length, 'word')} in ${some(all.length, 'line')}. ${long(p)}\n${w.from === undefined && w.to === undefined ? show(p) : [...all.slice(a, b).slice(0, MOST).map((l, i) => line(words, l, a + i)), ...(b - a > MOST ? [`... ${some(b - a - MOST, 'line')} more in this range`] : [])].join('\n')}\n\nclean_up would take out ${found || 'nothing'}.${cuts.some(c => c.words) ? ` Words: ${cuts.filter(c => c.words).slice(0, 40).map(c => `"${short(say(c.words!))}" ${c.from.toFixed(1)}s`).join(', ')}.` : ''}${silent.length ? `\nNot heard yet: ${silent.join(', ')}. Call transcribe to add ${silent.length === 1 ? 'it' : 'them'}.` : ''}` };
    }
    case 'cut': { const r = runs(), first = Math.min(...r.map(x => x[0])), n = r.reduce((s, [a, b]) => s + b - a + 1, 0); return { ops: cutRuns(p, r, levels), label: r.length === 1 ? `Cut "${short(say(r[0]))}"` : `Cut ${some(n, 'word')}`, answer: q => `Cut ${some(words.length - said(q).length, 'word')}. ${long(q)} The lines now:\n${near(q, first)}` }; }
    case 'move': {
      const [a, b] = only(), n = w.before; if (n === undefined) fail('move needs before: the number of the line the words go in front of'); const to = n === all.length + 1 ? words.length : (all[n! - 1] ?? fail(`There is no line ${n}. Use ${all.length + 1} for the end.`))[0], ops = moveWords(p, a, b, to);
      if (!ops.length) fail('These words are there already.'); return { ops, label: `Move "${short(say([a, b]))}"`, answer: q => `Moved. ${long(q)} The lines now:\n${near(q, to > b ? to - (b - a + 1) : to)}` };
    }
    case 'correct': {
      const [a, b] = only(); if (typeof w.text !== 'string') fail('correct needs text: how the words should be written'); if (!inOne(words, a, b)) fail('These words come from two places of the file. Correct them one part at a time.');
      const old = words.slice(a, b + 1), r = w.everywhere ? [[a, b] as [number, number], ...places(words, old.map(x => x.text)).filter(x => x[0] !== a)] : [[a, b] as [number, number]], ops = correct(p, r, w.text!), more = w.everywhere ? 0 : places(words, old.map(x => x.text)).length - 1;
      if (!ops.length) fail('It is written like this already.'); return { ops, label: `Correct "${short(say([a, b]))}"`, answer: q => `Corrected ${r.length === 1 ? 'it' : `it in ${r.length} places`}.${more > 0 ? ` The same words are in ${some(more, 'other place')}; everywhere: true corrects them too.` : ''} The lines now:\n${near(q, a)}` };
    }
    case 'clean_up': {
      const cuts = cleanUp(p, { pauses: w.pauses !== false, fillers: w.fillers !== false, repeats: w.repeats !== false }, levels); if (!cuts.length) fail('There is nothing to clean up.');
      return { ops: [{ op: 'cutRanges', ranges: cuts.map(c => [c.from, c.to]), through: playsOn(p) }], label: 'Clean up', answer: q => `Took out ${tell(cuts)}. ${long(q)} The lines now:\n${show(q)}` };
    }
    default: return fail(`action must be read, cut, move, correct or clean_up, not "${action}"`);
  }
}
