import { placeRecording, type Recorded } from '../../core/recorded.ts';
import { newFileId, newId, type Media } from '../../core/types.ts';
import { GONE } from '../../engine/client.ts';
import { deviceSave, ed } from '../editor.ts';
import * as store from '../storage.ts';
import { Clock } from './pace.ts';
import type { Made, RecordApi, Reel } from './record.worker.ts';

export type What = 'screen' | 'camera' | 'both' | 'voice';
type Part = keyof Recorded;
/** What was chosen last. An empty device means the one the browser prefers, and "none" is no microphone. */
interface Wish { what: What; cam: string; mic: string; /** The sound of the computer. */ sound: boolean; /** The video plays while a voice is recorded. */ along: boolean }
/** A recording on the disk that is not on a timeline yet. If the page closes before that, the next one finds it here. */
interface Open { key: string; since: number; at: number; project: string; files: { id: string; part: Part }[] }

const NAMES: Record<Part, string> = { screen: 'Screen', camera: 'Camera', voice: 'Voice' }, WISH = 'reelwire.record', OPEN = 'reelwire.recording', wall = () => performance.timeOrigin + performance.now();
const stop = (s: MediaStream | null) => { for (const t of s?.getTracks() ?? []) t.stop(); };
const saved = <T,>(key: string, or: T): T => { try { return { ...or, ...JSON.parse(localStorage.getItem(key) ?? '{}') }; } catch { return or; } };
const opens = { read: (): Open[] => { try { return JSON.parse(localStorage.getItem(OPEN) ?? '[]'); } catch { return []; } }, write(list: Open[]) { if (list.length) localStorage.setItem(OPEN, JSON.stringify(list)); else localStorage.removeItem(OPEN); } };

/** Why a device does not work, in words that say what to do. */
function plain(e: unknown, device: string): string {
  const { name, message } = e as Error;
  if (name === 'NotAllowedError' && deviceSave()) return `Allow the ${device} in Android Settings under Apps, Reelwire, Permissions. Then try again.`;
  if (name === 'NotAllowedError') return /system/i.test(message) ? `Your computer does not let the browser use the ${device}. Allow it in the privacy settings of your computer.` : `The ${device} is blocked for this page. Allow it at the left end of the address bar.`;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return `No ${device} was found. Plug one in, or choose something else.`;
  if (name === 'NotReadableError' || name === 'AbortError') return `Another program is using the ${device}. Close it, then try again.`;
  return message;
}

class Recorder {
  state: 'off' | 'ready' | 'asking' | 'count' | 'on' | 'held' | 'saving' = 'off';
  wish = saved<Wish>(WISH, { what: 'screen', cam: '', mic: '', sound: true, along: true });
  cams: MediaDeviceInfo[] = [];
  mics: MediaDeviceInfo[] = [];
  camera: MediaStream | null = null;
  voice: MediaStream | null = null;
  screen: MediaStream | null = null;
  problem = '';
  /** Something to know that does not stop the recording. */
  hint = '';
  /** Seconds until it begins. */
  left = 0;
  private clock = new Clock();
  private turn = 0;
  private worker: { call<K extends keyof RecordApi>(m: K, ...a: Parameters<RecordApi[K]>): Promise<Awaited<ReturnType<RecordApi[K]>>>; end(): void } | null = null;
  private open: Open | null = null;
  private release: (() => void) | null = null;
  private title = '';
  /** Keeps the screen of the computer on. */
  private awake: Promise<WakeLockSentinel | undefined> | null = null;
  private naming: ReturnType<typeof setInterval> | undefined;
  private ear: { ctx: AudioContext; node: AnalyserNode; data: Float32Array<ArrayBuffer>; of: MediaStream } | null = null;

  get can() { return !!navigator.mediaDevices?.getUserMedia && 'MediaStreamTrackProcessor' in window; }
  /** Phones have no way to share their screen. */
  get kinds(): What[] { return !deviceSave() && 'getDisplayMedia' in navigator.mediaDevices ? ['screen', 'camera', 'both', 'voice'] : ['camera', 'voice']; }
  get busy() { return this.state === 'count' || this.state === 'on' || this.state === 'held' || this.state === 'saving'; }
  get films() { return this.wish.what === 'camera' || this.wish.what === 'both'; }
  get shares() { return this.wish.what === 'screen' || this.wish.what === 'both'; }
  get seconds() { return this.clock.length(wall()); }
  /** The video can only play along while there is some left. */
  get along() { return this.wish.what === 'voice' && this.wish.along && ed.frame < ed.length - 1; }

  choose(w: Partial<Wish>) { Object.assign(this.wish, w); localStorage.setItem(WISH, JSON.stringify(this.wish)); void this.prepare(); }

  /** Switches on what was chosen, so people see and hear themselves before it begins. */
  async prepare() {
    if (!this.kinds.includes(this.wish.what)) this.wish.what = 'camera';
    const turn = ++this.turn, { wish } = this, cam = this.films, mic = wish.what === 'voice' || wish.mic !== 'none', own = (s: MediaStream | null, id: string) => !!s?.active && (!id || s.getTracks()[0].getSettings().deviceId === id);
    if (this.state === 'off') this.state = 'ready'; this.problem = ''; if (!cam || !own(this.camera, wish.cam)) { stop(this.camera); this.camera = null; } if (!mic || !own(this.voice, wish.mic === 'none' ? '' : wish.mic)) { stop(this.voice); this.voice = null; } ed.emit();
    const video = { ...(wish.cam ? { deviceId: { exact: wish.cam } } : {}), width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }, audio = { ...(wish.mic && wish.mic !== 'none' ? { deviceId: { exact: wish.mic } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    const get = async (v: boolean, a: boolean) => { const s = await navigator.mediaDevices.getUserMedia({ video: v && video, audio: a && audio }); if (turn !== this.turn) { stop(s); return; } if (v) this.camera = new MediaStream(s.getVideoTracks()); if (a) this.voice = new MediaStream(s.getAudioTracks()); };
    const one = async (v: boolean) => {
      try { await get(v, !v); } catch (e) {
        // The device from last time is not there any more.
        if ((e as Error).name === 'OverconstrainedError' && (v ? wish.cam : wish.mic)) { if (v) { wish.cam = ''; delete video.deviceId; } else { wish.mic = ''; delete audio.deviceId; } return one(v); }
        if (turn === this.turn) this.problem ||= plain(e, v ? 'camera' : 'microphone');
      }
    };
    const needCam = cam && !this.camera, needMic = mic && !this.voice;
    // Both at once means one question from the browser instead of two.
    if (needCam && needMic) await get(true, true).catch(async () => { await one(true); await one(false); }); else if (needCam) await one(true); else if (needMic) await one(false);
    if (turn !== this.turn) return; await this.list(); ed.emit();
  }
  /** Names of devices are only known once the page may use them. */
  async list() {
    const all = await navigator.mediaDevices.enumerateDevices().catch(() => []), some = (kind: string) => all.filter(d => d.kind === kind && d.label && !['default', 'communications'].includes(d.deviceId)); this.cams = some('videoinput'); this.mics = some('audioinput');
  }
  /** How loud the microphone is now, from 0 to 1. */
  level(): number {
    const v = this.voice; if (!v?.getAudioTracks().length) { this.deaf(); return 0; }
    if (this.ear?.of !== v) { this.deaf(); const ctx = new AudioContext(), node = ctx.createAnalyser(); node.fftSize = 1024; ctx.createMediaStreamSource(v).connect(node); this.ear = { ctx, node, data: new Float32Array(1024), of: v }; }
    const { node, data } = this.ear; node.getFloatTimeDomainData(data); let e = 0; for (const x of data) e += x * x; return Math.max(0, Math.min(1, 1 + (20 * Math.log10(Math.sqrt(e / data.length) + 1e-6)) / 54));
  }
  private deaf() { void this.ear?.ctx.close().catch(() => {}); this.ear = null; }

  /** Closes the devices, so the light of the camera goes out. */
  close() {
    this.turn++; for (const s of [this.camera, this.voice, this.screen]) stop(s); this.camera = this.voice = this.screen = null; this.deaf(); this.worker?.end(); this.worker = null; void this.awake?.then(l => l?.release()); this.awake = null; this.release?.(); this.release = null; clearInterval(this.naming); if (this.title) document.title = this.title; this.title = '';
    this.state = 'off'; this.problem = this.hint = ''; if (ed.dialog === 'record') ed.set({ dialog: null }); else ed.emit();
  }

  async start() {
    if (this.state !== 'ready') return; const { wish } = this; this.problem = this.hint = '';
    if ((this.films && !this.camera) || (wish.what === 'voice' && !this.voice)) return void this.prepare();
    if (this.shares) {
      this.state = 'asking'; ed.emit();
      try {
        const big = { width: { max: 2560 }, height: { max: 1600 }, frameRate: { ideal: 30, max: 30 } }, sound = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 };
        this.screen = await navigator.mediaDevices.getDisplayMedia({ video: big, audio: wish.sound && sound, systemAudio: wish.sound ? 'include' : 'exclude', selfBrowserSurface: 'exclude', surfaceSwitching: 'include' } as DisplayMediaStreamOptions);
      } catch (e) { this.state = 'ready'; if ((e as Error).name !== 'NotAllowedError' || /system/i.test((e as Error).message)) this.problem = plain(e, 'screen'); return ed.emit(); } // Closing the window of the browser is no problem to talk about.
      if (wish.sound && !this.screen.getAudioTracks().length) this.hint = 'What you chose has no sound. Share a browser tab to record its sound.';
      this.screen.getVideoTracks()[0].addEventListener('ended', () => void this.stop());
    }
    try { await this.begin(); } catch (e) { this.abandon(); this.problem = (e as Error).message; this.state = 'ready'; ed.emit(); }
  }
  private async begin() {
    const film = (s: MediaStream | null) => { const track = s?.getVideoTracks()[0]; return track && { stream: new MediaStreamTrackProcessor({ track }).readable, still: s === this.screen }; }, tone = (s: MediaStream | null) => { const track = s?.getAudioTracks()[0]; if (!track) return; const { sampleRate = 48000, channelCount = 1 } = track.getSettings(); return { stream: new MediaStreamTrackProcessor({ track }).readable, rate: sampleRate, channels: channelCount }; };
    const files: Open['files'] = [], reels: Reel[] = [], add = (part: Part, r: Omit<Reel, 'id'>) => { const id = newFileId(); files.push({ id, part }); reels.push({ id, ...r }); }, own = !!this.screen?.getAudioTracks().length;
    // The voice belongs to the face. Without a face it belongs to the screen, unless that has a sound of its own: then both can be made louder or softer later.
    if (this.screen) add('screen', { picture: film(this.screen), sound: own ? tone(this.screen) : this.films ? undefined : tone(this.voice) }); if (this.films) add('camera', { picture: film(this.camera), sound: tone(this.voice) }); if (this.voice && !this.films && (own || !this.screen)) add('voice', { sound: tone(this.voice) });
    const key = newId('r'); this.open = { key, since: Date.now(), at: ed.frame, project: ed.project.id, files }; if (navigator.locks) void navigator.locks.request(`${OPEN}:${key}`, () => new Promise<void>(ok => { this.release = ok; })); opens.write([...opens.read(), this.open]);
    this.clock = new Clock(); this.worker = connect(m => { this.hint = m; void this.stop(); }); for (const s of [this.camera, this.voice]) for (const t of s?.getTracks() ?? []) t.addEventListener('ended', () => { if (t.kind === 'video' && !this.screen) void this.stop(); else { this.hint = `The ${t.kind === 'video' ? 'camera' : 'microphone'} was unplugged.`; ed.emit(); } });
    this.awake ??= navigator.wakeLock?.request('screen').catch(() => undefined) ?? null; this.title = document.title; const turn = ++this.turn, ready = this.worker.call('open', reels); ready.catch(() => {}); this.state = 'count';
    for (this.left = 3; this.left; this.left--) { document.title = `${this.left}`; ed.emit(); await new Promise(r => setTimeout(r, 1000)); if (turn !== this.turn) return; } await ready; if (turn !== this.turn) return;
    this.state = 'on'; await this.run(); this.naming = setInterval(() => this.name(), 500); this.name(); ed.emit();
  }
  /** Begins or goes on. When the video plays along, the voice begins with its first picture. */
  private async run() { const at = this.along ? await Promise.race([new Promise<number>(ok => void ed.play(true, ok)), new Promise<number>(ok => setTimeout(() => ok(wall()), 1500))]) : wall(); this.clock.go(at); await this.worker?.call('go', at); }
  private name() { const s = Math.floor(this.seconds); document.title = `${this.state === 'held' ? 'Paused' : 'Recording'} ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

  async pause() {
    if (this.state === 'on') { const at = wall(); this.state = 'held'; this.clock.hold(at); if (ed.playing) ed.pause(); this.name(); ed.emit(); await this.worker?.call('hold', at); }
    else if (this.state === 'held') { this.state = 'on'; ed.emit(); await this.run(); this.name(); ed.emit(); }
  }
  /** Back to the choices, before anything was recorded. */
  cancel() { if (this.state !== 'count') return; this.turn++; this.abandon(); this.state = 'ready'; ed.emit(); }
  private abandon() { const w = this.worker, key = this.open?.key; this.worker = null; void w?.call('stop', false, wall()).catch(() => {}).finally(() => w.end()); stop(this.screen); this.screen = null; this.forget(key); if (this.title) document.title = this.title; this.title = ''; }
  private forget(key?: string) { if (key) opens.write(opens.read().filter(o => o.key !== key)); if (this.open?.key === key) this.open = null; this.release?.(); this.release = null; }

  /** Ends the recording and puts it on the timeline. */
  async stop() {
    if (this.state === 'count') return this.cancel(); if (this.state !== 'on' && this.state !== 'held') return; const at = wall(), open = this.open!, w = this.worker!; this.state = 'saving'; this.clock.hold(at); if (ed.playing) ed.pause(); clearInterval(this.naming); if (this.title) document.title = this.title; ed.emit();
    try { const made = await w.call('stop', true, at); await this.place(open, made); this.forget(open.key); } catch (e) { ed.toast(`The recording could not be saved. ${(e as Error).message}`, true); }
    const { hint } = this; this.close(); if (hint) ed.toast(hint);
  }
  async discard() {
    const was = this.state; if (was !== 'on' && was !== 'held') return; if (was === 'on') await this.pause();
    if (await ed.ask({ title: 'Throw this recording away?', action: 'Throw away', bad: true })) { this.turn++; this.abandon(); this.close(); } else if (was === 'on') await this.pause();
  }

  /** Reads what is on the disk and adds it as one step. */
  private async place(open: Open, made?: Made[]) {
    const got: Recorded = {}, found: { m: Media; file: File }[] = [];
    for (const { id, part } of open.files) {
      const x = made?.find(m => m.id === id), file = x && !x.picture && !x.sound ? null : await store.readMedia(id); if (!file?.size) continue;
      const name = `${NAMES[part]} ${ed.project.media.filter(m => m.name.startsWith(`${NAMES[part]} `)).length + 1}`, info = await ed.view.call('probe', file, name).catch(e => { if (made) throw e; return null; }); if (!info || !(info.duration > 0)) continue; const { note: _, ...rest } = info, m: Media = { ...rest, id, stored: id }; got[part] = m; found.push({ m, file });
    }
    if (!found.length) throw new Error('There is nothing in it.'); for (const { m, file } of found) ed.give(m, file);
    const { ops, ids } = placeRecording(ed.project, got, Math.min(open.at, ed.length)); ed.run(ops, `Record ${found[0].m.name}`); ed.select([ids[0]], true); const c = ed.project.tracks.flatMap(t => t.clips).find(x => x.id === ids[0]); if (c) ed.seek(c.start);
  }

  /** Looks for recordings that were cut off, because the page or the computer stopped. */
  async rescue() {
    for (const o of opens.read()) {
      if (navigator.locks && !(await navigator.locks.request(`${OPEN}:${o.key}`, { ifAvailable: true }, l => !!l))) continue; // Another tab is still recording it.
      const sizes = await Promise.all(o.files.map(f => store.readMedia(f.id).then(x => x?.size ?? 0))); if (!sizes.some(n => n > 20000)) { this.forget(o.key); for (const f of o.files) void store.dropMedia(f.id); continue; }
      const day = new Date(o.since).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      if (await ed.ask({ title: 'Bring back your recording?', text: `The one from ${day} was cut off before it was saved.`, action: 'Bring back', no: 'Throw away' })) { try { await this.place(o); } catch (e) { ed.toast(`The recording could not be read. ${(e as Error).message}`, true); } } else for (const f of o.files) void store.dropMedia(f.id);
      this.forget(o.key);
    }
  }
}

function connect(onfail: (message: string) => void) {
  const w = new Worker(new URL('./record.worker.ts', import.meta.url), { type: 'module' }), waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>(); let n = 0, told = false; const fail = (m: string) => { if (!told) { told = true; onfail(m); } };
  w.onerror = e => { for (const p of waiting.values()) p.no(new Error(e.message || GONE)); fail(e.message || GONE); };
  w.onmessage = ({ data: d }) => { if (d.ev === 'failed') return fail(d.message); const p = waiting.get(d.id); waiting.delete(d.id); if (d.e !== undefined) p?.no(new Error(d.e)); else p?.ok(d.r as never); };
  return { call: ((m: string, ...a: unknown[]) => new Promise((ok, no) => { const id = ++n; waiting.set(id, { ok, no }); w.postMessage({ id, m, a }, m === 'open' ? (a[0] as Reel[]).flatMap(r => [r.picture?.stream, r.sound?.stream].filter(s => !!s)) : []); })) as NonNullable<Recorder['worker']>['call'], end: () => w.terminate() };
}

export const recorder = new Recorder();
