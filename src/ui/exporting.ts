import type { ExportOptions } from '../engine/export.ts';
import { deviceSave, ed, saveAs, type Job } from './editor.ts';

/** The newest export, unless its end has been seen already. */
export const lastExport = () => { const j = [...ed.jobs.values()].findLast(j => j.kind === 'export'); return j && !j.seen ? j : undefined; };

/** Exports in the background. The dialog may be closed; whoever asked hears how it ended either way. */
export function startExport(o: ExportOptions, name: string): Job {
  const j = ed.export(o, async (f, result) => { const native = deviceSave(); if (native) await native(f, name); else saveAs(f, name); const x = ed.jobs.get(j.id); if (x) x.made = { name, url: URL.createObjectURL(f), result }; return `Saved ${name}`; });
  j.promise.then(() => { if (ed.dialog !== 'export') ed.toast(deviceSave() ? `Saved ${name}` : `${name} is in your downloads.`, false, { label: 'Watch', run: () => ed.set({ dialog: 'export' }) }); }, (e: Error) => { if (/cancelled/i.test(e.message)) j.seen = true; else if (ed.dialog !== 'export') ed.toast(`The export did not finish. ${e.message}`, true); ed.emit(); });
  return j;
}
/** A project's name as the name of a file. */
export const fileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '') || 'video';
/** Work that a closed tab would throw away. */
export const busy = () => [...ed.jobs.values()].some(j => j.state === 'running');
