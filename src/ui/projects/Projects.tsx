import { useEffect, useId, useState } from 'react';
import { SUFFIX } from '../../core/backup.ts';
import { projectFrames } from '../../core/types.ts';
import { chooseFiles } from '../actions.ts';
import { Bitmap, Modal, Progress } from '../controls.tsx';
import { useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { MenuButton } from '../pop.tsx';
import * as store from '../storage.ts';
import { openBackup, opening, saveBackup } from './backup.ts';
import { draw, duplicate, picture, remove } from './projects.ts';

const clock = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`, gigabytes = (b: number) => (b < 1e9 ? `${Math.max(1, Math.round(b / 1e6))} MB` : `${(b / 1e9).toFixed(1)} GB`);

/** Every project that is saved in this browser. */
export function Projects() {
  const e = useEd(), [list, set] = useState<store.Saved[]>([]), [used, setUsed] = useState(0), [q, ask] = useState(''), [said, say] = useState(''), job = opening(), close = () => { if (job && job.state !== 'running') job.seen = true; e.set({ dialog: null }); };
  const load = async () => { const all = await store.listProjects(); set(all); void draw(all); setUsed((await navigator.storage?.estimate?.())?.usage ?? 0); }; useEffect(() => { void e.save().then(load); }, [e.project.id]);
  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), shown = list.filter(s => plain(s.name).includes(plain(q.trim())));
  return <Modal title="Projects" onClose={close} className="projects">
    {job?.state === 'running' ? <Progress job={job} doing="Opening the backup" /> : <div className="bar">
      <button type="button" className="btn primary" onClick={() => { close(); void e.create(); }}><Icon name="plus" />New project</button><button type="button" className="btn" onClick={() => void chooseFiles(SUFFIX, false).then(([f]) => { if (f) openBackup(f); })}><Icon name="folder" />Open a backup</button><span className="grow" />
      {list.length > 8 && <input type="text" aria-label="Search projects" placeholder="Search" value={q} onChange={x => ask(x.target.value)} />}</div>}
    {job?.state === 'failed' && <p className="error" role="alert">{job.result}</p>}
    {list.length > 0 && <ul>{shown.map(s => <Tile key={s.id} s={s} on={s.id === e.project.id} open={() => { close(); if (s.id !== e.project.id) void e.open(s.project); }} items={() => [
      { label: 'Duplicate', icon: 'copy', run: () => void duplicate(s).then(load).then(() => say(`${s.name} was duplicated`)) }, { label: 'Save a backup', icon: 'export', run: () => void saveBackup(s.project) }, null,
      { label: 'Delete', icon: 'trash', bad: true, run: () => void remove(s).then(yes => { if (yes) { say(`${s.name} was deleted`); void load(); } }) }]} />)}</ul>}
    {list.length > 0 && !shown.length && <p className="note">Nothing found</p>}
    <p className="note">Projects save by themselves in this browser{used > 0 && ` and take ${gigabytes(used)}`}. Clearing its data deletes them, so save a backup of what matters.</p><p className="sr" role="status">{said}</p>
  </Modal>;
}

function Tile({ s, on, open, items }: { s: store.Saved; on: boolean; open: () => void; items: Parameters<typeof MenuButton>[0]['items'] }) {
  const id = useId(), { project: p } = s, image = picture(s), long = projectFrames(p) / p.fps;
  return <li className={on ? 'on' : ''} aria-labelledby={id}>
    <button type="button" className="shot" aria-label={on ? `Go on with ${s.name}` : `Open ${s.name}`} aria-current={on || undefined} onClick={open}>{image ? <Bitmap image={image} /> : <Icon name={p.short ? 'shorts' : 'media'} size={22} />}{long > 0 && <i>{clock(long)}</i>}</button>
    <div><h4 id={id} title={s.name}>{s.name}</h4><small>{on ? 'Open now' : new Date(s.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(new Date(s.updated).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })}{p.short && ', short'}</small></div>
    <MenuButton label={`More for ${s.name}`} title="More" icon="more" items={items} />
  </li>;
}
