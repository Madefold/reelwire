import { useEffect, useRef } from 'react';
import { agent } from '../agent/link.ts';
import { deviceSave, useEd, type LibTab, type SideTab } from '../editor.ts';
import { Icon } from '../icons.tsx';

const TABS: ({ name: string; icon: string } & ({ lib: LibTab } | { side: SideTab }))[] = [
  { side: 'adjust', name: 'Adjust', icon: 'adjust' }, { lib: 'media', name: 'Media', icon: 'media' }, { lib: 'text', name: 'Text', icon: 'text' }, { lib: 'captions', name: 'Captions', icon: 'captions' }, { lib: 'script', name: 'Script', icon: 'script' }, { lib: 'shorts', name: 'Shorts', icon: 'shorts' },
  { lib: 'effects', name: 'Effects', icon: 'effects' }, { lib: 'transitions', name: 'Transitions', icon: 'transitions' }, { side: 'review', name: 'Review', icon: 'review' }, { side: 'agent', name: 'Agent', icon: 'spark' }, { side: 'history', name: 'History', icon: 'history' },
];

/** Small screens have room for the timeline or one panel. This bar chooses which. */
export function Dock() {
  const e = useEd(), bar = useRef<HTMLElement>(null), at = e.panel && e[e.panel];
  useEffect(() => { bar.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [at]);
  return <nav className="dock" role="tablist" aria-label="Timeline and panels" ref={bar}>
    <button type="button" role="tab" aria-selected={!at} onClick={() => e.set({ panel: null })}><Icon name="timeline" size={20} /><span>Timeline</span></button>
    {TABS.filter(t => !deviceSave() || !('side' in t && t.side === 'agent')).map(({ name, icon, ...to }) => { const id = 'lib' in to ? to.lib : to.side; return <button type="button" role="tab" key={id} aria-selected={at === id} onClick={() => e.set(to)}><Icon name={icon} size={20} /><span>{name}</span>{id === 'agent' && agent.run && <i className="busy" />}</button>; })}
  </nav>;
}
