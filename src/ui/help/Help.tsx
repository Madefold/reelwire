import { useEffect, useState } from 'react';
import { version } from '../../../package.json';
import { Modal, Segments } from '../controls.tsx';
import { deviceSave, useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { nice } from '../keys.ts';
import { TOPICS } from './topics.ts';

const KEYS: [string, string][] = [['Space or K', 'Play or pause'], ['J, L', 'Five seconds back or on'], ['Left, Right', 'One frame'], ['Shift + Left, Right', 'One second'], ['Up, Down', 'Previous or next cut'], ['Home, End', 'Start or end'], ['S', 'Split at the orange line'], ['Q, W', 'Cut the start or the end away'], ['Ctrl + C, X, V', 'Copy, cut, paste clips'], ['Delete', 'Delete the selected clips'], ['Shift + Delete', 'Delete and leave a gap'], ['Ctrl + D', 'Duplicate'], ['R', 'Record'], ['Ctrl + A', 'Select everything'], ['Ctrl + Z, Ctrl + Shift + Z', 'Undo, redo'], ['M', 'Main track closes its gaps'], ['N', 'Snap to edges'], ['+, -, Shift + Z', 'Zoom in, out, fit'], ['Ctrl + wheel', 'Zoom at the pointer'], ['Alt while dragging', 'Do not snap'], ['F', 'Full screen'], ['/', 'Write to Claude Code or Codex'], ['Ctrl + E', 'Export'], ['?', 'Help']];
/** Whoever comes back finds the steps they were reading. */
let last = 'start';

export function Help() {
  const e = useEd(), [open, show] = useState(last), keys = e.dialog === 'keys', close = () => e.set({ dialog: null }), turn = (id: string) => { last = id; show(id); };
  // The steps of the last ones would open out of sight.
  useEffect(() => { document.getElementById(`help-${open}`)?.parentElement?.scrollIntoView({ block: 'nearest' }); }, [open]);
  return (
    <Modal title="Help" onClose={close} wide className="help">
      <div className="if-keys"><Segments label="Help about" value={keys ? 'keys' : 'help'} options={[{ id: 'help', name: 'How to' }, { id: 'keys', name: 'Keys' }]} onChange={v => e.set({ dialog: v })} /></div>
      {keys ? <dl className="shortcuts all">{KEYS.map(([k, v]) => <div key={k}><dt>{nice(k)}</dt><dd>{v}</dd></div>)}</dl>
        : TOPICS.filter(t => !deviceSave() || t.id !== 'agent').map(t => <section key={t.id}>
          <h3><button type="button" aria-expanded={open === t.id} aria-controls={`help-${t.id}`} onClick={() => turn(open === t.id ? '' : t.id)}><Icon name={t.icon} /><span>{t.title}</span><Icon name="down" size={12} /></button></h3>
          {open === t.id && <div id={`help-${t.id}`}><ol>{t.steps.map(s => <li key={s}>{s}</li>)}</ol>{t.done?.() && <p className="done"><Icon name="check" />{t.done()}</p>}{(t.can?.() ?? true) && <button type="button" className="btn small" onClick={() => { close(); t.run(); }}>{t.go}</button>}</div>}
        </section>)}
      <p className="foot"><span>Reelwire {version}</span><a href={deviceSave() ? 'https://reelwire.royalpinto007.com/android-privacy' : './privacy.html'} target="_blank" rel="noopener noreferrer">Privacy policy</a>{import.meta.env.PROD && <a href="licences.txt" target="_blank" rel="noopener">Licences</a>}</p>
    </Modal>
  );
}
