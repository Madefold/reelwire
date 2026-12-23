import { useEffect, useRef, useState } from 'react';
import { dragging } from './actions.ts';
import { HOSTED, NAMES, agent } from './agent/link.ts';
import { Ask, Copy, IconButton, Menu, Modal } from './controls.tsx';
import { ed, useEd } from './editor.ts';
import { Export, Watch } from './Export.tsx';
import { busy, lastExport } from './exporting.ts';
import { Icon } from './icons.tsx';
import { byKeyboard, nice } from './keys.ts';
import { Library } from './Library.tsx';
import { Record } from './record/Record.tsx';
import { recorder } from './record/recorder.ts';
import { script } from './script/state.ts';
import { back } from './shorts/shorts.ts';
import { useSource } from './shorts/Shorts.tsx';
import { Side } from './Side.tsx';
import { Stage } from './Stage.tsx';
import * as store from './storage.ts';
import { clipsIn, onCopy, paste, toCut, trimTo } from './timeline/clips.ts';
import { Timeline } from './timeline/Timeline.tsx';

const START = import.meta.env.VITE_START_COMMAND ?? 'npm start';
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'color', 'checkbox'].includes((t as HTMLInputElement).type)));

export function App() {
  const e = useEd(), [over, setOver] = useState(false), [height, setHeight] = useState(() => Number(localStorage.getItem('reelwire.timeline')) || 292), depth = useRef(0);
  useEffect(() => {
    const zoom = (d: string) => dispatchEvent(new CustomEvent('reelwire:zoom', { detail: d }));
    const key = (k: KeyboardEvent) => {
      if (document.querySelector('dialog[open], .pop')) return; const t = k.target, mod = k.ctrlKey || k.metaKey, c = k.key.toLowerCase(); if (typing(t)) return;
      const range = t instanceof HTMLInputElement && t.type === 'range', fps = Math.round(ed.project.fps); let hit = true;
      // Someone who moves with Tab expects Space to press the button they are on.
      if (k.key === ' ' && byKeyboard && t instanceof Element && t.closest('button, a, summary, [role=button], [role=slider], input')) return;
      if (mod && c === 'z') { if (k.shiftKey) ed.redo(); else ed.undo(); } else if (mod && c === 'y') ed.redo(); else if (mod && c === 'd') ed.duplicate(ed.selection); else if (mod && c === 'a') ed.select(ed.project.tracks.flatMap(t => t.clips.map(x => x.id))); else if (mod && c === 'e') ed.set({ dialog: 'export' }); else if (mod || k.altKey) hit = false;
      else if (k.key === ' ' || c === 'k') { if (!k.repeat) ed.toggle(); } else if (c === 's') ed.split(); else if (c === 'q') trimTo('start'); else if (c === 'w') trimTo('end'); else if (c === 'delete' || c === 'backspace') { if (!ed.selection.length && ed.lib === 'script' && script.runs.length && !script.tidy) script.remove(); else ed.remove(k.shiftKey); } else if (range) hit = false;
      else if (c === 'arrowleft') ed.seek(ed.frame - (k.shiftKey ? fps : 1)); else if (c === 'arrowright') ed.seek(ed.frame + (k.shiftKey ? fps : 1)); else if (c === 'arrowup') toCut(-1); else if (c === 'arrowdown') toCut(1); else if (c === 'j') ed.seek(ed.frame - fps * 5); else if (c === 'l') ed.seek(ed.frame + fps * 5); else if (c === 'home') ed.seek(0); else if (c === 'end') ed.seek(ed.length - 1);
      else if (c === 'm') { ed.setMagnet(!ed.magnet); ed.toast(ed.magnet ? 'The main track closes its gaps again.' : 'The main track now keeps gaps. Press M to switch back.'); } else if (c === 'n') { ed.set({ snap: !ed.snap }); ed.toast(ed.snap ? 'Clips snap to edges again.' : 'Clips no longer snap to edges. Press N to switch back.'); } else if (c === 'z' && k.shiftKey) zoom('fit'); else if (c === '+' || c === '=') zoom('in'); else if (c === '-') zoom('out'); else if (c === 'escape') ed.select([]); else if (c === '/') document.getElementById('prompt')?.focus(); else if (c === '?') ed.set({ dialog: 'keys' }); else if (c === 'r') ed.set({ dialog: 'record' }); else if (c === 'f') document.querySelector<HTMLButtonElement>('.transport .right .ib')?.click(); else hit = false;
      if (hit) k.preventDefault();
    };
    const open = () => !!document.querySelector('dialog[open]');
    const copied = (p: ClipboardEvent) => { if (!open() && !typing(p.target)) onCopy(p); };
    const pasted = (p: ClipboardEvent) => { if (open() || typing(p.target)) return; const f = [...(p.clipboardData?.files ?? [])], clips = clipsIn(p); if (clips) { p.preventDefault(); void paste(clips).catch((e: Error) => ed.toast(e.message, true)); } else if (f.length) void ed.addFiles(f.map(x => ({ name: x.name, file: x }))); };
    const leave = () => { void ed.save(); }, seen = () => { if (document.visibilityState === 'hidden') void ed.save(); else agent.focus(); }, dropped = () => { depth.current = 0; setOver(false); };
    const closing = (b: BeforeUnloadEvent) => { if (busy() || recorder.busy) b.preventDefault(); };
    addEventListener('keydown', key); addEventListener('copy', copied); addEventListener('cut', copied); addEventListener('paste', pasted); addEventListener('pagehide', leave); addEventListener('beforeunload', closing); document.addEventListener('visibilitychange', seen); addEventListener('focus', seen); addEventListener('reelwire:dropped', dropped);
    return () => { removeEventListener('keydown', key); removeEventListener('copy', copied); removeEventListener('cut', copied); removeEventListener('paste', pasted); removeEventListener('pagehide', leave); removeEventListener('beforeunload', closing); document.removeEventListener('visibilitychange', seen); removeEventListener('focus', seen); removeEventListener('reelwire:dropped', dropped); };
  }, []);
  const files = (d: React.DragEvent) => !dragging.item && d.dataTransfer.types.includes('Files');
  const resize = (ev: React.PointerEvent) => { ev.preventDefault(); const y = ev.clientY, h = height; let now = h; const m = (q: PointerEvent) => { now = Math.max(170, Math.min(innerHeight - 330, h + y - q.clientY)); setHeight(now); }, up = () => { removeEventListener('pointermove', m); removeEventListener('pointerup', up); localStorage.setItem('reelwire.timeline', String(now)); }; addEventListener('pointermove', m); addEventListener('pointerup', up); };
  return (
    <div className="app" data-lib={e.lib} style={{ '--tl': `${height}px` } as React.CSSProperties} onDragEnter={d => { if (files(d)) { depth.current++; setOver(true); } }} onDragLeave={d => { if (files(d) && --depth.current <= 0) { depth.current = 0; setOver(false); } }} onDragOver={d => { if (files(d)) d.preventDefault(); }}
      onDrop={d => { if (!files(d)) return; d.preventDefault(); depth.current = 0; setOver(false); void ed.addFiles([...d.dataTransfer.files].map(f => ({ name: f.name, file: f }))); }}>
      <TopBar /><Library /><Stage /><Side />
      <div className="divider" onPointerDown={resize} title="Drag to resize the timeline" /><Timeline />
      {over && <div className="dropping"><b>Drop to import</b><span>Drop on the timeline to place it there</span></div>}
      <div className="toasts" role="status">{e.toasts.map(t => <div key={t.id} className={t.bad ? 'bad' : ''}><span>{t.text}</span>{t.action && <button type="button" className="act" onClick={() => { t.action!.run(); e.dismiss(t.id); }}>{t.action.label}</button>}<button type="button" aria-label="Dismiss" onClick={() => e.dismiss(t.id)}><Icon name="close" size={13} /></button></div>)}</div>
      {e.dialog === 'export' && <Export />}{e.dialog === 'watch' && <Watch />}{(e.dialog === 'record' || recorder.busy) && <Record />}{e.dialog === 'connect' && <Connect />}{e.dialog === 'keys' && <Keys />}{e.question && <Ask key={e.question.title} q={e.question} />}
    </div>
  );
}

function TopBar() {
  const e = useEd(), on = agent.state === 'on', n = agent.agents.length, h = e.history, last = lastExport(), job = last?.state === 'running' ? last : undefined;
  return (
    <header className="top">
      <span className="brand"><img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width="22" height="22" />Reelwire</span>
      <ProjectMenu />
      <span className="grow" />
      <IconButton icon="undo" label={h.past.length ? `Undo: ${h.past.at(-1)!.label}` : 'Undo'} keys="Ctrl+Z" disabled={!h.past.length} onClick={() => e.undo()} /><IconButton icon="redo" label={h.future.length ? `Redo: ${h.future.at(-1)!.label}` : 'Redo'} keys="Ctrl+Shift+Z" disabled={!h.future.length} onClick={() => e.redo()} />
      <button type="button" className={`status ${on ? (agent.run || n || agent.working ? 'live' : 'ready') : 'off'}`} onClick={() => e.set({ dialog: 'connect' })}><i />{!on ? 'Connect agents' : agent.run ? `${NAMES[agent.provider]} is working` : n ? `${agent.agents[0].name} connected` : agent.providers?.[agent.provider].installed ? `${NAMES[agent.provider]} ready` : 'Connect agents'}</button>
      <button type="button" className="btn primary" disabled={!e.length} onClick={() => e.set({ dialog: 'export' })}><Icon name="export" />{job ? `${Math.round(job.done * 100)}%` : 'Export'}</button>
    </header>
  );
}
function ProjectMenu() {
  const e = useEd(), [name, set] = useState(e.project.name), [list, setList] = useState<store.Saved[]>([]), source = useSource();
  useEffect(() => set(e.project.name), [e.project.name]);
  return <div className="project">{source && <IconButton icon="back" label={`Back to ${source.name}`} onClick={() => void back()} />}<input aria-label="Project name" value={name} size={Math.max(8, Math.min(34, name.length))} onChange={x => set(x.target.value)} onBlur={() => { if (name.trim() && name !== e.project.name) e.do([{ op: 'setProject', name: name.trim() }], 'Rename project'); else set(e.project.name); }} onKeyDown={x => { if (x.key === 'Enter') x.currentTarget.blur(); }} />
    <Menu label={null} name="Projects">{close => <Projects close={close} list={list} load={() => void store.listProjects().then(setList)} />}</Menu></div>;
}
function Projects({ close, list, load }: { close: () => void; list: store.Saved[]; load: () => void }) {
  const e = useEd(); useEffect(() => { void e.save().then(load); }, []);
  return <><button type="button" onClick={() => { close(); void e.create(); }}><Icon name="plus" />New project</button><hr />{list.map(s => <div className="saved" key={s.id}><button type="button" className={s.id === e.project.id ? 'on' : ''} onClick={() => { close(); if (s.id !== e.project.id) void e.save().then(() => e.load(s.project)); }}>{s.project.short && <Icon name="shorts" />}<span>{s.name}</span><em>{new Date(s.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</em></button>{s.id !== e.project.id && <IconButton icon="trash" label={`Delete ${s.name}`} onClick={() => { close(); void ed.ask({ title: `Delete "${s.name}"?`, text: 'This cannot be undone. Your own video files stay where they are.', action: 'Delete', bad: true }).then(yes => { if (yes) void store.removeProject(s.id).then(() => store.sweepMedia(ed.project.media.map(m => m.id))).then(() => { load(); ed.toast(`"${s.name}" was deleted.`); }); }); }} />}</div>)}{!list.length && <p className="note">Projects save by themselves in this browser.</p>}</>;
}

/** A hosted page has to be let in from the visitor's side, by them starting Reelwire for this address. */
function Remote() {
  const [asked, ask] = useState(false);
  return <><p>Editing works here without any setup. To let Claude Code or Codex edit too, start Reelwire on the computer where they are installed.</p>
    <h3>1. In the Reelwire folder, run</h3><Copy text={`${START} -- --site ${location.origin}${location.pathname}`} /><p>Only do this for a site you trust: it will be able to use your Claude Code and Codex.</p>
    <h3>2. Connect this page</h3><p>If Chrome asks to let this site reach apps on this device, choose Allow.</p>
    <button type="button" className="btn" onClick={() => { ask(true); agent.connect(); }}>Connect to this computer</button>{asked && <p className="waiting"><i />Waiting for Reelwire. This page connects by itself.</p>}</>;
}
function Connect() {
  const e = useEd(), on = agent.state === 'on', cmd = agent.command.map(s => (/[^\w@%+=:,./-]/.test(s) ? `'${s}'` : s)).join(' ');
  return (
    <Modal title="Work with an agent" onClose={() => e.set({ dialog: null })} wide>
      {!on && HOSTED ? <Remote /> : !on ? <><p>Agents reach the editor through Reelwire running on your computer. In the Reelwire folder, run this and open the address it prints:</p><Copy text={START} /><p className="waiting"><i />Waiting for Reelwire. This page connects by itself.</p></>
        : <><p className="linked"><Icon name="check" />Reelwire is running on this computer. {agent.providers && (agent.providers.claude.installed || agent.providers.codex.installed) ? 'You can already ask for edits in the Agent panel on the right.' : ''}</p>
          <h3>Use it from your own terminal too</h3><p>Add Reelwire once, then any new session can open this editor and work in it.</p>
          <div className="providers">{(['claude', 'codex'] as const).map(k => { const i = agent.providers?.[k]; return <div key={k}><h4>{NAMES[k]}</h4>{!i?.installed ? <p>Not installed on this computer. <a href={k === 'claude' ? 'https://code.claude.com/docs/en/setup' : 'https://developers.openai.com/codex/cli'} target="_blank" rel="noreferrer">How to install it</a></p> : i.added ? <p className="linked"><Icon name="check" />Added. Start a new session to use it.</p> : <button type="button" className="btn" disabled={agent.adding === k} onClick={() => agent.add(k)}>{agent.adding === k ? 'Adding' : `Add to ${NAMES[k]}`}</button>}<details><summary>Or run it yourself</summary><Copy text={k === 'claude' ? `claude mcp add --scope user reelwire -- ${cmd}` : `codex mcp add reelwire -- ${cmd}`} /></details></div>; })}</div>
          <h3>Then try</h3><Copy text="Open Reelwire, import the newest video from ~/Videos and cut the silent parts" />
          {agent.agents.length > 0 && <p className="linked"><Icon name="check" />Connected now: {agent.agents.map(a => a.name).join(', ')}</p>}</>}
    </Modal>
  );
}
const KEYS: [string, string][] = [['Space or K', 'Play or pause'], ['J, L', 'Five seconds back or on'], ['Left, Right', 'One frame'], ['Shift + Left, Right', 'One second'], ['Up, Down', 'Previous or next cut'], ['Home, End', 'Start or end'], ['S', 'Split at the orange line'], ['Q, W', 'Cut the start or the end away'], ['Ctrl + C, X, V', 'Copy, cut, paste clips'], ['Delete', 'Delete the selected clips'], ['Shift + Delete', 'Delete and leave a gap'], ['Ctrl + D', 'Duplicate'], ['R', 'Record'], ['Ctrl + A', 'Select everything'], ['Ctrl + Z, Ctrl + Shift + Z', 'Undo, redo'], ['M', 'Main track closes its gaps'], ['N', 'Snap to edges'], ['+, -, Shift + Z', 'Zoom in, out, fit'], ['Ctrl + wheel', 'Zoom at the pointer'], ['Alt while dragging', 'Do not snap'], ['F', 'Full screen'], ['/', 'Write to Claude Code or Codex'], ['Ctrl + E', 'Export']];
function Keys() { const e = useEd(); return <Modal title="Keys" onClose={() => e.set({ dialog: null })} wide><dl className="shortcuts all">{KEYS.map(([k, v]) => <div key={k}><dt>{nice(k)}</dt><dd>{v}</dd></div>)}</dl></Modal>; }
