import anton from '@fontsource/anton/files/anton-latin-400-normal.woff2?url';
import bebas from '@fontsource/bebas-neue/files/bebas-neue-latin-400-normal.woff2?url';
import caveat from '@fontsource/caveat/files/caveat-latin-700-normal.woff2?url';
import playfair from '@fontsource/playfair-display/files/playfair-display-latin-700-normal.woff2?url';
import playfairItalic from '@fontsource/playfair-display/files/playfair-display-latin-700-italic.woff2?url';
import mono from '@fontsource/space-mono/files/space-mono-latin-700-normal.woff2?url';
import instrument from '@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2?url';
import inter from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import { useSyncExternalStore } from 'react';
import { parseSrt } from '../core/captions.ts';
import { History } from '../core/history.ts';
import { applyOps, type Op } from '../core/ops.ts';
import { clipEnd, emptyProject, findClip, newId, projectFrames, type Clip, type Media, type Project } from '../core/types.ts';
import { Engine } from '../engine/client.ts';
import type { Box } from '../engine/compositor.ts';
import type { ExportOptions, ExportResult } from '../engine/export.ts';
import * as store from './storage.ts';

export const FONT_FILES = [
  { family: 'Inter', url: inter, weight: '100 900' }, { family: 'Instrument Sans', url: instrument, weight: '400 700' }, { family: 'Anton', url: anton }, { family: 'Bebas Neue', url: bebas }, { family: 'Caveat', url: caveat, weight: '700' },
  { family: 'Playfair Display', url: playfair, weight: '700' }, { family: 'Playfair Display', url: playfairItalic, weight: '700', style: 'italic' }, { family: 'Space Mono', url: mono, weight: '700' },
];
const abs = FONT_FILES.map(f => ({ ...f, url: new URL(f.url, location.href).href }));

export interface Toast { id: number; text: string; bad?: boolean; action?: { label: string; run: () => void } }
export interface Job { id: number; kind: 'export' | 'transcribe'; label: string; done: number; note?: string; state: 'running' | 'done' | 'failed'; promise: Promise<string>; result?: string; cancel?: () => void }
export type SideTab = 'adjust' | 'agent' | 'review' | 'history';
export type LibTab = 'media' | 'text' | 'transitions' | 'effects' | 'captions';
export type Dialog = 'export' | 'connect' | 'keys' | null;

/** All editor state outside React. Components read slices of it with useEd. */
export class Editor {
  history = new History(emptyProject());
  selection: string[] = [];
  frame = 0;
  playing = false;
  files = new Map<string, File>();
  missing = new Set<string>();
  strips = new Map<string, ImageBitmap[]>();
  levels = new Map<string, Float32Array>();
  toasts: Toast[] = [];
  jobs = new Map<number, Job>();
  side: SideTab = 'agent';
  lib: LibTab = 'media';
  dialog: Dialog = null;
  boxes: Box[] = [];
  /** The main track closes its gaps by itself. */
  magnet = localStorage.getItem('reelwire.magnet') !== '0';
  snap = localStorage.getItem('reelwire.snap') !== '0';
  loading = true;
  importing = 0;
  /** Clips an agent touched and when, so the timeline can light them up. */
  touched = new Map<string, number>();

  readonly view = new Engine();
  private back: Engine | null = null;
  private subs = new Set<() => void>();
  private ticks = new Set<(f: number) => void>();
  private boxed = new Set<() => void>();
  private pending: { ops: Op[]; label: string; project: Project } | null = null;
  private drawing = 0;
  private n = 0;
  private saving: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.view.onevent = e => {
      if (e.ev === 'frame') { if (e.boxes) { this.boxes = e.boxes; for (const f of this.boxed) f(); } if (this.playing) this.setFrame(e.frame); }
      else if (e.ev === 'ended') { this.halt(); this.setFrame(Math.max(0, this.length - 1)); this.emit(); }
      else if (e.ev === 'error') this.toast(e.message, true);
      else if (e.ev === 'lost') this.toast('The graphics driver restarted. Reload the page to get the preview back; your work is saved.', true);
    };
    void this.view.call('fonts', abs);
  }
  get project(): Project { return this.pending?.project ?? this.history.project; }
  get length() { return projectFrames(this.project); }
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  onFrame(f: (n: number) => void) { this.ticks.add(f); f(this.frame); return () => { this.ticks.delete(f); }; }
  onBoxes(f: () => void) { this.boxed.add(f); return () => { this.boxed.delete(f); }; }
  set(patch: Partial<Pick<Editor, 'side' | 'lib' | 'dialog' | 'magnet' | 'snap'>>) { Object.assign(this, patch); if (patch.magnet !== undefined) localStorage.setItem('reelwire.magnet', patch.magnet ? '1' : '0'); if (patch.snap !== undefined) localStorage.setItem('reelwire.snap', patch.snap ? '1' : '0'); this.emit(); }
  emit() { for (const f of this.subs) f(); }
  private setFrame(f: number) { this.frame = f; for (const t of this.ticks) t(f); }

  /** The second engine does exports, contact sheets and analysis, so the preview never waits for them. */
  get work(): Engine {
    if (!this.back) {
      this.back = new Engine();
      this.back.onevent = e => { if (e.ev === 'progress') { const j = this.jobs.get(e.job); if (j) { j.done = e.done; this.emit(); } } else if (e.ev === 'error') this.toast(e.message, true); };
      void this.back.call('fonts', abs); for (const [id, f] of this.files) void this.back.call('file', id, f); void this.back.call('project', this.project);
    }
    return this.back;
  }

  // --- changes ----------------------------------------------------------------------------------------------------
  /** Runs operations and returns the ids they created. Throws with a readable message when they are refused. */
  run(ops: Op[], label: string, by = 'you', merge?: string): string[][] {
    if (this.pending) this.commit(); const before = this.project, created = this.history.run(ops, label, by, merge);
    if (by !== 'you') { const old = new Map(before.tracks.flatMap(t => t.clips.map(c => [c.id, c]))), now = Date.now(); for (const t of this.project.tracks) for (const c of t.clips) if (old.get(c.id) !== c) this.touched.set(c.id, now); }
    this.changed(); return created;
  }
  /** Shows what operations would do while a drag or slider is still moving. Nothing is recorded until commit. */
  draft(ops: Op[], label: string, show?: number) {
    // Starting something else, such as dragging a title that is still being typed, keeps what was already there.
    if (this.pending && this.pending.label !== label) this.commit();
    try { this.pending = { ops, label, project: applyOps(this.history.project, ops).project }; } catch { return; }
    if (!this.drawing) this.drawing = requestAnimationFrame(() => { this.drawing = 0; void this.view.call('project', this.project, this.playing ? undefined : show ?? this.frame); });
    // At once, not on the next picture: a text box that lags behind its own value loses letters.
    this.emit();
  }
  commit() { const d = this.pending; if (!d) return; this.pending = null; if (!this.do(d.ops, d.label)) this.changed(); }
  discard() { if (!this.pending) return; this.pending = null; this.changed(); }
  /** For buttons: shows refusals as a message instead of throwing. */
  do(ops: Op[], label: string, merge?: string): string[][] | null { try { return this.run(ops, label, 'you', merge); } catch (e) { this.toast((e as Error).message, true); return null; } }
  undo() { this.commit(); const e = this.history.undo(); if (e) this.changed(); return e; }
  redo() { this.commit(); const e = this.history.redo(); if (e) this.changed(); return e; }
  private changed() {
    const p = this.project; this.selection = this.selection.filter(id => findClip(p, id));
    if (this.frame > Math.max(0, this.length - 1)) this.setFrame(Math.max(0, this.length - 1));
    void this.view.call('project', p, this.playing ? undefined : this.frame); if (this.back) void this.back.call('project', p);
    if (this.playing) this.replay();
    clearTimeout(this.saving); this.saving = setTimeout(() => void this.save(), 400); this.emit();
  }
  async save() { clearTimeout(this.saving); if (!this.project.media.length && !this.length && !this.history.past.length) return; try { await store.saveProject(this.project); for (const s of [localStorage, sessionStorage]) s.setItem('reelwire.current', this.project.id); } catch (e) { this.toast(`Could not save: ${(e as Error).message}`, true); } }
  select(ids: string[], tab = false) { if (ids.join() !== this.selection.join()) this.commit(); this.selection = ids; if (ids.length && tab) this.side = 'adjust'; this.emit(); }
  toast(text: string, bad = false, action?: Toast['action']) { if (this.toasts.some(t => t.text === text)) return; const t = { id: ++this.n, text, bad, action }; this.toasts = [...this.toasts.slice(-3), t]; this.emit(); setTimeout(() => this.dismiss(t.id), bad || action ? 9000 : 5000); }
  dismiss(id: number) { this.toasts = this.toasts.filter(t => t.id !== id); this.emit(); }

  // --- projects ---------------------------------------------------------------------------------------------------
  async start() {
    // One tab per project store. A second tab starts something new, so two tabs never overwrite each other.
    const mine = await new Promise<boolean>(ok => { if (!navigator.locks) return ok(true); void navigator.locks.request('reelwire', { ifAvailable: true }, l => { ok(!!l); return l ? new Promise(() => {}) : undefined; }); });
    // Holding any lock also stops the browser from freezing this tab while an agent works in it.
    if (!mine) { void navigator.locks.request(`reelwire-${Math.random()}`, () => new Promise(() => {})); this.toast('Reelwire is already open in another tab, so this one starts a new project.'); }
    try { const id = mine && (sessionStorage.getItem('reelwire.current') ?? localStorage.getItem('reelwire.current')), s = id ? await store.loadProject(id) : undefined; if (s) await this.load(s.project); else void this.view.call('project', this.project, 0); } catch { void this.view.call('project', this.project, 0); }
    this.loading = false; this.emit(); if (mine) void store.clearExports(); void navigator.storage?.persist?.().catch(() => {});
  }
  async load(p: Project) {
    this.halt(); for (const id of this.files.keys()) this.forget(id);
    this.history = new History(p); this.selection = []; this.missing = new Set(); this.touched.clear(); this.setFrame(0);
    await Promise.all(p.media.map(async m => { const f = await store.readMedia(m.id); if (f) this.give(m, f); else this.missing.add(m.id); }));
    if (this.missing.size) this.toast(`${this.missing.size} file${this.missing.size > 1 ? 's are' : ' is'} missing from browser storage. Import ${this.missing.size > 1 ? 'them' : 'it'} again to reconnect.`, true);
    void this.view.call('project', p, 0); if (this.back) void this.back.call('project', p); for (const s of [localStorage, sessionStorage]) s.setItem('reelwire.current', p.id); this.emit();
  }
  async create() { await this.save(); await this.load(emptyProject()); void store.sweepMedia([]); }
  private forget(id: string) { this.files.delete(id); this.strips.get(id)?.forEach(b => b.close()); this.strips.delete(id); this.levels.delete(id); void this.view.call('file', id, null); if (this.back) void this.back.call('file', id, null); }

  // --- media ------------------------------------------------------------------------------------------------------
  private give(m: Media, f: File) {
    this.files.set(m.id, f); this.missing.delete(m.id); void this.view.call('file', m.id, f); if (this.back) void this.back.call('file', m.id, f);
    if (m.kind === 'video') {
      // Key frames first, so pictures appear at once; the exact ones take their place when they are ready.
      const n = Math.max(3, Math.min(60, Math.ceil(m.duration / 2))), show = (s: ImageBitmap[]) => { if (!this.files.has(m.id)) return s.forEach(b => b.close()); const old = this.strips.get(m.id); this.strips.set(m.id, s); this.emit(); if (old) setTimeout(() => old.forEach(b => b.close()), 1000); };
      void this.work.call('strip', m.id, n, 54, true).then(show).then(() => this.work.call('strip', m.id, n, 54)).then(show).catch(() => {});
    }
    if (m.kind === 'image') void createImageBitmap(f, { resizeHeight: 54 }).then(b => { this.strips.set(m.id, [b]); this.emit(); }).catch(() => {});
    if (m.kind === 'audio' || m.hasAudio) void this.work.call('levels', m.id).then(l => { this.levels.set(m.id, l); this.emit(); }).catch(() => {});
  }
  /** Adds files to the library, and to the timeline when `place` is set or the timeline is still empty. */
  async addFiles(files: { name: string; file: File; storedId?: string }[], o: { place?: boolean; at?: number; track?: string; by?: string } = {}): Promise<Media[]> {
    this.importing++; this.emit(); const added: Media[] = [], bad: string[] = [], empty = !this.length;
    try {
      for (const { name, file, storedId } of files) {
        if (/\.(srt|vtt)$/i.test(name)) { const srt = await file.text(), made = this.do([{ op: 'addCaptions', srt }], `Import ${name}`), late = made ? parseSrt(srt).length - made[0].length : 0; if (late > 0) this.toast(`${late} ${late === 1 ? 'caption was' : 'captions were'} after the end of the video, so ${late === 1 ? 'it was' : 'they were'} left out.`); continue; }
        try {
          const info = await this.view.call('probe', file, name), lost = this.project.media.find(m => this.missing.has(m.id) && m.name === name && Math.abs(m.duration - info.duration) < 0.2);
          const m: Media = lost ?? { ...info, id: storedId ?? newId('m'), stored: '' }; if (!lost) m.stored = m.id;
          this.give(m, file); added.push(m);
          if (!storedId || lost) void store.storeMedia(m.id, file).catch(() => this.toast(`There is not enough browser storage to keep "${name}". It works now, but you will need to import it again after a reload.`, true));
          if (lost) { void this.view.call('project', this.project, this.frame); this.emit(); continue; }
          const ops: Op[] = [{ op: 'addMedia', media: m }], place = o.place ?? empty;
          if (place) {
            if (m.kind !== 'audio' && !this.project.tracks.some(t => t.kind === 'visual' && t.clips.some(c => c.mediaId)) && m.width && m.height && !this.length) { const k = Math.min(1, 1920 / Math.max(m.width, m.height)); ops.push({ op: 'setProject', width: m.width * k, height: m.height * k, ...(m.fps && m.fps >= 23 && m.fps <= 60 ? { fps: m.fps } : {}), ...(this.project.name === 'Untitled video' ? { name: name.replace(/\.[^.]+$/, '') } : {}) }); }
            ops.push({ op: 'addClip', media: m.id, ...(o.at !== undefined ? { at: o.at, track: o.track, insert: !!o.track } : {}) }); if (o.at !== undefined && m.duration) o.at += m.duration;
          }
          this.run(ops, `Import ${name}`, o.by);
        } catch (e) { bad.push((e as Error).message); }
      }
    } finally { this.importing--; this.emit(); }
    if (empty && this.length && !o.by && !localStorage.getItem('reelwire.hint')) { localStorage.setItem('reelwire.hint', '1'); this.toast('Drag the ends of a clip to trim it. Split cuts it in two at the orange line.', false, { label: 'Got it', run: () => {} }); }
    if (bad.length) { if (o.by) throw new Error(bad.join(' ')); this.toast(bad.join(' '), true); }
    return added;
  }
  duplicate(ids: string[]) {
    const ops: Op[] = []; for (const id of ids) { const f = findClip(this.project, id); if (!f) continue; const { clip: c, track } = f, fps = this.project.fps, nid = newId('c');
      ops.push({ op: 'addClip', id: nid, type: c.type, media: c.mediaId, track: track.id, at: clipEnd(c) / fps, duration: c.duration / fps, in: c.in, insert: true, speed: c.speed, volume: c.volume, fadeIn: c.fadeIn, fadeOut: c.fadeOut, x: c.x, y: c.y, scale: c.scale, rotation: c.rotation, opacity: c.opacity, fit: c.fit, blend: c.blend, text: c.text, generator: c.generator, animIn: c.animIn, animOut: c.animOut });
      for (const e of c.effects) ops.push({ op: 'addEffect', clips: [nid], type: e.type, params: e.params }); for (const [prop, keys] of Object.entries(c.keyframes)) if (!prop.includes('.')) ops.push({ op: 'setKeyframes', clip: nid, prop, keys }); }
    if (ops.length) this.do(ops, 'Duplicate');
  }

  // --- actions shared by buttons and keys ---------------------------------------------------------------------------
  get mainId() { return this.project.tracks.find(t => t.kind === 'visual')?.id; }
  isMain(id: string) { return findClip(this.project, id)?.track.id === this.mainId; }
  time(f = this.frame) { return f / this.project.fps; }
  /** The clip a click in the library acts on: the selection, or what is under the playhead. */
  target(): Clip | null {
    const s = this.selection.map(id => findClip(this.project, id)).find(f => f?.track.kind === 'visual'); if (s) return s.clip;
    const under = (t: Project['tracks'][number]) => t.clips.find(c => c.start <= this.frame && clipEnd(c) > this.frame); const v = this.project.tracks.filter(t => t.kind === 'visual'); return (v[0] && under(v[0])) ?? v.map(under).find(Boolean) ?? null;
  }
  split() {
    const at = this.time(), on = this.selection.filter(id => { const c = findClip(this.project, id)?.clip; return c && c.start < this.frame && clipEnd(c) > this.frame; });
    const main = this.project.tracks.find(t => t.id === this.mainId)?.clips.find(c => c.start < this.frame && clipEnd(c) > this.frame);
    if (!on.length && !main && !this.project.tracks.some(t => t.clips.some(c => c.start < this.frame && clipEnd(c) > this.frame))) return this.toast('Move the orange line over a clip to split it.');
    const made = this.do([{ op: 'split', at, clips: on.length ? on : main ? [main.id] : undefined }], 'Split'); if (made?.[0]?.[0]) this.select([made[0][0]]);
  }
  remove(gap = false) {
    if (!this.selection.length) return; const ids = [...this.selection], ops: Op[] = [], main = ids.filter(id => this.isMain(id) && this.magnet && !gap), rest = ids.filter(id => !main.includes(id));
    if (main.length) ops.push({ op: 'deleteClips', clips: main, ripple: true }); if (rest.length) ops.push({ op: 'deleteClips', clips: rest }); this.do(ops, ids.length > 1 ? `Delete ${ids.length} clips` : 'Delete clip');
  }
  /** Sets animatable values; when a value already has keyframes, a keyframe is placed at the playhead instead. */
  propOps(c: Clip, v: Partial<Record<'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volume', number>>): Op[] {
    const set: Record<string, number> = {}, ops: Op[] = [], t = Math.max(0, Math.round((this.time() - c.start / this.project.fps) * 1000) / 1000);
    for (const [k, n] of Object.entries(v)) { const keys = c.keyframes[k]; if (keys?.length) ops.push({ op: 'setKeyframes', clip: c.id, prop: k, keys: [...keys.filter(q => Math.abs(q.t - t) > 0.5 / this.project.fps), { t, v: n!, ease: 'inOut' }] }); else set[k] = n!; }
    if (Object.keys(set).length) ops.push({ op: 'updateClips', clips: [c.id], set }); return ops;
  }

  // --- playback ---------------------------------------------------------------------------------------------------
  private ctx: AudioContext | null = null;
  private turn = 0;
  private sounding: AudioBufferSourceNode[] = [];
  seek(f: number) { f = Math.max(0, Math.min(Math.round(f), Math.max(0, this.length - 1))); const was = this.playing; if (was) this.halt(); this.setFrame(f); void this.view.call('seek', f); if (was) void this.play(); }
  toggle() { if (this.playing) this.pause(); else void this.play(); }
  pause() { this.halt(); void this.view.call('seek', this.frame); this.emit(); }
  private halt() { this.turn++; this.playing = false; for (const s of this.sounding) { try { s.stop(); } catch { /* not started */ } } this.sounding = []; void this.view.call('stop'); }
  private again: ReturnType<typeof setTimeout> | undefined;
  private replay() { clearTimeout(this.again); this.again = setTimeout(() => { if (this.playing) { this.halt(); void this.play(); } }, 60); }
  async play() {
    if (!this.length) return; if (this.frame >= this.length - 1) this.setFrame(0);
    const turn = ++this.turn, fps = this.project.fps, from = this.frame, ctx = (this.ctx ??= new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })); this.playing = true; this.emit();
    // Without a click on the page the browser keeps sound locked; play the picture anyway.
    await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 250))]);
    let at = Math.round((from / fps) * 48000), when = 0; const end = Math.round((this.length / fps) * 48000);
    const put = ([l, r]: Float32Array<ArrayBuffer>[]) => { const b = ctx.createBuffer(2, l.length, 48000); b.copyToChannel(l, 0); b.copyToChannel(r, 1); const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(when); this.sounding.push(s); s.onended = () => { this.sounding = this.sounding.filter(x => x !== s); }; when += l.length / 48000; at += l.length; };
    const first = await this.view.call('mix', at, 12000); if (turn !== this.turn) return;
    const lead = 0.05; when = ctx.currentTime + lead; const wall = performance.timeOrigin + performance.now() + (lead + (ctx.outputLatency || 0)) * 1000;
    put(first); void this.view.call('go', wall, from);
    while (turn === this.turn && at < end) { if (when - ctx.currentTime < 1 || ctx.state !== 'running') { if (ctx.state !== 'running') { await new Promise(r => setTimeout(r, 200)); continue; } const c = await this.view.call('mix', at, Math.min(24000, end - at)); if (turn !== this.turn) return; if (when < ctx.currentTime) when = ctx.currentTime + 0.01; put(c); } else await new Promise(r => setTimeout(r, 120)); }
  }

  // --- jobs -------------------------------------------------------------------------------------------------------
  job(kind: Job['kind'], label: string, work: (j: Job) => Promise<string>): Job {
    const j: Job = { id: ++this.n, kind, label, done: 0, state: 'running', promise: Promise.resolve('') }; this.jobs.set(j.id, j);
    j.promise = work(j).then(r => { j.state = 'done'; j.done = 1; j.result = r; return r; }, e => { j.state = 'failed'; j.result = (e as Error).message; throw e; }).finally(() => { this.emit(); setTimeout(() => { if (j.state !== 'running') { this.jobs.delete(j.id); this.emit(); } }, 600000); });
    j.promise.catch(() => {}); this.emit(); return j;
  }
  export(o: ExportOptions, deliver: (f: File, r: ExportResult) => Promise<string>): Job {
    return this.job('export', `Exporting ${o.format.toUpperCase()}`, async j => {
      j.cancel = () => void this.work.call('cancel', j.id);
      const r = await this.work.call('export', j.id, o); j.note = 'Saving'; this.emit(); return deliver(await store.readExport(r.file), r);
    });
  }
}

export const ed = new Editor();
if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) (window as unknown as { ed: Editor }).ed = ed;
let version = 0; ed.subscribe(() => { version++; });
/** Re-renders whenever the editor changes. Playback position is not part of this; use ed.onFrame for that. */
export function useEd(): Editor { useSyncExternalStore(ed.subscribe, () => version); return ed; }
export const clipOf = (id: string | undefined): Clip | null => (id ? findClip(ed.project, id)?.clip ?? null : null);
export const timecode = (f: number, fps: number) => { const s = f / fps, p = (n: number) => String(Math.floor(n)).padStart(2, '0'); return `${p(s / 60)}:${p(s % 60)}.${p((s % 1) * 100 + 1e-6)}`; };
export function saveAs(f: Blob, name: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
