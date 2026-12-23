import { useEffect, useMemo, useState } from 'react';
import { unheard, voices } from '../../core/hearing.ts';
import { Progress, Segments, Select } from '../controls.tsx';
import { ed, useEd, type Job } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { HINGLISH, LANGUAGES, MODELS, modelFor, type Size } from './languages.ts';
import { listen } from './speech.ts';

/** How to listen, as chosen last. Script and Captions share it. Without a choice the language decides how accurate it has to be. */
export const wish: { language: string; accurate?: boolean; /** One file only. */ media?: string } = { language: 'auto', accurate: localStorage.getItem('reelwire.speech') === 'accurate' ? true : undefined };
/** What was chosen, for the next job. */
export const wanted = () => ({ language: wish.language, accurate: wish.accurate, media: wish.media && ed.project.media.some(m => m.id === wish.media) ? [wish.media] : undefined });
export const hear = (o: { media?: string[]; again?: boolean } = {}) => { listen({ ...wanted(), ...o }).promise.catch((e: Error) => { if (e.message !== 'Cancelled') ed.toast(e.message, true); }); };
export const hearing = (): Job | undefined => [...ed.jobs.values()].find(j => j.kind === 'transcribe' && j.state === 'running');

/** Whether a speech model is on this computer already. */
async function stored(size: Size) { try { return (await (await caches.open('transformers-cache')).keys()).some(r => r.url.includes(MODELS[size].repo) && r.url.includes('decoder')); } catch { return false; } }

export function ListenOptions() {
  const p = useEd().project, on = new Set(p.tracks.flatMap(t => t.clips.map(c => c.mediaId))), files = p.media.filter(m => on.has(m.id) && (m.kind === 'audio' || m.hasAudio)), size = wish.language === 'auto' ? (wish.accurate ? 'better' : 'quick') : modelFor(wish.language, wish.accurate), [here, set] = useState(true);
  useEffect(() => { let off = false; void stored(size).then(v => { if (!off) set(v); }); return () => { off = true; }; }, [size]);
  return <>
    {files.length > 1 && <Select label="Listen to" value={files.some(m => m.id === wish.media) ? wish.media! : ''} options={[{ id: '', name: 'Every voice' }, ...files.map(m => ({ id: m.id, name: m.name }))]} onChange={v => { wish.media = v || undefined; ed.emit(); }} />}
    <Select label="Language" value={wish.language} options={LANGUAGES} onChange={v => { wish.language = v; ed.emit(); }} />
    {wish.language !== HINGLISH && <div className="field"><label>Accuracy</label><Segments label="Accuracy" value={size} options={[{ id: 'quick', name: 'Quick' }, { id: 'better', name: 'Better' }]} onChange={v => { wish.accurate = v === 'better'; localStorage.setItem('reelwire.speech', v === 'better' ? 'accurate' : 'fast'); ed.emit(); }} /></div>}
    <p className="note">{here ? 'Your video stays on this computer.' : `Your video stays on this computer. The first time takes a download of ${MODELS[size].mb} MB.`}</p>
  </>;
}
export const Hearing = ({ job }: { job: Job }) => <Progress job={job} doing="Listening" />;
/** Offers to listen to what came after the words were written down. */
export function Unheard({ className }: { className?: string }) {
  const e = useEd(), p = e.project, fresh = useMemo(() => voices(p, e.levels).filter(id => unheard(p, p.media.find(m => m.id === id)!).length), [p, e.levels.size]); if (!fresh.length) return null;
  return <div className={className}><button type="button" className="btn wide" onClick={() => hear({ media: fresh })}><Icon name="ear" />{fresh.length === 1 ? `Add the words of ${p.media.find(m => m.id === fresh[0])!.name}` : `Add the words of ${fresh.length} files`}</button></div>;
}
