import { said, type Said } from '../../core/script.ts';
import { footage, framed, partOf, suggest, take, type Making, type Pick } from '../../core/shorts.ts';
import { clipEnd, projectFrames, type Project } from '../../core/types.ts';
import { deviceSave, ed, saveFile, type Job } from '../editor.ts';
import { fileName } from '../exporting.ts';
import { look, seenIn } from '../faces/faces.ts';
import * as store from '../storage.ts';

const kept = (k: string, or: string) => localStorage.getItem(`reelwire.shorts.${k}`) ?? or;
/** How shorts are made, as chosen last. Without a style they have no captions. */
export const making = { style: kept('style', 'caption-pop') || null, tighten: kept('tighten', '1') === '1' };
export function choose(o: Partial<typeof making>) { Object.assign(making, o); localStorage.setItem('reelwire.shorts.style', making.style ?? ''); localStorage.setItem('reelwire.shorts.tighten', making.tighten ? '1' : '0'); for (const j of ed.jobs.values()) if (j.kind === 'short' && j.state !== 'running') j.seen = true; ed.emit(); }

let of: Said[] = [], picks: Pick[] = [];
const same = (a: Said[], b: Said[]) => a.length === b.length && a.every((w, i) => { const v = b[i]; return w.i === v.i && w.media === v.media && w.start === v.start && w.end === v.end && w.text === v.text; });
/** The best parts of the video, after the ones that were chosen by hand. They stay as they are until the words change. */
export function parts(): Pick[] {
  const now = said(ed.project); if (now !== of) { if (!same(now, of)) { picks = suggest(ed.project); sizes.clear(); } of = now; }
  const more = whose === ed.project.id ? [...mine.keys()].filter(k => !picks.some(p => p.key === k)).flatMap(k => partOf(ed.project, k) ?? []) : []; return more.length ? [...more, ...picks] : picks;
}

const sizes = new Map<string, number>();
/** How many seconds a short has. That is less than the part it comes from when its pauses are cut. */
export function seconds(p: Pick): number {
  const mine = own(p)?.project; if (mine) return projectFrames(mine) / mine.fps; if (!making.tighten) return p.to - p.from;
  const k = `${p.key}|${ed.levels.size}`; let s = sizes.get(k); if (s === undefined) { const q = cut(p, { ...making, style: null }); s = projectFrames(q) / q.fps; sizes.set(k, s); } return s;
}
const cut = (p: Pick, o: Making = making, to = p.to): Project => take(ed.project, p.from, to, { ...o, name: p.title }, ed.levels);

/** Fills the frame with whoever talks. When faces cannot be found at all, the whole picture is shown. */
async function aim(q: Project, on?: (done: number) => void, signal?: AbortSignal): Promise<Project> {
  try { await look(footage(q), q.fps, on, signal); } catch (e) { if (signal?.aborted) throw e; console.warn('Faces:', e); } return framed(q, seenIn);
}

// --- shorts that were opened before ---------------------------------------------------------------------------------
let mine = new Map<string, store.Saved>(), whose = '';
/** The short that was made of this part and kept, with everything that was changed in it since. */
export const own = (p: Pick) => (whose === ed.project.id ? mine.get(p.key) : undefined);
export async function recall() { const { id } = ed.project, list = await store.listProjects(); if (ed.project.id !== id) return; mine = new Map(list.filter(s => s.project.short?.of === id).map(s => [s.project.short!.key, s])); whose = id; ed.emit(); }

// --- what they look like ----------------------------------------------------------------------------------------------
const POSTER = { w: 216, h: 384, most: 48 }, posters = new Map<string, ImageBitmap | null>();
/** Changes whenever the beginning of a short would look different. */
function faceOf(p: Pick): string {
  const s = own(p); if (s) return `${s.id}|${s.updated}`; const { tracks, width, height, fps } = ed.project, a = Math.round(p.from * fps), b = a + 2 * fps;
  return JSON.stringify([p.key, making, width, height, tracks.map(t => (t.id === 'captions' || t.hidden ? [] : t.clips.filter(c => c.start < b && clipEnd(c) > a).map(c => ({ ...c, id: '', start: c.start - a }))))]);
}
export const poster = (p: Pick) => posters.get(faceOf(p)) ?? undefined;
let drawing = false;
/** Makes the pictures that are missing, one after the other: the first caption, and what the frame shows of the picture. */
export async function draw() {
  if (drawing) return; drawing = true;
  try {
    for (let p: Pick | undefined; ed.lib === 'shorts' && !ed.project.short && (p = parts().find(x => !posters.has(faceOf(x))));) {
      const key = faceOf(p), known = own(p)?.project; let image: ImageBitmap | null = null;
      try {
        const q = known ?? cut(p, making, Math.min(p.to, p.from + 2)); image = await ed.lend(q, async () => {
          const all = known ? q : await aim(q), first = all.tracks.find(t => t.id === 'captions')?.clips[0], frame = Math.min(projectFrames(all) - 1, first ? Math.round(first.start + first.duration * 0.8) : Math.round(all.fps * 0.8)), k = Math.min(POSTER.w / all.width, POSTER.h / all.height);
          return (await ed.work.call('thumbs', [{ project: all, frame }], Math.round(all.width * k), Math.round(all.height * k)))[0];
        });
      } catch (e) { console.warn('Poster:', e); }
      posters.set(key, image); if (posters.size > POSTER.most) { const [k, old] = posters.entries().next().value!; old?.close(); posters.delete(k); } ed.emit();
    }
  } finally { drawing = false; }
}

// --- making them ------------------------------------------------------------------------------------------------------
/** What is being made of this part now, or what was made last the way shorts are made now. */
export const at = (p: Pick): Job | undefined => [...ed.jobs.values()].findLast(j => j.kind === 'short' && j.about === p.key && !j.seen);
export const running = () => [...ed.jobs.values()].filter(j => j.kind === 'short' && j.about && j.state === 'running');
const missing = (q: Project) => q.media.find(m => m.kind !== 'font' && ed.missing.has(m.id));

/** A short as a project of its own. `then` gets it when it is ready. */
function work(p: Pick, label: string, then: (q: Project, j: Job, signal: AbortSignal) => Promise<string>, inTurn = false, o: Making = making): Job {
  const known = own(p)?.project, from = ed.project, raw = known ?? cut(p, o), stop = new AbortController(), { signal } = stop;
  const go = async (j: Job) => {
    signal.throwIfAborted(); j.note = undefined; if (known) return then(known, j, signal); j.doing = 'Looking for faces'; ed.emit();
    const q = await aim(raw, d => { j.done = d; ed.emit(); }, signal); signal.throwIfAborted(); return then({ ...q, short: { of: from.id, key: p.key } }, j, signal);
  };
  return ed.job('short', label, j => {
    j.about = p.key; j.stays = true; j.cancel = () => stop.abort(new Error('Cancelled')); const lost = missing(raw); if (lost) return Promise.reject(new Error(`"${lost.name}" is missing. Import it again first.`));
    if (inTurn && running().length) j.note = 'Waiting'; const run = ed.lend(raw, () => (inTurn ? turn.then(() => go(j)) : go(j))); if (inTurn) turn = run.catch(() => {});
    return Promise.race([run, new Promise<never>((_, no) => signal.addEventListener('abort', () => no(signal.reason as Error)))]);
  });
}
/** Videos are saved one after the other, so that the computer stays usable. */
let turn: Promise<unknown> = Promise.resolve();

/** Saves a short as a video file, the way it was left when it was opened before. */
export const save = (p: Pick): Job => work(p, `Saving "${p.title}"`, async (q, j, signal) => {
  const name = `${fileName(q.name)}.mp4`; j.doing = 'Saving'; j.done = 0; ed.emit(); signal.addEventListener('abort', () => void ed.work.call('cancel', j.id));
  const result = await ed.work.call('export', j.id, { format: 'mp4', quality: 'good' }, q), f = await store.readExport(result.file); signal.throwIfAborted(); await saveFile(f, name); signal.throwIfAborted(); j.made = { name, url: URL.createObjectURL(f), result }; return deviceSave() ? 'Saved to your device' : `Saved ${name}`;
}, true);

/** Makes shorts and keeps them as projects, without opening one. Those that were made before stay as they were left. */
export async function keep(list: Pick[], o: Making, tell: (made: { project: Project; before: boolean }[], failed: string[]) => string): Promise<Job> {
  await recall(); const named = new Map(list.map(p => [p.key, p])), before = new Set([...named.keys()].filter(k => mine.has(k))), out = new Map([...before].map(k => [k, mine.get(k)!.project])), failed: string[] = [];
  const jobs = [...named.values()].filter(p => !before.has(p.key)).map(p => { const j = work(p, `Making "${p.title}"`, async q => { await store.saveProject(q); out.set(p.key, q); return 'Made'; }, true, o); return { j, ends: j.promise.catch((e: Error) => { failed.push(`"${p.title}": ${e.message}`); }) }; });
  return ed.job('short', jobs.length === 1 ? 'Making a short' : `Making ${jobs.length} shorts`, async all => {
    let done = 0; all.stays = true; all.cancel = () => jobs.forEach(({ j }) => j.cancel?.()); await Promise.all(jobs.map(({ ends }) => ends.then(() => { all.note = `${++done} of ${jobs.length} made`; ed.emit(); }))); await recall();
    if (!out.size) throw new Error(failed.join('\n')); const n = jobs.length - failed.length; if (n) ed.toast(n === 1 ? 'A short was made.' : `${n} shorts were made.`, false, ed.project.short ? undefined : { label: 'Show', run: () => ed.set({ lib: 'shorts' }) });
    return tell([...named.keys()].flatMap(k => (out.has(k) ? [{ project: out.get(k)!, before: before.has(k) }] : [])), failed);
  });
}

const failed = (e: Error) => { if (e.message !== 'Cancelled') ed.toast(e.message, true); };
/** Opens a short to change it. It is made first when it does not exist yet. */
export function edit(p: Pick): void {
  const known = own(p)?.project; if (known) return void ed.open(known);
  const here = ed.history; let made: Project | undefined;
  work(p, `Making "${p.title}"`, async q => { await store.saveProject(q); made = q; return 'Made'; }).promise.then(() => { if (ed.history === here) void ed.open(made!); else ed.toast(`"${made!.name}" is ready.`, false, { label: 'Open', run: () => void ed.open(made!) }); }, failed);
}
/** Saves these one after the other, and says once how it went. */
export async function saveAll(list: Pick[]) {
  const jobs = list.map(save), ends = await Promise.allSettled(jobs.map(j => j.promise)), done = jobs.filter(j => j.made), bad = ends.flatMap(e => (e.status === 'rejected' && !['Cancelled', 'Save cancelled'].includes((e.reason as Error).message) ? [e.reason as Error] : []));
  if (bad.length) ed.toast(bad[0].message, true); if (!done.length) return; const [one] = done;
  const count = `${done.length}${done.length < list.length ? ` of ${list.length}` : ''}`;
  const message = list.length === 1
    ? deviceSave() ? 'Saved to your device' : `${one.made!.name} is in your downloads.`
    : deviceSave() ? `Saved ${count} shorts.` : `${count} shorts are in your downloads.`;
  ed.toast(message, false, list.length === 1 ? { label: 'Watch', run: () => ed.watch(one.made!) } : undefined);
}
/** From a short back to the video it was made of. */
export async function back() { const s = ed.project.short && (await store.loadProject(ed.project.short.of)); if (!s) return ed.toast('The video this was made from has been deleted.', true); if (await ed.open(s.project)) ed.set({ lib: 'shorts' }); }
