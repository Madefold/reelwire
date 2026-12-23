import { cuesFromWords } from '../core/captions.ts';
import type { Word } from '../core/types.ts';
import { ed, type Job } from './editor.ts';

let worker: Worker | null = null;
function recognise(audio: Float32Array, language: string | undefined, size: 'base' | 'small', j: Job): Promise<Word[]> {
  worker ??= new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module' }); const w = worker;
  return new Promise((ok, no) => {
    const stop = () => { w.terminate(); worker = null; }; j.cancel = () => { stop(); no(new Error('Cancelled')); };
    w.onerror = e => { stop(); no(new Error(e.message || 'Speech recognition could not start')); };
    w.onmessage = ({ data: d }) => { if (d.loading !== undefined) { j.note = `Downloading the speech model, ${Math.round(d.loading * 100)}%`; ed.emit(); } else if (d.done !== undefined) { j.note = undefined; j.done = d.done; ed.emit(); } else if (d.error) { console.warn('Speech recognition:', d.error); no(new Error(/fetch|network/i.test(d.error) ? 'The speech model could not be downloaded. Check the internet connection and try again.' : d.error)); } else ok(d.words); };
    w.postMessage({ audio, language, size }, [audio.buffer]);
  });
}
export interface TranscribeOptions { from?: number; to?: number; language?: string; captions?: boolean; style?: string; by?: string; accurate?: boolean }
/** Speech on the timeline to timed words, optionally straight to captions. */
export function transcribe(o: TranscribeOptions): Job {
  return ed.job('transcribe', o.captions ? 'Making captions' : 'Transcribing', async j => {
    const end = ed.length / ed.project.fps, from = Math.max(0, o.from ?? 0), to = Math.min(end, o.to ?? end); if (to <= from) throw new Error('There is nothing on the timeline to transcribe');
    const here = ed.history, words = (await recognise(await ed.work.call('speech', from, to), o.language, o.accurate ?? (!!o.language && !o.language.toLowerCase().startsWith('en')) ? 'small' : 'base', j)).map(w => ({ ...w, start: w.start + from, end: w.end + from }));
    if (ed.history !== here) throw new Error('Cancelled'); // Another project was opened meanwhile.
    if (!words.length) throw new Error('No speech was found');
    if (o.captions) { ed.run([{ op: 'addCaptions', words, style: o.style }], 'Add captions', o.by); }
    return `${words.length} words${o.captions ? ', captions added on the "captions" track' : ''}.\n` + cuesFromWords(words, 12).map(c => `${c.start.toFixed(2)}-${c.end.toFixed(2)} ${c.text}`).join('\n') + (words.length <= 400 ? `\n\nWord starts: ${words.map(w => `${w.start.toFixed(2)} ${w.text}`).join(' | ')}` : '\n\nAsk for a shorter from/to range to get the time of every word.');
  });
}
