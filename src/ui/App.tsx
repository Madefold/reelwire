import { useEffect, useRef, useState } from 'react';
import { bring, dragging } from './actions.ts';
import { Connect } from './agent/Connect.tsx';
import { agent } from './agent/link.ts';
import { Ask } from './controls.tsx';
import { ed, useEd } from './editor.ts';
import { Export, Watch } from './Export.tsx';
import { busy } from './exporting.ts';
import { Help } from './help/Help.tsx';
import { Icon } from './icons.tsx';
import { byKeyboard } from './keys.ts';
import { Library } from './Library.tsx';
import { Projects } from './projects/Projects.tsx';
import { Record } from './record/Record.tsx';
import { recorder } from './record/recorder.ts';
import { script } from './script/state.ts';
import { Dock } from './shell/Dock.tsx';
import { TopBar } from './shell/TopBar.tsx';
import { Side } from './Side.tsx';
import { Stage } from './Stage.tsx';
import { clipsIn, onCopy, paste, toCut, trimTo } from './timeline/clips.ts';
import { Timeline } from './timeline/Timeline.tsx';

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'color', 'checkbox'].includes((t as HTMLInputElement).type)));

export function App() {
  const e = useEd(), [over, setOver] = useState(false), [height, setHeight] = useState(() => Number(localStorage.getItem('reelwire.timeline'))), depth = useRef(0);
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
      else if (c === 'm') { ed.setMagnet(!ed.magnet); ed.toast(ed.magnet ? 'The main track closes its gaps again.' : 'The main track now keeps gaps. Press M to switch back.'); } else if (c === 'n') { ed.set({ snap: !ed.snap }); ed.toast(ed.snap ? 'Clips snap to edges again.' : 'Clips no longer snap to edges. Press N to switch back.'); } else if (c === 'z' && k.shiftKey) zoom('fit'); else if (c === '+' || c === '=') zoom('in'); else if (c === '-') zoom('out'); else if (c === 'escape') ed.select([]); else if (c === '/') document.getElementById('prompt')?.focus(); else if (c === '?') ed.set({ dialog: 'help' }); else if (c === 'r') ed.set({ dialog: 'record' }); else if (c === 'f') document.querySelector<HTMLButtonElement>('.transport [aria-label="Full screen"]')?.click(); else hit = false;
      if (hit) k.preventDefault();
    };
    const open = () => !!document.querySelector('dialog[open]');
    const copied = (p: ClipboardEvent) => { if (!open() && !typing(p.target)) onCopy(p); };
    const pasted = (p: ClipboardEvent) => { if (open() || typing(p.target)) return; const f = [...(p.clipboardData?.files ?? [])], clips = clipsIn(p); if (clips) { p.preventDefault(); void paste(clips).catch((e: Error) => ed.toast(e.message, true)); } else if (f.length) bring(f); };
    const leave = () => { void ed.save(); }, seen = () => { if (document.visibilityState === 'hidden') void ed.save(); else agent.focus(); }, dropped = () => { depth.current = 0; setOver(false); };
    const closing = (b: BeforeUnloadEvent) => { if (busy() || recorder.busy) b.preventDefault(); };
    addEventListener('keydown', key); addEventListener('copy', copied); addEventListener('cut', copied); addEventListener('paste', pasted); addEventListener('pagehide', leave); addEventListener('beforeunload', closing); document.addEventListener('visibilitychange', seen); addEventListener('focus', seen); addEventListener('reelwire:dropped', dropped);
    return () => { removeEventListener('keydown', key); removeEventListener('copy', copied); removeEventListener('cut', copied); removeEventListener('paste', pasted); removeEventListener('pagehide', leave); removeEventListener('beforeunload', closing); document.removeEventListener('visibilitychange', seen); removeEventListener('focus', seen); removeEventListener('reelwire:dropped', dropped); };
  }, []);
  const files = (d: React.DragEvent) => !dragging.item && d.dataTransfer.types.includes('Files');
  // How high the timeline is: 0 leaves it to the style sheet, which also keeps a dragged one inside the window.
  const tall = (h: number) => { setHeight(h); if (h) localStorage.setItem('reelwire.timeline', String(h)); else localStorage.removeItem('reelwire.timeline'); }, reach = (h: number) => Math.round(Math.max(170, Math.min(innerHeight - 330, h))), shown = (bar: Element) => (bar.nextElementSibling as HTMLElement).offsetHeight;
  const resize = (ev: React.PointerEvent) => { ev.preventDefault(); const y = ev.clientY, h = shown(ev.currentTarget), m = (q: PointerEvent) => { if (q.clientY !== y) tall(reach(h + y - q.clientY)); }, up = () => { removeEventListener('pointermove', m); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); }; addEventListener('pointermove', m); addEventListener('pointerup', up); addEventListener('pointercancel', up); };
  const step = (k: React.KeyboardEvent) => { const by = { ArrowUp: 24, ArrowDown: -24 }[k.key]; if (!by) return; k.preventDefault(); k.stopPropagation(); tall(reach(shown(k.currentTarget) + by)); };
  return (
    <div className="app" data-lib={e.lib} data-panel={e.panel ?? ''} style={height ? { '--drag': `${height}px` } as React.CSSProperties : undefined} onDragEnter={d => { if (files(d)) { depth.current++; setOver(true); } }} onDragLeave={d => { if (files(d) && --depth.current <= 0) { depth.current = 0; setOver(false); } }} onDragOver={d => { if (files(d)) d.preventDefault(); }}
      onDrop={d => { if (!files(d)) return; d.preventDefault(); depth.current = 0; setOver(false); bring([...d.dataTransfer.files]); }}>
      <TopBar /><Library /><Stage /><Side />
      <div className="divider" role="separator" aria-orientation="horizontal" aria-label="Timeline height" aria-valuenow={Math.round(Math.min(height || 292, innerHeight - 330) / innerHeight * 100)} tabIndex={0} onPointerDown={resize} onKeyDown={step} onDoubleClick={() => tall(0)} title="Drag to resize the timeline, double-click to reset it" /><Timeline /><Dock />
      {over && <div className="dropping"><b>Drop to import</b><span>Drop on the timeline to place it there</span></div>}
      <div className="toasts" role="status">{e.toasts.map(t => <div key={t.id} className={t.bad ? 'bad' : ''}><span>{t.text}</span>{t.action && <button type="button" className="act" onClick={() => { t.action!.run(); e.dismiss(t.id); }}>{t.action.label}</button>}<button type="button" aria-label="Dismiss" onClick={() => e.dismiss(t.id)}><Icon name="close" size={13} /></button></div>)}</div>
      {e.dialog === 'projects' && <Projects />}{e.dialog === 'export' && <Export />}{e.dialog === 'watch' && <Watch />}{(e.dialog === 'record' || recorder.busy) && <Record />}{e.dialog === 'connect' && <Connect />}{(e.dialog === 'help' || e.dialog === 'keys') && <Help />}{e.question && <Ask key={e.question.title} q={e.question} />}
    </div>
  );
}
