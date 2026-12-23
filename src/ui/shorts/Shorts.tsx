import { useEffect, useId, useState } from 'react';
import { CAPTION_STYLES } from '../../core/registry.ts';
import { said } from '../../core/script.ts';
import type { Pick } from '../../core/shorts.ts';
import { pickFiles } from '../actions.ts';
import { Bitmap, Progress, Select, Toggle } from '../controls.tsx';
import { useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { ListenOptions, Hearing, Unheard, hear, hearing } from '../speech/Listen.tsx';
import * as store from '../storage.ts';
import { at, back, choose, draw, edit, making, own, parts, poster, recall, running, saveAll, seconds } from './shorts.ts';

const STYLES = [{ id: '', name: 'None' }, ...CAPTION_STYLES.map(s => ({ id: s.id, name: s.name }))], clock = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;

/** The project a short was made from, while it still exists. */
export function useSource() {
  const of = useEd().project.short?.of, [found, set] = useState<store.Saved | null>(null); useEffect(() => { let off = false; set(null); if (of) void store.loadProject(of).then(s => { if (!off) set(s ?? null); }); return () => { off = true; }; }, [of]); return found;
}

/** The good parts of a long video, as tall videos with captions. */
export function ShortsTab() {
  const e = useEd(), source = useSource(), job = hearing(), words = said(e.project).length; useEffect(() => { void recall(); }, [e.project.id]);
  if (e.project.short) return source ? <><p className="lead">This short was made from "{source.name}".</p><button type="button" className="btn wide" onClick={() => void back()}><Icon name="back" />Back to all shorts</button></> : <p className="lead">The video this short was made from has been deleted.</p>;
  if (!e.length) return <><Lead /><button type="button" className="btn wide" onClick={() => void pickFiles({ place: true })}><Icon name="plus" />Import a video</button></>;
  if (job) return <Hearing job={job} />;
  if (!words) return <><Lead /><button type="button" className="btn wide primary" onClick={() => hear()}><Icon name="shorts" />Find the good parts</button><ListenOptions /></>;
  return <Found />;
}
const Lead = () => <p className="lead">Finds the good parts of a long video and makes tall videos of them, with captions.</p>;

function Found() {
  const e = useEd(), list = parts(), busy = running(), { width, height } = e.project; useEffect(() => { void draw(); });
  return <>
    <Unheard />
    <Select label="Captions" value={making.style ?? ''} options={STYLES} onChange={v => choose({ style: v || null })} />
    <div className="field"><label>Cut pauses</label><Toggle label="Cut pauses" on={making.tighten} onChange={v => choose({ tighten: v })} /></div>
    {list.length ? <><div className="cap-head"><h3>{list.length} {list.length === 1 ? 'short' : 'shorts'}</h3>{list.length > 1 && (busy.length > 1 ? <button type="button" className="btn small" onClick={() => busy.forEach(j => j.cancel?.())}>Stop all</button> : <button type="button" className="btn small" onClick={() => void saveAll(list.filter(p => at(p)?.state !== 'running'))}><Icon name="export" />Save all</button>)}</div>
      <div style={{ '--shape': width > height ? '9 / 16' : `${width} / ${height}` } as React.CSSProperties}>{list.map(p => <Card key={p.key} p={p} />)}</div></> : <p className="note">No part of this video stands on its own. Select words in the script to make a short of them.</p>}
  </>;
}

function Card({ p }: { p: Pick }) {
  const e = useEd(), id = useId(), job = at(p), mine = own(p), name = mine?.name ?? p.title, fps = e.project.fps, from = Math.round(p.from * fps), to = Math.round(p.to * fps), on = e.playing && e.part?.from === from && e.part.to === to;
  return <article className="short" aria-labelledby={id}>
    <button type="button" className={`poster ${on ? 'on' : ''}`} aria-label={`${on ? 'Pause' : 'Play'} this part`} title="Play this part of your video" onClick={() => { if (on) e.pause(); else e.playPart(from, to); }}><Bitmap image={poster(p)} /><b><Icon name={on ? 'pause' : 'play'} size={20} /></b><i>{clock(seconds(p))}</i></button>
    <div><h4 id={id}>{name}</h4>
      {job?.state === 'running' ? <Progress job={job} doing="Saving" /> : <div className="row-btns"><button type="button" className="btn small" title="Open this short to change it" onClick={() => edit(p)}><Icon name="pencil" />Edit</button><button type="button" className="btn small" title="Save this short as a video file" onClick={() => void saveAll([p])}><Icon name={job?.made ? 'check' : 'export'} />{job?.made ? 'Saved' : 'Save'}</button></div>}</div>
  </article>;
}
