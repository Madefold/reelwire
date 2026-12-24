import { useEffect, useState, type ReactNode } from 'react';
import { sample } from '../core/evaluate.ts';
import type { ClipSettings, Op } from '../core/ops.ts';
import { clipEnd, type Clip } from '../core/types.ts';
import { Slider, Toggle } from './controls.tsx';
import { ed } from './editor.ts';
import { Icon } from './icons.tsx';

/** What the panels that change a clip are made of. */

export function Section({ title, children, extra }: { /** Not needed for a single slider, which has a name of its own. */ title?: string; children: ReactNode; extra?: ReactNode }) { return <section className="sec">{title && (extra ? <header><h3>{title}</h3>{extra}</header> : <h3>{title}</h3>)}{children}</section>; }
export const draftAll = (ids: string[], set: ClipSettings, label: string) => ed.draft(ed.step([{ op: 'updateClips', clips: ed.kin(ids), set }]), label);
export const setAll = (ids: string[], set: ClipSettings, label: string) => ed.do(ed.step([{ op: 'updateClips', clips: ed.kin(ids), set }]), label);
export const commit = () => ed.commit();

/** Something that is on or off, with a name that may be long. */
export function Switch({ label, title, on, onChange }: { label: string; title?: string; on: boolean; onChange: (v: boolean) => void }) { return <div className="field switch"><label title={title}>{label}</label><Toggle label={label} on={on} onChange={onChange} /></div>; }

/** An animatable value. The diamond adds or removes a keyframe at the playhead. */
export function Prop({ c, ids, name, label, ...r }: { c: Clip; ids: string[]; name: 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volume'; label: string; min: number; max: number; step?: number; scale?: number; unit?: string; reset?: number }) {
  const draft = (v: number) => ed.draft(ids.length > 1 ? [{ op: 'updateClips', clips: ed.kin(ids), set: { [name]: v } }] : ed.propOps(c, { [name]: v }), `Change ${label.toLowerCase()}`);
  return <AnimatedSlider c={c} name={name} base={c[name]} label={label} draft={draft} single={ids.length === 1} {...r} />;
}

type AnimatedProps = Omit<Parameters<typeof Slider>[0], 'onDraft' | 'onCommit' | 'value'> & {
  c: Clip; name: string; base: number; draft: (v: number) => void; single: boolean;
};

export function AnimatedSlider({ c, name, base, label, draft, single, ...r }: AnimatedProps) {
  const [frame, setFrame] = useState(ed.frame), keys = c.keyframes[name] ?? [];
  const animated = keys.length > 0;
  useEffect(() => animated ? ed.onFrame(setFrame) : undefined, [animated]);
  const fps = ed.project.fps, t = ((animated ? frame : ed.frame) - c.start) / fps;
  const here = keys.find(k => Math.abs(k.t - t) < 0.5 / fps);
  const inside = () => {
    if (ed.frame >= c.start && ed.frame < clipEnd(c)) return true;
    ed.toast('Move the orange line over the clip to edit a keyframe.');
    return false;
  };
  const change = (v?: number): Op => {
    const now = (ed.frame - c.start) / fps;
    const hit = keys.find(k => Math.abs(k.t - now) < 0.5 / fps);
    const next = keys.filter(k => k !== hit);
    if (v !== undefined || !hit) next.push({ t: hit?.t ?? now, v: v ?? sample(keys, now, base), ease: hit ? hit.ease : 'inOut' });
    return { op: 'setKeyframes', clip: c.id, prop: name, keys: next };
  };
  const toggle = () => { if (inside()) ed.do([change()], here ? 'Remove keyframe' : 'Add keyframe'); };
  const adjust = (v: number) => {
    if (!single || !animated) draft(v);
    else if (inside()) ed.draft([change(v)], `Animate ${label.toLowerCase()}`);
  };
  return <Slider label={label} value={sample(keys, t, base)} {...r} onDraft={adjust} onCommit={commit} extra={single &&
    <button type="button" className={`kf ${here ? 'on' : animated ? 'some' : ''}`} aria-label={`${here ? 'Remove' : 'Add'} ${label} keyframe`} title={here ? 'Remove this keyframe' : 'Animate at the orange line'} onClick={toggle}><Icon name="key" size={13} /></button>} />;
}
