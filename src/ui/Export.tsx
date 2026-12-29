import { PreviewPlayer } from './PreviewPlayer.tsx';
import { useEffect, useState } from 'react';
import { uses } from '../core/fonts.ts';
import { clipEnd, findClip } from '../core/types.ts';
import { guessBytes, soundOnly, type Format, type Quality } from '../engine/sizes.ts';
import { Modal, Segments, Select, Toggle } from './controls.tsx';
import { deviceSave, ed, saveAs, saveFile, useEd, type Job } from './editor.ts';
import { fileName, lastExport, startExport } from './exporting.ts';
import { pickFiles } from './actions.ts';
import { things, useReview } from './review/look.ts';

type Kind = Format | 'png';
const KINDS: { id: Kind; name: string; note: string }[] = [
  { id: 'mp4', name: 'MP4', note: 'Plays everywhere' }, { id: 'webm', name: 'WebM', note: 'Smaller, for the web' }, { id: 'gif', name: 'GIF', note: 'Short loops, no sound' },
  { id: 'mp3', name: 'MP3', note: 'Only the sound' }, { id: 'wav', name: 'WAV', note: 'Only the sound, full quality' }, { id: 'png', name: 'PNG', note: 'The picture at the orange line' },
];
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const span = (s: number) => (s >= 90 ? `${Math.round(s / 60)} min` : `${Math.max(1, Math.round(s))} s`);

export function Export() {
  const e = useEd(), job = lastExport();
  // Whoever has seen how it ended starts afresh next time.
  useEffect(() => () => { const j = lastExport(); if (j && j.state !== 'running') j.seen = true; }, []);
  return <Modal title="Export" onClose={() => e.set({ dialog: null })}>{job?.state === 'running' ? <Running j={job} /> : job?.made ? <Done j={job} /> : <Form failed={job?.state === 'failed' ? job.result : undefined} />}</Modal>;
}

function Running({ j }: { j: Job }) {
  const left = j.done > 0.03 ? ((Date.now() - j.startedAt) / 1000 / j.done) * (1 - j.done) : 0;
  return <div className="exporting"><div className="progress big" role="status"><i style={{ width: `${j.done * 100}%` }} /><span>{j.note ?? `${Math.round(j.done * 100)}%`}{left > 1 && `, about ${span(left)} left`}</span></div><p className="note">You can close this and keep editing. {deviceSave() ? 'Keep Reelwire open.' : 'Keep this tab open.'}</p><button type="button" className="btn" onClick={() => { j.seen = true; j.cancel?.(); ed.emit(); }}>Cancel export</button></div>;
}

/** Plays a video that was just saved. */
export function Watch() { const e = useEd(), made = e.watching; return made && <Modal title={made.name} onClose={() => e.set({ dialog: null })}><div className="exported"><PreviewPlayer key={made.url} src={made.url} autoPlay /></div></Modal>; }

function Done({ j }: { j: Job }) {
  const { name, url, result: r } = j.made!, again = () => { j.seen = true; ed.emit(); };
  return <div className="exported">{r.width ? r.video === 'gif' ? <img src={url} alt={name} /> : <PreviewPlayer key={url} src={url} /> : <PreviewPlayer key={url} src={url} audio />}
    <p>{deviceSave() ? 'Saved to your device' : <><b>{name}</b> is in your downloads</>}</p><p className="note">{r.width ? `${r.width} x ${r.height}, ` : ''}{size(r.bytes)}, made in {span(r.took)}</p>
    <div className="row-btns"><button type="button" className="btn" onClick={again}>Export again</button><button type="button" className="btn" onClick={() => void fetch(url).then(x => x.blob()).then(b => saveAs(b, name))}>Save again</button></div></div>;
}

function Form({ failed }: { failed?: string }) {
  const e = useEd(), p = e.project, short = Math.min(p.width, p.height), biggest = Math.max(short, 1080, ...p.media.filter(m => m.width && m.height).map(m => Math.min(m.width!, m.height!)));
  const [kind, setKind] = useState<Kind>('mp4'), [height, setHeight] = useState(String(short)), [quality, setQuality] = useState<Quality>('good'), [audio, setAudio] = useState(true), [part, setPart] = useState<'all' | 'part'>('all');
  const chosen = e.selection.flatMap(id => findClip(p, id)?.clip ?? []), from = Math.min(...chosen.map(c => c.start)) / p.fps, to = Math.max(...chosen.map(clipEnd)) / p.fps, some = part === 'part' && chosen.length > 0, seconds = some ? to - from : e.time(e.length);
  const gif = kind === 'gif', heights = gif ? [480, 360, 240] : [...new Set([short, 2160, 1440, 1080, 720, 480])].filter(h => h <= biggest).sort((a, b) => b - a), h = heights.includes(+height) ? +height : gif ? 480 : short;
  const own = fileName(p.name), name = `${own}${p.media.some(m => m.name.replace(/\.[^.]+$/, '') === own) ? ' edited' : ''}.${kind}`, even = (n: number) => Math.round((n * h) / short / 2) * 2, gone = p.media.filter(m => e.missing.has(m.id) && p.tracks.some(t => t.clips.some(c => uses(c, m)))), fonts = gone.filter(m => m.kind === 'font'), lost = gone.length - fonts.length, picture = !soundOnly(kind as Format) && kind !== 'png', found = useReview().list.filter(f => f.kind !== 'lost').length;
  const [saving, setSaving] = useState(false), [saveError, setSaveError] = useState('');
  const start = async () => {
    if (kind !== 'png') return startExport({ format: kind, height: soundOnly(kind) ? undefined : h, quality, audio, ...(some ? { from, to } : {}) }, name);
    setSaveError('');
    setSaving(true);
    try {
      const frame = await ed.work.call('still', ed.frame);
      await saveFile(frame, name);
      if (!deviceSave()) ed.toast(`${name} is in your downloads.`);
      if (ed.dialog === 'export') ed.set({ dialog: null });
    } catch (error) {
      const message = (error as Error).message;
      if (message !== 'Save cancelled') {
        if (ed.dialog === 'export') setSaveError(message);
        else ed.toast(message, true);
      }
    } finally { setSaving(false); }
  };
  return <>
    <Select label="Format" value={kind} options={KINDS} onChange={v => { setSaveError(''); setKind(v); }} />
    {picture && <Select label="Size" value={String(h)} options={heights.map(x => ({ id: String(x), name: `${x}p`, note: `${Math.round((p.width * x) / short / 2) * 2} x ${Math.round((p.height * x) / short / 2) * 2}${x === short ? ', same as your video' : x > short ? ', only sharper text' : ''}` }))} onChange={setHeight} />}
    {picture && !gif && <div className="field"><label>Quality</label><Segments label="Quality" value={quality} options={[{ id: 'draft', name: 'Small file' }, { id: 'good', name: 'Good' }, { id: 'best', name: 'Best' }]} onChange={setQuality} /></div>}
    {picture && !gif && <div className="field"><label>Sound</label><Toggle label="Sound" on={audio} onChange={setAudio} /></div>}
    {kind !== 'png' && chosen.length > 0 && <div className="field"><label>Part</label><Segments label="Part" value={part} options={[{ id: 'all', name: 'Whole video' }, { id: 'part', name: chosen.length > 1 ? 'Selected clips' : 'Selected clip' }]} onChange={setPart} /></div>}
    {lost > 0 && <p className="error">{lost === 1 ? 'A file is' : `${lost} files are`} missing, so {lost === 1 ? 'its clips' : 'their clips'} will be black. <button type="button" className="link" onClick={() => void pickFiles({ place: false })}>Find {lost === 1 ? 'it' : 'them'}</button></p>}
    {fonts.length > 0 && <p className="error">The font {fonts[0].family} is missing, so its texts will look different. <button type="button" className="link" onClick={() => void pickFiles({ place: false })}>Find it</button></p>}
    {found > 0 && <p className="note">{things(found)} first. <button type="button" className="link" onClick={() => e.set({ dialog: null, side: 'review' })}>Open Review</button></p>}
    {saveError && <p className="error" role="alert">{saveError}</p>}
    {failed && failed !== 'Export cancelled' && <p className="error" role="alert">{failed}</p>}
    <button type="button" className="btn primary wide" disabled={saving} onClick={() => void start()}>{saving ? 'Saving…' : `Export ${name}`}</button>
    <p className="note">{kind === 'png' ? `${p.width} x ${p.height}` : `${span(seconds)}${picture ? `, ${even(p.width)} x ${even(p.height)}` : ''}, about ${size(guessBytes(p, { format: kind, height: h, quality, audio }, seconds))}`}. Nothing is uploaded</p>
  </>;
}
