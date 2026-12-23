import type { Project } from '../core/types.ts';

/** Projects live in IndexedDB, media files in the browser's private file system. Nothing leaves the computer. */
export interface Saved { id: string; name: string; updated: number; project: Project }

let db: Promise<IDBDatabase> | null = null;
const open = () => (db ??= new Promise((ok, no) => { const r = indexedDB.open('reelwire', 1); r.onupgradeneeded = () => r.result.createObjectStore('projects', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }));
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> { const d = await open(); return new Promise((ok, no) => { const r = fn(d.transaction('projects', mode).objectStore('projects')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
export const saveProject = (project: Project) => tx('readwrite', s => s.put({ id: project.id, name: project.name, updated: Date.now(), project } satisfies Saved));
export const loadProject = (id: string) => tx<Saved | undefined>('readonly', s => s.get(id));
export const listProjects = async () => (await tx<Saved[]>('readonly', s => s.getAll())).sort((a, b) => b.updated - a.updated);
export const removeProject = (id: string) => tx('readwrite', s => s.delete(id));

const folder = async (name: string) => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
export async function storeMedia(id: string, data: ReadableStream<Uint8Array> | Blob): Promise<File> {
  const h = await (await folder('media')).getFileHandle(id, { create: true }), w = await h.createWritable();
  try { await (data instanceof Blob ? data.stream() : data).pipeTo(w as WritableStream<Uint8Array>); } catch (e) { await (await folder('media')).removeEntry(id).catch(() => {}); throw e; }
  return h.getFile();
}
export async function readMedia(id: string): Promise<File | null> { try { return await (await (await folder('media')).getFileHandle(id)).getFile(); } catch { return null; } }
export async function dropMedia(id: string) { try { await (await folder('media')).removeEntry(id); } catch { /* already gone */ } }
export async function readExport(name: string): Promise<File> { return (await (await folder('exports')).getFileHandle(name)).getFile(); }
/** Names in a folder that nobody has written to for an hour. Newer ones may belong to another tab that is still working. */
async function* idle(d: FileSystemDirectoryHandle): AsyncGenerator<string> { for await (const [k, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) if (Date.now() - (await h.getFile().catch(() => null))?.lastModified! > 3600000) yield k; }
export async function clearExports() { try { const d = await folder('exports'); for await (const k of idle(d)) await d.removeEntry(k).catch(() => {}); } catch { /* nothing there */ } }
/** Removes media that no saved project uses any more. */
export async function sweepMedia(alsoKeep: string[]) {
  try { const used = new Set(alsoKeep); for (const s of await listProjects()) for (const m of s.project.media) used.add(m.id); const d = await folder('media'); for await (const k of idle(d)) if (!used.has(k)) await d.removeEntry(k).catch(() => {}); } catch { /* try again next time */ }
}
