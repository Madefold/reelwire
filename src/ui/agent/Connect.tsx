import { useState } from 'react';
import { Copy, Modal } from '../controls.tsx';
import { useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { HOSTED, NAMES, agent } from './link.ts';

const START = import.meta.env.VITE_START_COMMAND ?? 'npm start';

/** A hosted page has to be let in from the visitor's side, by them starting Reelwire for this address. */
function Remote() {
  const [asked, ask] = useState(false);
  return <><p>Editing works here without any setup. To let Claude Code or Codex edit too, start Reelwire on the computer where they are installed.</p>
    <h3>1. In the Reelwire folder, run</h3><Copy text={`${START} -- --site ${location.origin}${location.pathname}`} /><p>Only do this for a site you trust: it will be able to use your Claude Code and Codex.</p>
    <h3>2. Connect this page</h3><p>If Chrome asks to let this site reach apps on this device, choose Allow.</p>
    <button type="button" className="btn" onClick={() => { ask(true); agent.connect(); }}>Connect to this computer</button>{asked && <p className="waiting"><i />Waiting for Reelwire. This page connects by itself.</p>}</>;
}
export function Connect() {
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
