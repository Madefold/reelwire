import { applyOps, type Op } from './ops.ts';
import type { Project } from './types.ts';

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
  undo(): HistoryEntry | null { const e = this.past.pop(); if (!e) return null; this.future.push(e); this.project = e.before; this.mergeKey = undefined; return e; }
  redo(): HistoryEntry | null { const e = this.future.pop(); if (!e) return null; this.past.push(e); this.project = e.after; this.mergeKey = undefined; return e; }
  /** Undoes back to just before the given entry. */
  undoTo(id: number): number { let k = 0; while (this.past.some(e => e.id === id)) { this.undo(); k++; } return k; }
}
