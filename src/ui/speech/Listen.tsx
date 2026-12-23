import { useEffect, useState } from 'react';
import { Segments, Select } from '../controls.tsx';
import { ed, useEd, type Job } from '../editor.ts';
import { HINGLISH, LANGUAGES, MODELS, modelFor, type Size } from './languages.ts';

/** How to listen, as chosen last. Script and Captions share it. Without a choice the language decides how accurate it has to be. */
export const wish: { language: string; accurate?: boolean } = { language: 'auto', accurate: localStorage.getItem('reelwire.speech') === 'accurate' ? true : undefined };
export const hearing = (): Job | undefined => [...ed.jobs.values()].find(j => j.kind === 'transcribe' && j.state === 'running');

/** Whether a speech model is on this computer already. */
async function stored(size: Size) { try { return (await (await caches.open('transformers-cache')).keys()).some(r => r.url.includes(MODELS[size].repo) && r.url.includes('decoder')); } catch { return false; } }

export function ListenOptions() {
  useEd(); const size = wish.language === 'auto' ? (wish.accurate ? 'better' : 'quick') : modelFor(wish.language, wish.accurate), [here, set] = useState(true);
  useEffect(() => { let off = false; void stored(size).then(v => { if (!off) set(v); }); return () => { off = true; }; }, [size]);
  return <>
    <Select label="Language" value={wish.language} options={LANGUAGES} onChange={v => { wish.language = v; ed.emit(); }} />
    {wish.language !== HINGLISH && <div className="field"><label>Accuracy</label><Segments label="Accuracy" value={size} options={[{ id: 'quick', name: 'Quick' }, { id: 'better', name: 'Better' }]} onChange={v => { wish.accurate = v === 'better'; localStorage.setItem('reelwire.speech', v === 'better' ? 'accurate' : 'fast'); ed.emit(); }} /></div>}
    <p className="note">{here ? 'Your video stays on this computer.' : `Your video stays on this computer. The first time takes a download of ${MODELS[size].mb} MB.`}</p>
  </>;
}
/** How far listening is, and a way to stop it. */
export function Hearing({ job }: { job: Job }) {
  return <div className="progress" role="status"><i style={{ width: `${Math.max(3, job.done * 100)}%` }} /><span>{job.note ?? (job.done >= 1 ? 'Almost done' : `Listening, ${Math.round(job.done * 100)}%`)}</span><button type="button" onClick={() => job.cancel?.()}>Cancel</button></div>;
}
