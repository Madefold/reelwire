import { END, entries, lead, tail } from '../../core/archive.ts';
import { INDEX, SUFFIX, pack, renamed, unpack } from '../../core/backup.ts';
import { copyOf, newFileId, type Project } from '../../core/types.ts';
import { ed, saveAs, type Job } from '../editor.ts';
import { fileName } from '../exporting.ts';
import * as store from '../storage.ts';

export const isBackup = (name: string) => name.toLowerCase().endsWith(SUFFIX);

/** Saves a project with all of its files as one file. The parts are only pointed at, so even a very large project takes no memory. */
export async function saveBackup(p: Project): Promise<void> {
  const files = new Map<string, File>(), now = Date.now(); for (const m of p.media) { const f = ed.files.get(m.id) ?? (await store.readMedia(m.id)); if (f) files.set(m.id, f); }
  const list = pack(p, id => files.has(id)), json = new Blob([JSON.stringify(list)]), parts: BlobPart[] = [...lead(INDEX, json.size, now), json, tail(json.size)];
  for (const [id, f] of files) parts.push(...lead(list.files[id], f.size, now), f, tail(f.size)); saveAs(new Blob([...parts, END], { type: 'application/octet-stream' }), fileName(p.name) + SUFFIX);
}

const size = (bytes: number) => (bytes < 1e9 ? `${Math.ceil(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);
/** Puts the project of a backup, and its files, into this browser. */
async function restore(file: File, on: (done: number) => void, signal: AbortSignal): Promise<Project> {
  const all = await entries(file.size, async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer())), part = (e: { from: number; size: number }) => file.slice(e.from, e.from + e.size), top = all.find(e => e.name.split('/').at(-1) === INDEX); if (!top) throw new Error('This file is not a Reelwire backup.');
  const { project, files } = unpack(await part(top).text()), folder = top.name.slice(0, -INDEX.length), here = await store.loadProject(project.id), swap = new Map<string, string>(), kept: string[] = []; if (here && JSON.stringify(here.project) === JSON.stringify(project)) return here.project;
  const todo: { id: string; data: Blob }[] = [];
  for (const m of project.media) { const e = all.find(x => files[m.id] !== undefined && x.name === folder + files[m.id]), own = e && (await store.readMedia(m.id)); if (!e || own?.size === e.size) continue; const id = own ? newFileId() : m.id; if (own) swap.set(m.id, id); todo.push({ id, data: part(e) }); }
  const need = todo.reduce((n, t) => n + t.data.size, 0), { quota = Infinity, usage = 0 } = (await navigator.storage?.estimate?.()) ?? {}; if (need > quota - usage) throw new Error(`This project needs ${size(need)}, and this browser has room for ${size(Math.max(0, quota - usage))}.`); let done = 0;
  try {
    for (const { id, data } of todo) { await store.storeMedia(id, data.stream().pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, to) { signal.throwIfAborted(); done += chunk.length; on(done / need); to.enqueue(chunk); } }))); kept.push(id); }
    signal.throwIfAborted(); const p = renamed(project, swap), q = here ? copyOf(p, `${p.name} (backup)`) : p; await store.saveProject(q); return q;
  } catch (e) { for (const id of kept) await store.dropMedia(id); throw e; }
}

export const opening = () => { const j = [...ed.jobs.values()].findLast(j => j.kind === 'backup'); return j && !j.seen ? j : undefined; };
/** Opens a backup. Whoever went on editing meanwhile is asked first. */
export function openBackup(file: File): Job {
  const stop = new AbortController(); let made: Project | undefined, last = 0; ed.set({ dialog: 'projects' });
  const j = ed.job('backup', `Opening ${file.name}`, async j => { j.cancel = () => stop.abort(new Error('Cancelled')); j.stays = true; made = await restore(file, d => { j.done = d; if (Date.now() - last > 100) { last = Date.now(); ed.emit(); } }, stop.signal); return `Opened ${made.name}`; });
  j.promise.then(() => { j.seen = true; if (ed.dialog === 'projects') { ed.set({ dialog: null }); void ed.open(made!); } else ed.toast(`"${made!.name}" is ready.`, false, { label: 'Open', run: () => void ed.open(made!) }); }, (e: Error) => { if (e.message === 'Cancelled') j.seen = true; else if (ed.dialog !== 'projects') { j.seen = true; ed.toast(e.message, true); } ed.emit(); });
  return j;
}
