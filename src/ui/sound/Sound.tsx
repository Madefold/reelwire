import { useState } from 'react';
import { voiced } from '../../core/sound.ts';
import type { Clip } from '../../core/types.ts';
import { Prop, Section, Switch, commit, draftAll, setAll } from '../adjust.tsx';
import { Slider } from '../controls.tsx';
import { ed, useEd } from '../editor.ts';
import { STEP_BACK, matchVolume } from './sound.ts';

/** How clips sound, and how they get along with the voices in other clips. */
export function Sound({ c, ids }: { c: Clip; ids: string[] }) {
  const e = useEd(), [busy, work] = useState(false), many = ids.length > 1;
  const match = async () => {
    work(true);
    try { const ops = await matchVolume(ed, ids); if (ops.length) ed.do(ops, 'Match volume'); else ed.toast(many ? 'They are equally loud already.' : 'The volume is right already.'); }
    catch (err) { ed.toast((err as Error).message, true); } finally { work(false); }
  };
  return (
    <Section title="Sound" extra={<button type="button" className="link" disabled={busy} title={many ? 'Makes these clips equally loud' : 'Makes this clip as loud as finished videos are'} onClick={() => void match()}>{busy ? 'Listening' : 'Match volume'}</button>}>
      <Prop c={c} ids={ids} name="volume" label="Volume" min={0} max={Math.max(2, Math.ceil(c.volume))} scale={100} unit="%" reset={1} />
      <Slider label="Fade in" value={c.fadeIn} min={0} max={5} step={0.1} unit="s" onDraft={v => draftAll(ids, { fadeIn: v }, 'Fade in')} onCommit={commit} />
      <Slider label="Fade out" value={c.fadeOut} min={0} max={5} step={0.1} unit="s" onDraft={v => draftAll(ids, { fadeOut: v }, 'Fade out')} onCommit={commit} />
      <Switch label="Remove noise" title="Takes away hiss, hum, wind and traffic. Voices stay." on={!!c.clean} onChange={on => { setAll(ids, { clean: on ? 1 : null }, on ? 'Remove noise' : 'Keep noise'); if (on && e.remover.state === 'failed') void ed.getRemover(); }} />
      {!!c.clean && <><Slider label="Strength" value={c.clean} min={0.05} max={1} step={0.01} scale={100} unit="%" reset={1} onDraft={v => draftAll(ids, { clean: v }, 'Remove noise')} onCommit={commit} /><Remover /></>}
      {(!!c.duck || voiced(e.project, ids, m => e.talk(m))) && <Switch label="Quieter under voices" title="Steps back while somebody speaks in another clip" on={!!c.duck} onChange={on => setAll(ids, { duck: on ? STEP_BACK : null }, on ? 'Make room for voices' : 'Stop making room')} />}
      {!!c.duck && <Slider label="Down to" value={10 ** (-c.duck / 20)} min={0.03} max={0.7} step={0.01} scale={100} unit="%" reset={10 ** (-STEP_BACK / 20)} onDraft={v => draftAll(ids, { duck: Math.round(-200 * Math.log10(v)) / 10 }, 'Make room for voices')} onCommit={commit} />}
    </Section>
  );
}

/** The noise remover is downloaded the first time. Until it is there, the preview plays the sound as it was recorded. */
function Remover() {
  const { state, done, why } = useEd().remover;
  if (state === 'loading') return <div className="progress" role="status"><i style={{ width: `${Math.max(3, done * 100)}%` }} /><span>{done && done < 1 ? `Getting the noise remover, ${Math.round(done * 100)}%` : 'Getting ready'}</span></div>;
  return state === 'failed' ? <p className="error" role="alert">{why} <button type="button" className="link" onClick={() => void ed.getRemover()}>Try again</button></p> : null;
}
