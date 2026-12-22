import { useEffect, useRef, useState } from 'react';
import type { ExportOptions, ExportResult } from '../engine/export.ts';
import { dragging } from './actions.ts';
import { HOSTED, NAMES, agent } from './agent.ts';
import { Copy, IconButton, Menu, Modal, Segments, Select, Toggle } from './controls.tsx';
import { ed, saveAs, useEd } from './editor.ts';
import { Icon } from './icons.tsx';
import { Library } from './Library.tsx';
import { Side } from './Side.tsx';
import { Stage } from './Stage.tsx';
import * as store from './storage.ts';
import { Timeline } from './Timeline.tsx';

const START = import.meta.env.VITE_START_COMMAND ?? 'npm start';
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'color', 'checkbox'].includes((t as HTMLInputElement).type)));

export function App() {
  const e = useEd(), [over, setOver] = useState(false), [height, setHeight] = useState(() => Number(localStorage.getItem('reelwire.timeline')) || 292), depth = useRef(0);
  useEffect(() => {
    const zoom = (d: string) => dispatchEvent(new CustomEvent('reelwire:zoom', { detail: d }));
    const key = (k: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return; const mod = k.ctrlKey || k.metaKey, c = k.key.toLowerCase(); if (typing(k.target)) return; const range = k.target instanceof HTMLInputElement && k.target.type === 'range'; let hit = true;
      if (mod && c === 'z') { if (k.shiftKey) ed.redo(); else ed.undo(); } else if (mod && c === 'y') ed.redo(); else if (mod && c === 'd') ed.duplicate(ed.selection); else if (mod && c === 'a') ed.select(ed.project.tracks.flatMap(t => t.clips.map(x => x.id))); else if (mod && c === 'e') ed.set({ dialog: 'export' }); else if (mod || k.altKey) hit = false;
      else if (k.key === ' ') { if (!k.repeat) ed.toggle(); } else if (c === 's') ed.split(); else if (c === 'delete' || c === 'backspace') ed.remove(k.shiftKey); else if (range) hit = false;
      else if (c === 'arrowleft') ed.seek(ed.frame - (k.shiftKey ? Math.round(ed.project.fps) : 1)); else if (c === 'arrowright') ed.seek(ed.frame + (k.shiftKey ? Math.round(ed.project.fps) : 1)); else if (c === 'home') ed.seek(0); else if (c === 'end') ed.seek(ed.length - 1);
      else if (c === 'm') { ed.set({ magnet: !ed.magnet }); ed.toast(ed.magnet ? 'The main track closes its gaps again.' : 'The main track now keeps gaps. Press M to switch back.'); } else if (c === 'n') { ed.set({ snap: !ed.snap }); ed.toast(ed.snap ? 'Clips snap to edges again.' : 'Clips no longer snap to edges. Press N to switch back.'); } else if (c === 'z' && k.shiftKey) zoom('fit'); else if (c === '+' || c === '=') zoom('in'); else if (c === '-') zoom('out'); else if (c === 'escape') ed.select([]); else if (c === '/') document.getElementById('prompt')?.focus(); else if (c === '?') ed.set({ dialog: 'keys' }); else if (c === 'f') document.querySelector<HTMLButtonElement>('.transport .right .ib')?.click(); else hit = false;
      if (hit) k.preventDefault();
    };
    const paste = (p: ClipboardEvent) => { const f = [...(p.clipboardData?.files ?? [])]; if (f.length && !typing(p.target)) void ed.addFiles(f.map(x => ({ name: x.name, file: x }))); };
    const leave = () => { void ed.save(); }, seen = () => { if (document.visibilityState === 'hidden') void ed.save(); else agent.focus(); }, dropped = () => { depth.current = 0; setOver(false); };
    addEventListener('keydown', key); addEventListener('paste', paste); addEventListener('pagehide', leave); document.addEventListener('visibilitychange', seen); addEventListener('focus', seen); addEventListener('reelwire:dropped', dropped);
    return () => { removeEventListener('keydown', key); removeEventListener('paste', paste); removeEventListener('pagehide', leave); document.removeEventListener('visibilitychange', seen); removeEventListener('focus', seen); removeEventListener('reelwire:dropped', dropped); };
  }, []);
  const files = (d: React.DragEvent) => !dragging.item && d.dataTransfer.types.includes('Files');
  const resize = (ev: React.PointerEvent) => { ev.preventDefault(); const y = ev.clientY, h = height; let now = h; const m = (q: PointerEvent) => { now = Math.max(170, Math.min(innerHeight - 330, h + y - q.clientY)); setHeight(now); }, up = () => { removeEventListener('pointermove', m); removeEventListener('pointerup', up); localStorage.setItem('reelwire.timeline', String(now)); }; addEventListener('pointermove', m); addEventListener('pointerup', up); };
  return (
    <div className="app" style={{ '--tl': `${height}px` } as React.CSSProperties} onDragEnter={d => { if (files(d)) { depth.current++; setOver(true); } }} onDragLeave={d => { if (files(d) && --depth.current <= 0) { depth.current = 0; setOver(false); } }} onDragOver={d => { if (files(d)) d.preventDefault(); }}
      onDrop={d => { if (!files(d)) return; d.preventDefault(); depth.current = 0; setOver(false); void ed.addFiles([...d.dataTransfer.files].map(f => ({ name: f.name, file: f }))); }}>
      <TopBar /><Library /><Stage /><Side />
      <div className="divider" onPointerDown={resize} title="Drag to resize the timeline" /><Timeline />
      {over && <div className="dropping"><b>Drop to import</b><span>Drop on the timeline to place it there</span></div>}
      <div className="toasts" role="status">{e.toasts.map(t => <div key={t.id} className={t.bad ? 'bad' : ''}><span>{t.text}</span>{t.action && <button type="button" className="act" onClick={() => { t.action!.run(); e.dismiss(t.id); }}>{t.action.label}</button>}<button type="button" aria-label="Dismiss" onClick={() => e.dismiss(t.id)}><Icon name="close" size={13} /></button></div>)}</div>
      {e.dialog === 'export' && <Export />}{e.dialog === 'connect' && <Connect />}{e.dialog === 'keys' && <Keys />}
    </div>
  );
}

function TopBar() {
  const e = useEd(), on = agent.state === 'on', n = agent.agents.length, h = e.history, job = [...e.jobs.values()].find(j => j.kind === 'export' && j.state === 'running');
  return (
    <header className="top">
      <span className="brand"><img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width="25" height="25" />Kynelume</span>
      <ProjectMenu />
      <span className="grow" />
      <IconButton icon="undo" label={h.past.length ? `Undo: ${h.past.at(-1)!.label}` : 'Undo'} keys="Ctrl+Z" disabled={!h.past.length} onClick={() => e.undo()} /><IconButton icon="redo" label={h.future.length ? `Redo: ${h.future.at(-1)!.label}` : 'Redo'} keys="Ctrl+Shift+Z" disabled={!h.future.length} onClick={() => e.redo()} />
      <button type="button" className={`status ${on ? (agent.run || n || agent.working ? 'live' : 'ready') : 'off'}`} onClick={() => e.set({ dialog: 'connect' })}><i />{!on ? 'Connect agents' : agent.run ? `${NAMES[agent.provider]} is working` : n ? `${agent.agents[0].name} connected` : agent.providers?.[agent.provider].installed ? `${NAMES[agent.provider]} ready` : 'Connect agents'}</button>
      <button type="button" className="btn primary" disabled={!e.length} onClick={() => e.set({ dialog: 'export' })}><Icon name="export" />{job ? `${Math.round(job.done * 100)}%` : 'Export'}</button>
    </header>
  );
}
function ProjectMenu() {
  const e = useEd(), [name, set] = useState(e.project.name), [list, setList] = useState<store.Saved[]>([]);
  useEffect(() => set(e.project.name), [e.project.name]);
  return <div className="project"><input aria-label="Project name" value={name} size={Math.max(8, Math.min(34, name.length))} onChange={x => set(x.target.value)} onBlur={() => { if (name.trim() && name !== e.project.name) e.do([{ op: 'setProject', name: name.trim() }], 'Rename project'); else set(e.project.name); }} onKeyDown={x => { if (x.key === 'Enter') x.currentTarget.blur(); }} />
    <Menu label={<span className="sr">Projects</span>}>{close => <Projects close={close} list={list} load={() => void store.listProjects().then(setList)} />}</Menu></div>;
}
function Projects({ close, list, load }: { close: () => void; list: store.Saved[]; load: () => void }) {
  const e = useEd(); useEffect(() => { void e.save().then(load); }, []);
  return <><button type="button" onClick={() => { close(); void e.create(); }}><Icon name="plus" />New project</button><hr />{list.map(s => <div className="saved" key={s.id}><button type="button" className={s.id === e.project.id ? 'on' : ''} onClick={() => { close(); if (s.id !== e.project.id) void e.save().then(() => e.load(s.project)); }}><span>{s.name}</span><em>{new Date(s.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</em></button>{s.id !== e.project.id && <IconButton icon="trash" label={`Delete ${s.name}`} onClick={() => { if (confirm(`Delete "${s.name}"? This cannot be undone. Your original video files are not touched.`)) void store.removeProject(s.id).then(() => store.sweepMedia(ed.project.media.map(m => m.id))).then(load); }} />}</div>)}{!list.length && <p className="note">Projects save by themselves in this browser.</p>}</>;
}

function Export() {
  const e = useEd(), p = e.project, short = Math.min(p.width, p.height), sizes = [...new Set([short, 2160, 1440, 1080, 720, 480])].filter(h => h <= Math.max(short, 1080)).sort((a, b) => b - a);
  const [o, set] = useState({ format: 'mp4' as 'mp4' | 'webm', height: String(short), quality: 'good' as NonNullable<ExportOptions['quality']>, audio: true }), job = [...e.jobs.values()].findLast(j => j.kind === 'export'), [mine, setMine] = useState<number | null>(job?.state === 'running' ? job.id : null), j = mine ? e.jobs.get(mine) : undefined, [res, setRes] = useState<{ r: ExportResult; url: string; name: string } | null>(null), t0 = useRef(Date.now());
  useEffect(() => () => { if (res) URL.revokeObjectURL(res.url); }, [res]);
  const own = p.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'video', name = `${own}${p.media.some(m => m.name.replace(/\.[^.]+$/, '') === own) ? ' edited' : ''}.${o.format}`, start = () => { t0.current = Date.now(); setRes(null); const x = e.export({ format: o.format, height: Number(o.height), quality: o.quality, audio: o.audio }, async (f, r) => { saveAs(f, name); setRes({ r, name, url: URL.createObjectURL(f) }); return `Saved ${name}`; }); setMine(x.id); }, left = j && j.done > 0.03 ? Math.ceil(((Date.now() - t0.current) / 1000 / j.done) * (1 - j.done)) : null;
  return (
    <Modal title="Export" onClose={() => e.set({ dialog: null })}>
      {j?.state === 'running' ? <div className="exporting"><div className="progress big" role="status"><i style={{ width: `${j.done * 100}%` }} /><span>{j.note ?? `${Math.round(j.done * 100)}%`}{left !== null && left > 1 ? `, about ${left > 90 ? `${Math.round(left / 60)} min` : `${left} s`} left` : ''}</span></div><p className="note">You can close this and keep editing. The export uses the video as it was when you started.</p><button type="button" className="btn" onClick={() => { j.cancel?.(); setMine(null); }}>Cancel export</button></div>
        : res ? <div className="exported"><video src={res.url} controls /><p><b>{res.name}</b> is in your downloads. {res.r.width} x {res.r.height}, {(res.r.bytes / 1e6).toFixed(1)} MB, made in {res.r.took.toFixed(0)} s.</p><div className="row-btns"><button type="button" className="btn" onClick={() => { setRes(null); setMine(null); }}>Export again</button></div></div>
        : <><div className="field"><label>Format</label><Segments label="Format" value={o.format} options={[{ id: 'mp4', name: 'MP4' }, { id: 'webm', name: 'WebM' }]} onChange={format => set({ ...o, format })} /></div>
          <Select label="Size" value={o.height} options={sizes.map(h => { const k = h / short, w2 = (n: number) => Math.round((n * k) / 2) * 2; return { id: String(h), name: `${h}p  (${w2(p.width)} x ${w2(p.height)})${h === short ? ', same as your video' : ''}` }; })} onChange={height => set({ ...o, height })} />
          <div className="field"><label>Quality</label><Segments label="Quality" value={o.quality} options={[{ id: 'draft', name: 'Small file' }, { id: 'good', name: 'Good' }, { id: 'best', name: 'Best' }]} onChange={quality => set({ ...o, quality })} /></div>
          <div className="field"><label>Sound</label><Toggle label="Sound" on={o.audio} onChange={audio => set({ ...o, audio })} /></div>
          {j?.state === 'failed' && j.result !== 'Cancelled' && <p className="error">{j.result}</p>}
          <button type="button" className="btn primary wide" onClick={start}>Export {name}</button><p className="note">Made on this computer. Nothing is uploaded.</p></>}
    </Modal>
  );
}

/** A hosted page has to be let in from the visitor's side, by them starting Reelwire for this address. */
function Remote() {
  const [asked, ask] = useState(false);
  return <><p>Editing works here without any setup. To let Claude Code or Codex edit too, start the Reelwire bridge on the computer where they are installed.</p>
    <h3>1. In the reelwire folder, run</h3><Copy text={`${START} -- --site ${location.origin}${location.pathname}`} /><p>Only do this for a site you trust: it will be able to use your Claude Code and Codex.</p>
    <h3>2. Connect this page</h3><p>If Chrome asks to let this site reach apps on this device, choose Allow.</p>
    <button type="button" className="btn" onClick={() => { ask(true); agent.connect(); }}>Connect to this computer</button>{asked && <p className="waiting"><i />Waiting for the Reelwire bridge. This page connects by itself.</p>}</>;
}
function Connect() {
  const e = useEd(), on = agent.state === 'on', cmd = agent.command.map(s => (/[^\w@%+=:,./-]/.test(s) ? `'${s}'` : s)).join(' ');
  return (
    <Modal title="Work with an agent" onClose={() => e.set({ dialog: null })} wide>
      {!on && HOSTED ? <Remote /> : !on ? <><p>Agents connect to Kynelume through the local Reelwire bridge. In the reelwire folder, run this and open the address it prints:</p><Copy text={START} /><p className="waiting"><i />Waiting for the Reelwire bridge. This page connects by itself.</p></>
        : <><p className="linked"><Icon name="check" />The Reelwire bridge is running on this computer. {agent.providers && (agent.providers.claude.installed || agent.providers.codex.installed) ? 'You can already ask for edits in the Agent panel on the right.' : ''}</p>
          <h3>Use it from your own terminal too</h3><p>Add the Reelwire integration once, then any new session can open this editor and work in it.</p>
          <div className="providers">{(['claude', 'codex'] as const).map(k => { const i = agent.providers?.[k]; return <div key={k}><h4>{NAMES[k]}</h4>{!i?.installed ? <p>Not installed on this computer. <a href={k === 'claude' ? 'https://code.claude.com/docs/en/setup' : 'https://developers.openai.com/codex/cli'} target="_blank" rel="noreferrer">How to install it</a></p> : i.added ? <p className="linked"><Icon name="check" />Added. Start a new session to use it.</p> : <button type="button" className="btn" disabled={agent.adding === k} onClick={() => agent.add(k)}>{agent.adding === k ? 'Adding' : `Add to ${NAMES[k]}`}</button>}<details><summary>Or run it yourself</summary><Copy text={k === 'claude' ? `claude mcp add --scope user reelwire -- ${cmd}` : `codex mcp add reelwire -- ${cmd}`} /></details></div>; })}</div>
          <h3>Then try</h3><Copy text="Use Reelwire to open the editor, import the newest video from ~/Videos and cut the silent parts" />
          {agent.agents.length > 0 && <p className="linked"><Icon name="check" />Connected now: {agent.agents.map(a => a.name).join(', ')}</p>}</>}
    </Modal>
  );
}
const KEYS: [string, string][] = [['Space', 'Play or pause'], ['Left, Right', 'One frame'], ['Shift + Left, Right', 'One second'], ['Home, End', 'Start or end'], ['S', 'Split at the orange line'], ['Delete', 'Delete the selected clips'], ['Shift + Delete', 'Delete and leave a gap'], ['Ctrl + D', 'Duplicate'], ['Ctrl + A', 'Select everything'], ['Ctrl + Z, Ctrl + Shift + Z', 'Undo, redo'], ['M', 'Main track closes its gaps'], ['N', 'Snap to edges'], ['+, -, Shift + Z', 'Zoom in, out, fit'], ['Ctrl + wheel', 'Zoom at the pointer'], ['Alt while dragging', 'Do not snap'], ['F', 'Full screen'], ['/', 'Write to Claude Code or Codex'], ['Ctrl + E', 'Export']];
function Keys() { const e = useEd(); return <Modal title="Keys" onClose={() => e.set({ dialog: null })} wide><dl className="shortcuts all">{KEYS.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Modal>; }
