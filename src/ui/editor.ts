import { useSyncExternalStore } from 'react';
import { History } from '../core/history.ts';
import { applyOps, type Op, type OpError } from '../core/ops.ts';
import { withoutOwn } from '../core/registry.ts';
import { speech } from '../core/sound.ts';
import { clipEnd, emptyProject, findClip, projectFrames, type Clip, type Media, type Project } from '../core/types.ts';
import { Engine } from '../engine/client.ts';
import type { Box } from '../engine/compositor.ts';
import type { ExportOptions, ExportResult } from '../engine/export.ts';
import { openFont } from '../engine/fonts.ts';
import { FONT_FILES } from './fonts.ts';
import { addFiles, type Incoming, type Placing } from './importing.ts';
import * as store from './storage.ts';

const ducks = (p: Project) => p.tracks.some(t => t.clips.some(c => c.duck)), cleans = (p: Project) => p.tracks.some(t => t.clips.some(c => c.clean));
const abs = FONT_FILES.map(f => ({ ...f, url: new URL(f.url, location.href).href }));

export interface Toast { id: number; text: string; bad?: boolean; action?: { label: string; run: () => void } }
/** Asked in a dialog; `answer` gets what the person chose. */
export interface Question { title: string; text?: string; action: string; /** What saying no is called. */ no?: string; bad?: boolean; answer: (yes: boolean) => void }
/** A finished export, ready to be watched or saved again. */
export interface Made { name: string; url: string; result: ExportResult }
export interface Job { id: number; kind: 'export' | 'transcribe' | 'faces' | 'short' | 'backup'; label: string; done: number; /** What is going on now, when it has several steps. */ doing?: string; note?: string; /** What it works on, for whoever shows it. */ about?: string; /** It goes on when another project is opened. */ stays?: boolean; state: 'running' | 'done' | 'failed'; promise: Promise<string>; result?: string; made?: Made; /** The person has been told how it ended. */ seen?: boolean; startedAt: number; cancel?: () => void }
export type SideTab = 'adjust' | 'agent' | 'review' | 'history';
export type LibTab = 'media' | 'script' | 'shorts' | 'text' | 'transitions' | 'effects' | 'captions';
export type Dialog = 'projects' | 'export' | 'record' | 'connect' | 'help' | 'keys' | 'watch' | null;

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
  side: SideTab = deviceSave() ? 'adjust' : 'agent';
  lib: LibTab = 'media';
  /** Small screens have room for the timeline or one panel. This is the panel, if there is one; larger screens show everything. */
  panel: 'lib' | 'side' | null = null;
  dialog: Dialog = null;
  /** What takes background noise away. It is downloaded the first time somebody wants it. */
  remover: { state: 'none' | 'loading' | 'ready' | 'failed'; done: number; why?: string } = { state: 'none', done: 0 };
  watching: Made | null = null;
  question: Question | null = null;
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
  private rate = 30;
  private stuck: ReturnType<typeof setTimeout> | undefined;
  /** When the graphics card stopped last. */
  private fell = -Infinity;

  constructor() {
    this.view.onevent = e => {
      if (e.ev === 'frame') { if (e.boxes) { this.boxes = e.boxes; for (const f of this.boxed) f(); } if (this.playing) { this.setFrame(e.frame); if (this.part && e.frame >= this.part.to - 1) this.pause(); } }
      else if (e.ev === 'ended') { this.halt(); this.setFrame(Math.max(0, this.length - 1)); this.emit(); }
      else if (e.ev === 'error') this.toast(e.message, true);
      else if (e.ev === 'lost') { const again = performance.now() - this.fell < 60000; this.fell = performance.now(); clearTimeout(this.stuck); if (again) this.calm(false); this.stuck = setTimeout(() => this.calm(true), 5000); }
      else if (e.ev === 'back') clearTimeout(this.stuck);
      else if (e.ev === 'remover') { this.remover.done = e.done; this.emit(); }
    };
    void this.view.call('fonts', abs);
  }
  /** The graphics card stopped twice within a minute, or for good. An effect somebody wrote may be the reason, so these go out of the picture. */
  private calm(gone: boolean) {
    const ops = withoutOwn(this.project), off = ops.length > 0 && this.do(ops, 'Turn custom effects off'); if (off) void this.save();
    if (off || gone) this.toast(`The graphics driver stopped${off ? ', maybe because of a custom effect. Custom effects are off now' : ''}. ${gone ? 'Reload the page to get the preview back; your work is saved.' : 'Undo turns them on again.'}`, true);
  }
  get project(): Project { return this.pending?.project ?? this.history.project; }
  get length() { return projectFrames(this.project); }
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  onFrame(f: (n: number) => void) { this.ticks.add(f); f(this.frame); return () => { this.ticks.delete(f); }; }
  onBoxes(f: () => void) { this.boxed.add(f); return () => { this.boxed.delete(f); }; }
  set(patch: Partial<Pick<Editor, 'side' | 'lib' | 'panel' | 'dialog' | 'magnet' | 'snap' | 'alike'>>) { if (patch.lib) this.panel = 'lib'; if (patch.side) this.panel = 'side'; Object.assign(this, patch); if (patch.magnet !== undefined) localStorage.setItem('reelwire.magnet', patch.magnet ? '1' : '0'); if (patch.snap !== undefined) localStorage.setItem('reelwire.snap', patch.snap ? '1' : '0'); this.emit(); }
  watch(made: Made) { this.watching = made; this.set({ dialog: 'watch' }); }
  emit() { for (const f of this.subs) f(); }
  private setFrame(f: number) { this.frame = f; for (const t of this.ticks) t(f); }

  /** The second engine does exports, contact sheets and analysis, so the preview never waits for them. */
  get work(): Engine {
    if (!this.back) {
      this.back = new Engine();
      this.back.onevent = e => { if (e.ev === 'progress') { const j = this.jobs.get(e.job); if (j) { j.done = e.done; this.emit(); } } else if (e.ev === 'error') this.toast(e.message, true); };
      void this.back.call('fonts', abs); for (const [id, f] of this.files) void this.back.call('file', id, f); void this.back.call('project', this.lean(this.project));
    }
    return this.back;
  }

  /** What the engines get of a project: without the words of its files, which they never need. An hour of them is a lot to send. They learn when somebody speaks if a sound steps back for voices. */
  lean(p: Project): Project {
    const duck = ducks(p); if (!duck && !p.media.some(m => m.words)) return p; const old = this.sent.get(p); if (old?.n === this.listened) return old.p;
    const q = { ...p, media: p.media.map(m => { const { words: _, heard: __, ...rest } = m; return duck ? { ...rest, talk: this.talk(m) } : rest; }) }; this.sent.set(p, { n: this.listened, p: q }); return q;
  }
  /** When somebody speaks in a file, in seconds. */
  talk(m: Media): [number, number][] { const l = this.levels.get(m.id); let s = this.spoken.get(m); if (!s || s.l !== l) this.spoken.set(m, (s = { l, talk: speech(m, l) })); return s.talk; }
  /** Counts the files that were measured. */
  private listened = 0;
  private sent = new WeakMap<Project, { n: number; p: Project }>();
  private spoken = new WeakMap<Media, { l?: Float32Array; talk: [number, number][] }>();
  /** Gives the engines the project as it is now. The preview shows `frame`, if there is one. */
  send(frame?: number, all = true) { const p = this.lean(this.project); void this.view.call('project', p, frame); if (all && this.back) void this.back.call('project', p); if (this.remover.state === 'none' && cleans(p)) void this.getRemover(); }
  async getRemover() {
    if (this.remover.state === 'loading' || this.remover.state === 'ready') return; this.remover = { state: 'loading', done: 0 }; this.emit();
    try { await this.view.call('remover'); this.remover = { state: 'ready', done: 1 }; } catch (e) { this.remover = { state: 'failed', done: 0, why: (e as Error).message }; } this.emit();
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
    if (!this.drawing) this.drawing = requestAnimationFrame(() => { this.drawing = 0; this.send(this.playing ? undefined : show ?? this.frame, false); });
    // At once, not on the next picture: a text box that lags behind its own value loses letters.
    this.emit();
  }
  /** Records what was drafted. `more` goes along in the same step. */
  commit(more: Op[] = []) { const d = this.pending; if (!d) return; this.pending = null; if (!this.do([...d.ops, ...more], d.label)) this.changed(); }
  discard() { if (!this.pending) return; this.pending = null; this.changed(); }
  /** For buttons: shows refusals as a message instead of throwing. */
  do(ops: Op[], label: string, merge?: string): string[][] | null { try { return this.run(ops, label, 'you', merge); } catch (e) { this.toast((e as OpError).plain ?? (e as Error).message, true); return null; } }
  /** "Close gaps" on or off. Turning it on closes the gaps that are there. */
  setMagnet(on: boolean) {
    this.set({ magnet: on }); const main = this.project.tracks.find(t => t.id === this.mainId); let at = 0, gap = false; for (const c of main?.clips ?? []) { gap ||= c.start !== at; at = clipEnd(c); }
    if (on && gap) this.do(this.step([{ op: 'closeGaps', track: main!.id }]), 'Close gaps');
  }
  /** Titles, captions and short sounds go along when an edit moves the shots they belong to. */
  step(ops: Op[]): Op[] { return this.magnet && ops.length ? [{ op: 'inStep', ops }] : ops; }
  undo() { this.commit(); const e = this.history.undo(); if (e) this.changed(); return e; }
  redo() { this.commit(); const e = this.history.redo(); if (e) this.changed(); return e; }
  private changed() {
    const p = this.project; this.selection = this.selection.filter(id => findClip(p, id));
    if (p.fps !== this.rate) { this.setFrame(Math.round((this.frame * p.fps) / this.rate)); this.rate = p.fps; } // The orange line stays at the same moment.
    if (this.frame > Math.max(0, this.length - 1)) this.setFrame(Math.max(0, this.length - 1));
    this.send(this.playing ? undefined : this.frame);
    if (this.playing) this.replay();
    this.saveSoon(); this.emit();
  }
  private saveSoon() { clearTimeout(this.saving); this.saving = setTimeout(() => void this.save(), 400); }
  /** Words that were heard in a file. This is no step of its own: undo leaves it alone. */
  learn(media: string, facts: Parameters<History['learn']>[1]) { this.history.learn(media, facts); if (this.pending) this.pending.project = applyOps(this.history.project, this.pending.ops).project; this.saveSoon(); this.emit(); }
  async save() { clearTimeout(this.saving); if (!this.project.media.length && !this.length && !this.history.past.length) return; try { await store.saveProject(this.project); for (const s of [localStorage, sessionStorage]) s.setItem('reelwire.current', this.project.id); } catch (e) { this.toast(`Could not save: ${(e as Error).message}`, true); } }
  select(ids: string[], tab = false) { if (ids.join() !== this.selection.join()) this.commit(); this.selection = ids; if (ids.length && tab) this.side = 'adjust'; this.emit(); }
  toast(text: string, bad = false, action?: Toast['action']) { if (this.toasts.some(t => t.text === text)) return; const t = { id: ++this.n, text, bad, action }; this.toasts = [...this.toasts.slice(-3), t]; this.emit(); setTimeout(() => this.dismiss(t.id), bad || action ? 9000 : 5000); }
  /** A yes or no question, in the app's own dialog. */
  ask(q: Omit<Question, 'answer'>): Promise<boolean> { this.question?.answer(false); return new Promise(ok => { this.question = { ...q, answer: yes => { this.question = null; this.emit(); ok(yes); } }; this.emit(); }); }
  dismiss(id: number) { this.toasts = this.toasts.filter(t => t.id !== id); this.emit(); }

  // --- projects ---------------------------------------------------------------------------------------------------
  private held = '';
  private release: (() => void) | null = null;
  /** A project is open in one tab at a time, so two tabs never overwrite each other. Holding a lock also stops the browser from freezing this tab while an agent works in it. */
  private claim(id: string): Promise<boolean> {
    if (!navigator.locks || this.held === id) return Promise.resolve(true);
    return new Promise(ok => { void navigator.locks.request(`reelwire:${id}`, { ifAvailable: true }, l => { if (l) { this.release?.(); this.held = id; } ok(!!l); return l ? new Promise<void>(r => { this.release = r; }) : undefined; }); });
  }
  async start() {
    try {
      const id = sessionStorage.getItem('reelwire.current') ?? localStorage.getItem('reelwire.current'), s = id ? await store.loadProject(id) : undefined;
      if (s && (await this.claim(s.id))) await this.load(s.project); else { if (s) this.toast('Your last project is open in another tab, so this one starts a new project.'); await this.claim(this.project.id); void this.view.call('project', this.project, 0); }
    } catch { void this.view.call('project', this.project, 0); }
    this.loading = false; this.emit(); void store.clearExports(); void navigator.storage?.persist?.().catch(() => {});
  }
  /** Opens a project. False when another tab has it open. */
  async load(p: Project): Promise<boolean> {
    if (!(await this.claim(p.id))) { this.toast(`"${p.name}" is open in another tab. Close it there first.`, true); return false; }
    this.halt(); for (const j of this.jobs.values()) if (!j.stays && j.state === 'running') j.cancel?.(); this.toasts = this.toasts.filter(t => t.bad);
    // Shorts and the video they come from share their files, and work in the background goes on with them.
    const stay = new Set(p.media.map(m => m.id)); this.lent = new Set([...this.files.keys()].filter(id => !stay.has(id))); this.returnLent();
    this.pending = null; this.history = new History(p); this.selection = []; this.panel = null; this.missing = new Set(); this.touched.clear(); this.rate = p.fps; this.setFrame(0); const here = this.history;
    await Promise.all(p.media.map(async m => { const has = this.files.get(m.id); if (has && (this.strips.has(m.id) || this.levels.has(m.id) || this.faces.has(m.id))) return; const f = has ?? (await store.readMedia(m.id)); if (this.history !== here) return; if (f) this.give(m, f); else this.missing.add(m.id); })); if (this.history !== here) return true;
    if (this.missing.size) this.toast(`${this.missing.size} file${this.missing.size > 1 ? 's are' : ' is'} missing from browser storage. Import ${this.missing.size > 1 ? 'them' : 'it'} again to reconnect.`, true);
    this.send(0); for (const s of [localStorage, sessionStorage]) s.setItem('reelwire.current', p.id); this.emit(); return true;
  }
  /** True while no other tab has this project open. */
  async free(id: string): Promise<boolean> { return !navigator.locks || this.held === id || navigator.locks.request(`reelwire:${id}`, { ifAvailable: true }, l => !!l); }
  /** Opens another project. The one that is open is saved first. False when another tab has it open. */
  async open(p: Project): Promise<boolean> { await this.save(); return this.load(p); }
  async create(name?: string) { await this.save(); await this.load(emptyProject(name)); void store.sweepMedia([]); }
  /** Files that do not belong to the open project. They stay as long as somebody works with them. */
  private lent = new Set<string>();
  private loans = new Set<string[]>();
  private returnLent() { const busy = new Set([...this.loans].flat()); for (const id of this.lent) if (!busy.has(id)) { this.lent.delete(id); this.forget(id); } }
  /** Does something with a project that may not be the open one. Its files are there meanwhile. */
  async lend<T>(p: Project, work: () => Promise<T>): Promise<T> {
    const ids = p.media.map(m => m.id); this.loans.add(ids);
    try { for (const id of ids) if (!this.files.has(id)) { const f = await store.readMedia(id); if (f && !this.files.has(id)) { this.files.set(id, f); this.lent.add(id); void this.work.call('file', id, f); } } return await work(); }
    finally { this.loans.delete(ids); this.returnLent(); }
  }
  private forget(id: string) { this.files.delete(id); this.strips.get(id)?.forEach(b => b.close()); this.strips.delete(id); this.levels.delete(id); const face = this.faces.get(id); if (face) { document.fonts.delete(face); this.faces.delete(id); } void this.view.call('file', id, null); if (this.back) void this.back.call('file', id, null); }

  // --- media ------------------------------------------------------------------------------------------------------
  give(m: Media, f: File) {
    this.files.set(m.id, f); this.missing.delete(m.id); void this.view.call('file', m.id, f); if (this.back) void this.back.call('file', m.id, f);
    if (m.kind === 'video') {
      // Key frames first, so pictures appear at once; the exact ones take their place when they are ready.
      const n = Math.max(3, Math.min(60, Math.ceil(m.duration / 2))), show = (s: ImageBitmap[]) => { if (!this.files.has(m.id)) return s.forEach(b => b.close()); const old = this.strips.get(m.id); this.strips.set(m.id, s); this.emit(); if (old) setTimeout(() => old.forEach(b => b.close()), 1000); };
      void this.work.call('strip', m.id, n, 54, true).then(r => show(r.strip)).then(() => this.work.call('strip', m.id, n, 54)).then(r => { show(r.strip); void this.view.glance(m.id, r.glances); }).catch(() => {});
    }
    if (m.kind === 'image') void createImageBitmap(f, { resizeHeight: 54 }).then(b => { this.strips.set(m.id, [b]); this.emit(); }).catch(() => {});
    // For the names in the font list. The video gets it in the engine.
    if (m.kind === 'font') void openFont(f, m.family!).then(face => { if (!this.files.has(m.id) || this.faces.has(m.id)) return; document.fonts.add(face); this.faces.set(m.id, face); this.emit(); }).catch(() => {});
    if (m.kind === 'audio' || m.hasAudio) { const l = this.work.call('levels', m.id).then(l => { if (this.files.has(m.id)) { this.levels.set(m.id, l); this.listened++; } if (ducks(this.project)) this.send(); this.emit(); }).catch(() => {}).finally(() => this.measuring.delete(l)); this.measuring.add(l); }
  }
  private faces = new Map<string, FontFace>();
  private measuring = new Set<Promise<void>>();
  /** Waits until the loudness of every file is known. */
  async measured() { await Promise.all(this.measuring); }
  addFiles(files: Incoming[], o?: Placing): Promise<Media[]> { return addFiles(this, files, o); }

  // --- actions shared by buttons and keys ---------------------------------------------------------------------------
  get mainId() { return this.project.tracks.find(t => t.kind === 'visual')?.id; }
  /** Captions look alike, so what changes one of them changes them all. */
  alike = true;
  kin(ids: string[]): string[] { const all = this.project.tracks.find(t => t.id === 'captions')?.clips; return this.alike && all && ids.some(id => all.some(c => c.id === id)) ? [...new Set([...ids, ...all.map(c => c.id)])] : ids; }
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
  remove(gap = false, label = 'Delete') {
    if (!this.selection.length) return; const ids = [...this.selection], ops: Op[] = [], main = ids.filter(id => this.isMain(id) && this.magnet && !gap), rest = ids.filter(id => !main.includes(id));
    if (rest.length) ops.push({ op: 'deleteClips', clips: rest }); if (main.length) ops.push(...this.step([{ op: 'deleteClips', clips: main, ripple: true }])); this.do(ops, ids.length > 1 ? `${label} ${ids.length} clips` : `${label} clip`);
  }
  duplicate(ids: string[]) { if (!ids.length) return; const made = this.do(this.step([{ op: 'duplicateClips', clips: ids }]), ids.length > 1 ? `Duplicate ${ids.length} clips` : 'Duplicate'); if (made) this.select(made.flat()); }
  /** Sets animatable values; when a value already has keyframes, a keyframe is placed at the playhead instead. */
  propOps(c: Clip, v: Partial<Record<'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volume', number>>): Op[] {
    const set: Record<string, number> = {}, ops: Op[] = [], t = Math.max(0, Math.min(c.duration / this.project.fps, Math.round((this.time() - c.start / this.project.fps) * 1000) / 1000));
    for (const [k, n] of Object.entries(v)) { const keys = c.keyframes[k]; if (keys?.length) ops.push({ op: 'setKeyframes', clip: c.id, prop: k, keys: [...keys.filter(q => Math.abs(q.t - t) > 0.5 / this.project.fps), { t, v: n!, ease: 'inOut' }] }); else set[k] = n!; }
    if (Object.keys(set).length) ops.push({ op: 'updateClips', clips: this.kin([c.id]), set }); return ops;
  }

  // --- playback ---------------------------------------------------------------------------------------------------
  private ctx: AudioContext | null = null;
  private turn = 0;
  private sounding: AudioBufferSourceNode[] = [];
  /** The part that is played now, in frames, when it is not everything. */
  part: { from: number; to: number } | null = null;
  seek(f: number) { f = Math.max(0, Math.min(Math.round(f), Math.max(0, this.length - 1))); const was = this.playing; if (was) this.halt(); this.setFrame(f); void this.view.call('seek', f); if (was) void this.play(); }
  toggle() { if (this.playing) this.pause(); else void this.play(); }
  pause() { this.halt(); void this.view.call('seek', this.frame); this.emit(); }
  /** Plays from one picture to another and stops there. */
  playPart(from: number, to: number) { this.halt(); this.part = { from, to }; this.setFrame(from); void this.play(); }
  private halt() { this.turn++; this.playing = false; this.part = null; for (const s of this.sounding) { try { s.stop(); } catch { /* not started */ } } this.sounding = []; void this.view.call('stop'); }
  private again: ReturnType<typeof setTimeout> | undefined;
  private replay() { clearTimeout(this.again); this.again = setTimeout(() => { if (this.playing) { const part = this.part; this.halt(); this.part = part; void this.play(); } }, 60); }
  /** `quiet` plays without sound. `started` hears when the first picture shows, on the clock of the wall. */
  async play(quiet = false, started?: (wall: number) => void) {
    if (!this.length) return; if (this.frame >= this.length - 1) this.setFrame(0);
    const turn = ++this.turn, fps = this.project.fps, from = this.frame, ctx = (this.ctx ??= new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })), out = ctx.createGain(); out.gain.value = quiet ? 0 : 1; out.connect(ctx.destination); this.playing = true; this.emit();
    // Without a click on the page the browser keeps sound locked; play the picture anyway.
    await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 250))]);
    let at = Math.round((from / fps) * 48000), when = 0; const end = Math.round((this.length / fps) * 48000);
    const put = ([l, r]: Float32Array<ArrayBuffer>[]) => { const b = ctx.createBuffer(2, l.length, 48000); b.copyToChannel(l, 0); b.copyToChannel(r, 1); const s = ctx.createBufferSource(); s.buffer = b; s.connect(out); s.start(when); this.sounding.push(s); s.onended = () => { this.sounding = this.sounding.filter(x => x !== s); }; when += l.length / 48000; at += l.length; };
    const first = await this.view.call('mix', at, 12000); if (turn !== this.turn) return;
    const lead = 0.05; when = ctx.currentTime + lead; const wall = performance.timeOrigin + performance.now() + (lead + (ctx.outputLatency || 0)) * 1000;
    put(first); void this.view.call('go', wall, from); started?.(wall);
    while (turn === this.turn && at < end) { if (when - ctx.currentTime < 1 || ctx.state !== 'running') { if (ctx.state !== 'running') { await new Promise(r => setTimeout(r, 200)); continue; } const c = await this.view.call('mix', at, Math.min(24000, end - at)); if (turn !== this.turn) return; if (when < ctx.currentTime) when = ctx.currentTime + 0.01; put(c); } else await new Promise(r => setTimeout(r, 120)); }
  }

  // --- jobs -------------------------------------------------------------------------------------------------------
  job(kind: Job['kind'], label: string, work: (j: Job) => Promise<string>): Job {
    const j: Job = { id: ++this.n, kind, label, done: 0, state: 'running', startedAt: Date.now(), promise: Promise.resolve('') }; this.jobs.set(j.id, j);
    j.promise = work(j).then(r => { j.state = 'done'; j.done = 1; j.result = r; return r; }, e => { j.state = 'failed'; j.result = (e as Error).message; throw e; }).finally(() => { this.emit(); setTimeout(() => { if (j.state !== 'running') { if (j.made) URL.revokeObjectURL(j.made.url); this.jobs.delete(j.id); this.emit(); } }, 600000); });
    j.promise.catch(() => {}); this.emit(); return j;
  }
  /** Makes a file of the open project, or of another one. */
  export(o: ExportOptions, deliver: (f: File, r: ExportResult) => Promise<string>, other?: Project): Job {
    return this.job('export', `Exporting ${o.format.toUpperCase()}`, async j => {
      j.cancel = () => void this.work.call('cancel', j.id); j.stays = true; const p = other ?? this.project;
      const make = async () => {
        // Music that steps back for voices has to know where they are.
        if (ducks(p)) { await this.measured(); if (other) for (const m of other.media) if (!m.words && !this.levels.has(m.id) && (m.kind === 'audio' || m.hasAudio)) { this.levels.set(m.id, await this.work.call('levels', m.id)); this.listened++; } }
        return this.work.call('export', j.id, o, other && this.lean(other));
      };
      const r = await (other ? this.lend(other, make) : make()); j.note = 'Saving'; this.emit(); return deliver(await store.readExport(r.file), r);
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
/** Seconds the way people read them, such as 1:05. */
export const clock = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
export function deviceSave() {
  return (window as Window & { saveStudioFile?: (file: Blob, title: string) => Promise<void> }).saveStudioFile;
}
/** Jobs must wait for the Android document picker and final write before marking a file saved. */
export async function saveFile(f: Blob, name: string): Promise<void> {
  const native = deviceSave();
  if (native) return native(f, name);
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

export function saveAs(f: Blob, name: string) {
  void saveFile(f, name).catch((e: Error) => { if (e.message !== 'Save cancelled') ed.toast(e.message, true); });
}
