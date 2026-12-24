import { cuesFromWords } from '../../core/captions.ts';
import { loudness, quietest, unheard, voices, weave } from '../../core/hearing.ts';
import { merge } from '../../core/ranges.ts';
import { isFiller, said, type Said } from '../../core/script.ts';
import type { Word } from '../../core/types.ts';
import { GONE } from '../../engine/client.ts';
import { ed, type Job } from '../editor.ts';
import { HINGLISH, modelFor, type Size } from './languages.ts';

/** The speech model in its own thread. It holds a lot of memory, so it goes away when nobody needs it for a while. */
class Ear {
  private w: Worker | null = null;
  private n = 0;
  private waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
  private idle: ReturnType<typeof setTimeout> | undefined;
  onload: (done: number, mb: number) => void = () => {};
  private call<T>(m: { audio: Float32Array; language?: string; size?: Size }): Promise<T> {
    clearTimeout(this.idle); const id = ++this.n;
    if (!this.w) {
      const w = (this.w = new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module' }));
      w.onerror = e => this.close(new Error(e.message || GONE));
      w.onmessage = ({ data: d }) => { if (d.loading !== undefined) return this.onload(d.loading, d.mb); const p = this.waiting.get(d.id); this.waiting.delete(d.id); if (!this.waiting.size) this.idle = setTimeout(() => this.close(new Error('Closed')), 120000); if (d.error) { console.warn('Speech recognition:', d.error); p?.no(new Error(plain(d.error))); } else p?.ok(d.r as never); };
    }
    return new Promise<T>((ok, no) => { this.waiting.set(id, { ok, no }); this.w!.postMessage({ id, ...m }); });
  }
  detect(audio: Float32Array) { return this.call<{ language: string; sure: number }>({ audio }); }
  words(audio: Float32Array, language: string, size: Size) { return this.call<Word[]>({ audio, language, size }); }
  close(why: Error) { clearTimeout(this.idle); this.w?.terminate(); this.w = null; for (const p of this.waiting.values()) p.no(why); this.waiting.clear(); }
}
const plain = (e: string) => (/fetch|network|download/i.test(e) ? 'The speech model could not be downloaded. Check the internet connection and try again.' : /memory|alloc/i.test(e) ? 'There is not enough memory for this speech model. Close some tabs, or choose Quick.' : /not found|unauthorized|forbidden/i.test(e) ? 'The speech model is not available right now. Try again later or choose another language.' : e);
const ear = new Ear(), RATE = 16000;

export interface ListenOptions { /** Files to listen to. Without it, everything on the timeline that sounds like a voice. */ media?: string[]; language?: string; accurate?: boolean; /** Listens again to what was heard before. */ again?: boolean }

let turn: Promise<unknown> = Promise.resolve();
/** Writes down what is said in the files of the timeline, piece by piece. What was found stays, also when it is stopped half way. One job after the other. */
function hear(j: Job, o: ListenOptions): Promise<void> { let off = false; j.cancel = () => { off = true; }; const run = turn.then(() => { if (off) throw new Error('Cancelled'); return work(j, o); }); turn = run.catch(() => {}); return run; }
async function work(j: Job, o: ListenOptions): Promise<void> {
  const here = ed.history, same = () => { if (ed.history !== here) throw new Error('Cancelled'); }, file = (id: string) => ed.project.media.find(m => m.id === id), wish = o.language && o.language !== 'auto' ? o.language : '';
  j.cancel = () => ear.close(new Error('Cancelled')); ear.onload = (done, mb) => { j.note = done < 1 ? `Getting the speech model, ${Math.round(done * mb)} of ${mb} MB` : 'Starting the speech model'; ed.emit(); };
  await ed.measured(); same(); const ids = (o.media ?? voices(ed.project, ed.levels)).filter(id => { const m = file(id); return m && (m.kind === 'audio' || m.hasAudio) && ed.files.has(id); });
  if (!ids.length) throw new Error(ed.length ? 'Nothing on the timeline has a voice' : 'There is nothing on the timeline yet');
  // Another language means that everything was written wrongly so far.
  const todo = ids.map(id => { const m = file(id)!, fresh = !!o.again || (!!wish && !!m.language && m.language !== wish); return { id, fresh, language: wish || (fresh ? '' : m.language ?? ''), parts: unheard(ed.project, fresh ? { ...m, heard: [] } : m) }; }), total = todo.reduce((n, f) => n + f.parts.reduce((k, [a, b]) => k + b - a, 0), 0); let done = 0;
  for (const f of todo) for (const [from, to] of f.parts) for (let at = from; at < to - 0.05;) {
    const left = to - at; let end = left <= 28 ? to : at + (left < 50 ? left / 2 + 2 : 28), audio = await ed.work.call('voice', f.id, at, end); same();
    if (end < to) { const cut = quietest(loudness(audio), end - at - 4, end - at); audio = audio.slice(0, Math.round(cut * RATE)); end = at + cut; }
    let words: Word[] = [];
    if (audio.some(v => v > 0.005 || v < -0.005)) {
      if (!f.language) { const d = await ear.detect(audio); same(); f.language = d.language === 'hi' ? HINGLISH : d.language; }
      words = (await ear.words(audio, f.language, modelFor(f.language, o.accurate))).map(w => ({ ...w, start: w.start + at, end: w.end + at })); same();
    }
    const m = file(f.id); if (!m) break; const start = at; j.note = undefined;
    ed.learn(f.id, { words: weave(f.fresh ? [] : m.words ?? [], words, start, end), heard: merge([...(f.fresh ? [] : m.heard ?? []), [start, end]]), ...(f.language ? { language: f.language } : {}) }); f.fresh = false;
    done += end - at; at = end; j.done = total ? done / total : 1; ed.emit();
  }
}
/** Writes down what is said. */
export const listen = (o: ListenOptions = {}): Job => ed.job('transcribe', 'Listening', async j => { await hear(j, o); const n = said(ed.project).length; if (!n) throw new Error('No speech was found'); return `${n} words`; });

/** Words for captions. Nobody wants to read "um". */
const readable = (words: Said[]) => { const language = new Map(ed.project.media.map(m => [m.id, m.language])); return words.filter(w => !isFiller(w.text, language.get(w.media))).map(({ text, start, end }) => ({ text, start, end })); };
export interface TranscribeOptions { media?: string[]; from?: number; to?: number; language?: string; captions?: boolean; style?: string; maxWords?: number; by?: string; accurate?: boolean; again?: boolean }
/** Speech on the timeline to timed words, optionally straight to captions. What was heard before is not listened to again. */
export function transcribe(o: TranscribeOptions): Job {
  return ed.job('transcribe', o.captions ? 'Making captions' : 'Transcribing', async j => {
    if (!ed.length) throw new Error('There is nothing on the timeline to transcribe'); if (o.to !== undefined && o.to <= (o.from ?? 0)) throw new Error('to must be later than from');
    await hear(j, o); const words = said(ed.project).filter(w => w.end > (o.from ?? 0) && w.start < (o.to ?? Infinity)); if (!words.length) throw new Error('No speech was found');
    if (o.captions) ed.run([{ op: 'addCaptions', words: readable(words), style: o.style, maxWords: o.maxWords }], 'Add captions', o.by);
    return `${words.length} words${o.captions ? ', captions added on the "captions" track' : ''}.\n` + cuesFromWords(words, 12).map(c => `${c.start.toFixed(2)}-${c.end.toFixed(2)} ${c.text}`).join('\n') + (words.length <= 400 ? `\n\nWord starts: ${words.map(w => `${w.start.toFixed(2)} ${w.text}`).join(' | ')}` : '\n\nAsk for a shorter from/to range to get the time of every word.');
  });
}
