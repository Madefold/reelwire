import { joinWords } from '../../core/captions.ts';
import { cleanUp, correct, cutRuns, find, inOne, moveWords, places, playsOn, said, type CleanUp, type Cut, type Kind, type Said } from '../../core/script.ts';
import { ed } from '../editor.ts';

/** Words from the first to the last one. */
export type Run = [number, number];
/** A place between words: before or after this one. */
export interface Edge { i: number; past: boolean }
export const FINDS = [{ id: 'pauses', kind: 'pause', name: 'Long pauses' }, { id: 'fillers', kind: 'filler', name: 'Filler words' }, { id: 'repeats', kind: 'repeat', name: 'Repeated words' }] as const satisfies { id: keyof CleanUp; kind: Kind; name: string }[];
/** A stretch of the timeline the script points at, in frames. */
export interface Mark { from: number; to: number; kind: 'picked' | 'gone' }

/** Keeps the last result as long as what it was made from stays the same. */
const once = () => { let key: unknown[] = [], v: unknown; return <T>(k: unknown[], make: () => T): T => { if (k.length !== key.length || k.some((x, i) => x !== key[i])) { v = make(); key = k; } return v as T; }; };

/** What is going on in the script. It belongs to no project, so it is not saved. */
class Script {
  runs: Run[] = [];
  /** Where the selection began, and the end of it that moves. */
  anchor = 0;
  head = 0;
  /** Words that wait to be put somewhere else, and where they would go now. */
  moving: Run | null = null;
  spot: Edge = { i: 0, past: false };
  /** Words that are being written differently. */
  fixing: Run | null = null;
  query: string | null = null;
  /** What is being looked for while cleaning up. */
  tidy: { pauses: boolean; fillers: boolean; repeats: boolean } | null = null;
  /** Finds that stay in the video. */
  keep = new Set<string>();
  private of: Said[] = [];
  private cuts = once();
  private hit = once();

  /** The words now. Numbers of words only mean something for the script they were taken from, so a selection ends when that changes. */
  get words(): Said[] {
    const now = said(ed.project), was = this.of; if (now === was) return now; this.of = now;
    const same = (i: number) => was[i]?.media === now[i]?.media && was[i]?.i === now[i]?.i;
    if (was.length !== now.length || ![...this.runs, this.moving ?? [], this.fixing ?? []].flat().every(same)) { this.runs = []; this.moving = this.fixing = null; this.head = this.anchor = Math.max(0, Math.min(now.length - 1, this.head)); }
    return now;
  }
  /** After an edit of its own: what is chosen next counts for the new script. */
  private renew() { this.of = said(ed.project); return this.of.length; }
  get count() { return this.runs.reduce((n, [a, b]) => n + b - a + 1, 0); }
  get seconds() { const w = this.words; return this.runs.reduce((n, [a, b]) => n + w[b].end - w[a].start, 0); }
  get text() { const w = this.words; return this.runs.map(([a, b]) => joinWords(w.slice(a, b + 1))).join('\n'); }
  /** The selection for an agent that is told "this part". */
  get told() { const w = this.words; return ed.lib === 'script' && this.runs.length ? `selected in the script: ${this.runs.slice(0, 5).map(([a, b]) => { const t = joinWords(w.slice(a, b + 1)); return `"${t.length > 300 ? `${t.slice(0, 299)}…` : t}" ${w[a].start.toFixed(2)}-${w[b].end.toFixed(2)}s`; }).join(', ')}` : ''; }
  get hits(): Run[] { const w = this.words, q = this.query ?? ''; return this.hit([w, q], () => find(w, q)); }

  choose(runs: Run[], anchor = runs[0]?.[0] ?? this.anchor, head = runs.at(-1)?.[1] ?? this.head) { this.runs = runs; this.anchor = anchor; this.head = head; ed.emit(); }
  go(i: number) { const w = this.words[i]; if (w) ed.seek(Math.round(w.start * ed.project.fps)); }
  /** Selects one word, or everything from where the selection began up to it, and goes there. */
  to(i: number, more = false) {
    const n = this.words.length; if (!n) return; i = Math.max(0, Math.min(n - 1, i)); const from = this.runs[0]?.[0]; if (more && !this.runs.length) this.anchor = this.head;
    const run: Run = more ? [Math.min(this.anchor, i), Math.max(this.anchor, i)] : [i, i]; this.choose([run], more ? this.anchor : i, i); if (!more || run[0] !== from) this.go(run[0]);
  }
  /** The word that is spoken at the orange line, or the one after it. */
  now(frame = ed.frame): number { const w = this.words, t = (frame + 0.5) / ed.project.fps; let a = 0, z = w.length; while (a < z) { const m = (a + z) >> 1; if (w[m].start <= t) a = m + 1; else z = m; } return a - 1; }
  private name(runs = this.runs) { const n = runs.reduce((s, [a, b]) => s + b - a + 1, 0); return n === 1 ? `"${this.words[runs[0][0]].text}"` : `${n} words`; }

  remove() {
    if (!this.runs.length) return; this.moving = null; localStorage.setItem('reelwire.script', '1'); const at = this.runs[0][0]; if (!ed.do(cutRuns(ed.project, this.runs, ed.levels), `Cut ${this.name()}`)) return;
    const n = this.renew(), here = Math.max(0, Math.min(at, n - 1)); this.choose([], here, here); if (at < n) this.go(at); else ed.seek(ed.length - 1);
  }
  /** Takes the selected words up, to put them down somewhere else. */
  hold() { if (this.runs.length !== 1) return; this.moving = this.runs[0]; this.spot = { i: this.runs[0][1], past: true }; ed.emit(); }
  aim({ i, past }: Edge) { const n = this.words.length, spot = i < 0 ? { i: 0, past: false } : i >= n ? { i: n - 1, past: true } : { i, past }; if (spot.i === this.spot.i && spot.past === this.spot.past) return; this.spot = spot; ed.emit(); }
  letGo() { if (!this.moving) return; this.moving = null; ed.emit(); }
  /** Puts them down where they are aimed at. */
  drop() {
    const m = this.moving, to = this.spot.i + Number(this.spot.past); if (!m) return; this.moving = null; const ops = moveWords(ed.project, m[0], m[1], to), n = m[1] - m[0] + 1; if (!ops.length || !ed.do(ops, `Move ${this.name([m])}`)) return this.choose([m]);
    const at = to > m[1] ? to - n : to; this.renew(); this.choose([[at, at + n - 1]]); this.go(at);
  }
  /** Opens the selected words for writing. Only words that follow each other in one file can be written together. */
  fix() { const [a, b] = this.runs[0] ?? []; if (a === undefined) return; let z = b!; while (z > a && !inOne(this.words, a, z)) z--; this.fixing = [a, z]; ed.emit(); }
  write(text: string) {
    const f = this.fixing; if (!f) return; const was = this.words.length, old = this.words.slice(f[0], f[1] + 1).map(w => w.text), t = text.trim(); this.fixing = null; const ops = correct(ed.project, [f], t); if (!ops.length || !ed.do(ops, `Correct "${old.join(' ')}"`)) return ed.emit();
    const n = this.renew() - was + old.length; this.choose(n > 0 ? [[f[0], f[0] + n - 1]] : [], f[0], f[0]);
    // A name that was misheard once was probably misheard every time.
    const more = t && old.join('').length > 2 ? places(this.words, old).length : 0;
    if (more) ed.toast(`"${old.join(' ')}" was heard ${more === 1 ? 'once more' : `${more} more times`}.`, false, { label: more === 1 ? 'Correct it too' : 'Correct all', run: () => { ed.do(correct(ed.project, places(said(ed.project), old), t), `Correct all "${old.join(' ')}"`); } });
  }

  // --- cleaning up ---
  /** What goes. `all` also has the finds that were kept, so that they can be taken back. */
  get finds(): { gone: Cut[]; kept: Cut[] } {
    const o = this.tidy, p = ed.project; if (!o) return NOTHING;
    return this.cuts([p, o, this.keep, ed.levels.size], () => ({ gone: cleanUp(p, { ...o, except: this.keep }, ed.levels), kept: this.keep.size ? cleanUp(p, o, ed.levels).filter(c => this.keep.has(c.key)) : [] }));
  }
  start() { this.tidy = { pauses: true, fillers: true, repeats: true }; this.keep = new Set(); this.runs = []; this.moving = this.fixing = this.query = null; ed.emit(); }
  stop() { this.tidy = null; ed.emit(); }
  flip(key: string) { const next = new Set(this.keep); if (!next.delete(key)) next.add(key); this.keep = next; ed.emit(); }
  clean() {
    const { gone } = this.finds, before = ed.length; if (!gone.length) return; const at = gone[0].from, n = (k: Kind) => gone.filter(c => c.kind === k).length, say = [[n('pause'), 'pause'], [n('filler'), 'filler word'], [n('repeat'), 'repeat']].flatMap(([k, s]) => (k ? [`${k} ${s}${k === 1 ? '' : 's'}`] : [])).join(', ');
    if (!ed.do([{ op: 'cutRanges', ranges: gone.map(c => [c.from, c.to]), through: playsOn(ed.project) }], 'Clean up')) return; this.tidy = null; this.keep = new Set(); ed.seek(at * ed.project.fps);
    ed.toast(`Took out ${say}. ${((before - ed.length) / ed.project.fps).toFixed(1)} s shorter.`, false, { label: 'Undo', run: () => { if (ed.history.past.at(-1)?.label === 'Clean up') ed.undo(); } });
  }
  /** What the timeline shows of it. */
  get marks(): Mark[] {
    if (ed.lib !== 'script') return []; const f = ed.project.fps, w = this.words;
    return this.tidy ? this.finds.gone.map(c => ({ from: c.from * f, to: c.to * f, kind: 'gone' })) : this.runs.map(([a, b]) => ({ from: w[a].start * f, to: w[b].end * f, kind: 'picked' }));
  }
}
const NOTHING = { gone: [] as Cut[], kept: [] as Cut[] };
export const script = new Script();
