import { bring } from '../actions.ts';
import { ed } from '../editor.ts';

/** `ready` once this browser has everything that the editor needs to open without a connection. `install` while the browser offers to add it as an app. */
export const offline: { ready: boolean; install: (() => void) | null } = { ready: false, install: null };
const TRIED = 'reelwire.isolated';

/** Starts the helper, see sw.js. The headers it adds apply from the next load, so reload once, before anything has been done here. */
export async function start() {
  if ('saveStudioFile' in window) { offline.ready = true; return; }
  const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined; if (!import.meta.env.PROD || !sw) return;
  let soon: ReturnType<typeof setTimeout> | undefined; const thrifty = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
  // What is on the screen comes first. The rest of the files can wait a moment.
  const keep = () => { clearTimeout(soon); soon = setTimeout(() => sw.controller?.postMessage({ keep: import.meta.url }), 4000); };
  sw.addEventListener('message', e => { if (e.data?.kept) { offline.ready = true; ed.emit(); } });
  try {
    const there = new Promise<boolean>(ok => { if (sw.controller) ok(true); sw.addEventListener('controllerchange', () => ok(true), { once: true }); setTimeout(() => ok(!!sw.controller), 3000); });
    await sw.register(`${import.meta.env.BASE_URL}sw.js`); const ok = await there;
    if (!crossOriginIsolated && !sessionStorage.getItem(TRIED)) { sessionStorage.setItem(TRIED, '1'); if (ok && !ed.length && !ed.importing && !ed.dialog) return location.reload(); }
    if (!thrifty) { keep(); sw.addEventListener('controllerchange', keep); }
  } catch { /* everything still works with a connection, captions with one thread */ }
}

/** Files that were opened with the installed app from the computer's own file list. */
export function opened() {
  (window as { launchQueue?: { setConsumer(f: (p: { files: FileSystemFileHandle[] }) => void): void } }).launchQueue?.setConsumer(async p => { if (p.files.length) bring(await Promise.all(p.files.map(f => f.getFile()))); });
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); offline.install = () => { offline.install = null; ed.emit(); void (e as Event & { prompt(): Promise<unknown> }).prompt(); }; ed.emit(); });
