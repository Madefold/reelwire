import { applyOps, type Op } from './ops.ts';
import type { Media, Project } from './types.ts';

export interface HistoryEntry { id: number; label: string; by: string; at: number; before: Project; after: Project }

/** One undo history for everyone. Snapshots share unchanged parts, so keeping many is cheap. */
export class History {
  past: HistoryEntry[] = [];
  future: HistoryEntry[] = [];
  private n = 0;
  private limit: number;
  project: Project;
  constructor(project: Project, limit = 300) { this.project = project; this.limit = limit; }

  run(ops: Op[], label: string, by = 'you', mergeKey?: string): string[][] {
    const { project, created } = applyOps(this.project, ops);
    if (project === this.project) return created;
    const last = this.past.at(-1);
    // Dragging a slider makes many tiny edits; they become one undo step.
    if (mergeKey && last?.label === label && last.by === by && this.mergeKey === mergeKey && Date.now() - last.at < 1200 && !this.future.length) this.past[this.past.length - 1] = { ...last, after: project, at: Date.now() };
    else this.past.push({ id: ++this.n, label, by, at: Date.now(), before: this.project, after: project });
    this.mergeKey = mergeKey;
    if (this.past.length > this.limit) this.past.shift();
    this.future = []; this.project = project;
    return created;
  }
  private mergeKey?: string;
  /** What was found out about a file belongs to every moment of the history, so undo never takes it away. */
  learn(media: string, facts: Partial<Pick<Media, 'words' | 'heard' | 'language'>>) {
    const m = applyOps(this.project, [{ op: 'updateMedia', media, set: facts }]).project.media.find(x => x.id === media)!, seen = new Map<Project, Project>();
    const on = (p: Project) => { let q = seen.get(p); if (!q) seen.set(p, (q = { ...p, media: p.media.map(x => (x.id === media ? { ...x, words: m.words, heard: m.heard, language: m.language } : x)) })); return q; }, all = (l: HistoryEntry[]) => l.map(e => ({ ...e, before: on(e.before), after: on(e.after) }));
    this.past = all(this.past); this.future = all(this.future); this.project = on(this.project);
  }
  undo(): HistoryEntry | null { const e = this.past.pop(); if (!e) return null; this.future.push(e); this.project = e.before; this.mergeKey = undefined; return e; }
  redo(): HistoryEntry | null { const e = this.future.pop(); if (!e) return null; this.past.push(e); this.project = e.after; this.mergeKey = undefined; return e; }
  /** Undoes back to just before the given entry. */
  undoTo(id: number): number { let k = 0; while (this.past.some(e => e.id === id)) { this.undo(); k++; } return k; }
}
