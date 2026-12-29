import { useEffect, useState } from 'react';
import { NAMES, agent } from '../agent/link.ts';
import { IconButton } from '../controls.tsx';
import { deviceSave, useEd } from '../editor.ts';
import { lastExport } from '../exporting.ts';
import { Icon } from '../icons.tsx';
import { MenuButton } from '../pop.tsx';
import { back } from '../shorts/shorts.ts';
import { useSource } from '../shorts/Shorts.tsx';
import { flip, theme } from './theme.ts';

export function TopBar() {
  const e = useEd(), on = agent.state === 'on', n = agent.agents.length, h = e.history, last = lastExport(), job = last?.state === 'running' ? last : undefined, other = theme() === 'dark' ? 'light' : 'dark';
  const help = { label: 'Help', icon: 'help', run: () => e.set({ dialog: 'help' }) }, look = { label: other === 'dark' ? 'Dark mode' : 'Light mode', icon: other === 'dark' ? 'moon' : 'sun', run: flip };
  return (
    <header className="top">
      <span className="brand"><img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width="22" height="22" />Reelwire</span>
      <Path />
      <span className="grow" />
      <IconButton icon="undo" label={h.past.length ? `Undo: ${h.past.at(-1)!.label}` : 'Undo'} keys="Ctrl+Z" disabled={!h.past.length} onClick={() => e.undo()} /><IconButton icon="redo" label={h.future.length ? `Redo: ${h.future.at(-1)!.label}` : 'Redo'} keys="Ctrl+Shift+Z" disabled={!h.future.length} onClick={() => e.redo()} />
      <span className="if-wide"><IconButton icon="help" label="Help" keys="?" onClick={help.run} /><IconButton icon={look.icon} label={look.label} onClick={flip} />
        {!deviceSave() && <button type="button" className={`status ${on ? (agent.run || n || agent.working ? 'live' : 'ready') : 'off'}`} onClick={() => e.set({ dialog: 'connect' })}><i />{!on ? 'Connect agents' : agent.run ? `${NAMES[agent.provider]} is working` : n ? `${agent.agents[0].name} connected` : agent.providers?.[agent.provider].installed ? `${NAMES[agent.provider]} ready` : 'Connect agents'}</button>}</span>
      <span className="if-phone"><MenuButton icon="more" label="Help and settings" items={() => deviceSave() ? [help, look] : [help, look, { label: 'Connect agents', icon: 'spark', run: () => e.set({ dialog: 'connect' }) }]} /></span>
      <button type="button" className="btn primary" disabled={!e.length} onClick={() => e.set({ dialog: 'export' })}><Icon name="export" />{job ? `${Math.round(job.done * 100)}%` : 'Export'}</button>
    </header>
  );
}
/** Where this project belongs, and its name. */
function Path() {
  const e = useEd(), [name, set] = useState(e.project.name), source = useSource();
  useEffect(() => set(e.project.name), [e.project.name]);
  return <nav className="path" aria-label="Project"><button type="button" aria-label="Projects" title="All your projects" onClick={() => e.set({ dialog: 'projects' })}><Icon name="folder" /><span>Projects</span></button><i>/</i>
    {source && <><button type="button" className="of" aria-label={`Back to ${source.name}`} title={`Back to ${source.name}`} onClick={() => void back()}><Icon name="back" /><span>{source.name}</span></button><i>/</i></>}
    <input aria-label="Project name" value={name} size={Math.max(8, Math.min(34, name.length))} onChange={x => set(x.target.value)} onBlur={() => { if (name.trim() && name !== e.project.name) e.do([{ op: 'setProject', name: name.trim() }], 'Rename project'); else set(e.project.name); }} onKeyDown={x => { if (x.key === 'Enter') x.currentTarget.blur(); }} /></nav>;
}
