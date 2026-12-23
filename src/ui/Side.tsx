import { Review } from './Review.tsx';
import { sample } from '../core/evaluate.ts';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { ANIMATIONS, FONTS_LIST, TEXT_STYLES, findShader, listShaders } from '../core/registry.ts';
import type { ClipSettings, Op } from '../core/ops.ts';
import { writeCaption } from '../core/script.ts';
import { clipEnd, findClip, type Clip, type Param, type ParamValue, type Spoken, type TextProps } from '../core/types.ts';
import { HOSTED, NAMES, agent, type Message } from './agent/link.ts';
import { Color, IconButton, Segments, Select, Slider, Toggle } from './controls.tsx';
import { ed, useEd, type SideTab } from './editor.ts';
import { croppable } from './faces/faces.ts';
import { Follow } from './faces/Follow.tsx';
import { Icon } from './icons.tsx';
import { Picker } from './pop.tsx';

export function Side() {
  const e = useEd(), tabs: { id: SideTab; name: string }[] = [{ id: 'adjust', name: 'Adjust' }, { id: 'agent', name: agent.state === 'on' && agent.providers?.[agent.provider].installed ? NAMES[agent.provider] : 'Agent' }, { id: 'review', name: 'Review' }, { id: 'history', name: 'History' }];
  return (
    <aside className="side" aria-label="Details">
      <div className="tabs" role="tablist">{tabs.map(t => <button type="button" role="tab" key={t.id} aria-selected={e.side === t.id} onClick={() => e.set({ side: t.id })}>{t.name}{t.id === 'agent' && agent.run && <i className="busy" />}</button>)}</div>
      <div className="side-body" role="tabpanel" key={e.side + (e.side === 'adjust' ? e.selection.join() : '')}>{e.side === 'adjust' ? <Adjust /> : e.side === 'agent' ? <Chat /> : e.side === 'review' ? <Review /> : <Past />}</div>
      <Composer />
    </aside>
  );
}

// --- adjust ----------------------------------------------------------------------------------------------------------
function Section({ title, children, extra }: { title: string; children: ReactNode; extra?: ReactNode }) { return <section className="sec"><h3>{title}{extra}</h3>{children}</section>; }
const draftAll = (ids: string[], set: ClipSettings, label: string) => ed.draft(ed.step([{ op: 'updateClips', clips: ed.kin(ids), set }]), label);
const setAll = (ids: string[], set: ClipSettings, label: string) => ed.do(ed.step([{ op: 'updateClips', clips: ed.kin(ids), set }]), label);
const commit = () => ed.commit();

function Adjust() {
  const e = useEd(), clips = e.selection.map(id => findClip(e.project, id)?.clip).filter((c): c is Clip => !!c);
  if (!clips.length) return <ProjectSettings />;
  const c = clips[0], ids = clips.map(x => x.id), all = (f: (x: Clip) => boolean) => clips.every(f), timed = all(x => x.type === 'video' || x.type === 'audio'), seen = all(x => x.type !== 'audio');
  return (
    <div className="adjust" key={ids.join()}>
      <p className="who">{clips.length > 1 ? `${clips.length} clips` : c.name}<span>{((clips.length > 1 ? clips.reduce((s, x) => s + x.duration, 0) : c.duration) / e.project.fps).toFixed(2)} s</span></p>
      {all(x => x.type === 'text') && <TextEdit clips={clips} ids={ids} />}
      {all(x => x.type === 'generator') && <Section title="Background"><Select label="Kind" value={c.generator!.type} options={listShaders(e.project, 'generator').map(d => ({ id: d.id, name: d.name }))} onChange={v => setAll(ids, { generator: { type: v } }, 'Change background')} /><Params defs={findShader(e.project, 'generator', c.generator!.type)?.params ?? []} values={c.generator!.params} draft={v => draftAll(ids, { generator: { params: v } }, 'Adjust background')} /></Section>}
      {timed && <Section title="Speed and sound">
        <Slider label="Speed" value={c.speed} min={0.25} max={4} step={0.05} unit="x" reset={1} onDraft={v => draftAll(ids, { speed: v }, 'Change speed')} onCommit={commit} />
        {c.speed !== 1 && <div className="field"><label title="Off makes voices higher when faster and deeper when slower">Keep pitch</label><Toggle label="Keep pitch" on={c.keepPitch !== false} onChange={v => setAll(ids, { keepPitch: v }, 'Change pitch')} /></div>}
        {(c.type === 'audio' || e.project.media.find(m => m.id === c.mediaId)?.hasAudio) && <><Prop c={c} ids={ids} name="volume" label="Volume" min={0} max={2} scale={100} unit="%" reset={1} /><Slider label="Fade in" value={c.fadeIn} min={0} max={5} step={0.1} unit="s" onDraft={v => draftAll(ids, { fadeIn: v }, 'Fade in')} onCommit={commit} /><Slider label="Fade out" value={c.fadeOut} min={0} max={5} step={0.1} unit="s" onDraft={v => draftAll(ids, { fadeOut: v }, 'Fade out')} onCommit={commit} /></>}
      </Section>}
      {seen && c.type !== 'adjustment' && <Section title="Position">
        <Prop c={c} ids={ids} name="scale" label="Size" min={0.05} max={3} scale={100} unit="%" reset={1} /><Prop c={c} ids={ids} name="x" label="Across" min={-1} max={1} scale={100} unit="%" step={0.005} reset={0} /><Prop c={c} ids={ids} name="y" label="Down" min={-1} max={1} scale={100} unit="%" step={0.005} reset={0} /><Prop c={c} ids={ids} name="rotation" label="Turn" min={-180} max={180} step={1} unit="°" reset={0} /><Prop c={c} ids={ids} name="opacity" label="Opacity" min={0} max={1} scale={100} unit="%" reset={1} />
        {all(x => x.type === 'video' || x.type === 'image') && <Select label="Fit" value={c.fit} options={[{ id: 'contain', name: 'Show all of it' }, { id: 'blur', name: 'Blurred background' }, { id: 'cover', name: 'Fill the frame' }, { id: 'none', name: 'Original size' }]} onChange={v => setAll(ids, { fit: v }, 'Change fit')} />}
        {croppable(ids).length > 0 && <Follow ids={ids} />}
        <Select label="Blend" value={c.blend} options={[{ id: 'normal', name: 'Normal' }, { id: 'screen', name: 'Screen' }, { id: 'multiply', name: 'Multiply' }, { id: 'add', name: 'Add' }]} onChange={v => setAll(ids, { blend: v }, 'Change blend')} />
      </Section>}
      {seen && c.type !== 'adjustment' && <Section title="Animation"><Anim c={c} ids={ids} k="animIn" label="Arrive" /><Anim c={c} ids={ids} k="animOut" label="Leave" /></Section>}
      {seen && clips.length === 1 && <Transition c={c} />}
      {seen && <Effects c={c} ids={ids} />}
    </div>
  );
}

/** An animatable value. The diamond adds or removes a keyframe at the playhead. */
function Prop({ c, ids, name, label, ...r }: { c: Clip; ids: string[]; name: 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volume'; label: string; min: number; max: number; step?: number; scale?: number; unit?: string; reset?: number }) {
  const draft = (v: number) => ed.draft(ids.length > 1 ? [{ op: 'updateClips', clips: ed.kin(ids), set: { [name]: v } }] : ed.propOps(c, { [name]: v }), `Change ${label.toLowerCase()}`);
  return <AnimatedSlider c={c} name={name} base={c[name]} label={label} draft={draft} single={ids.length === 1} {...r} />;
}

type AnimatedProps = Omit<Parameters<typeof Slider>[0], 'onDraft' | 'onCommit' | 'value'> & {
  c: Clip; name: string; base: number; draft: (v: number) => void; single: boolean;
};

function AnimatedSlider({ c, name, base, label, draft, single, ...r }: AnimatedProps) {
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

/** Fonts that come in several weights: from, to and the steps between. */
const WEIGHTS: Record<string, [number, number, number]> = { Inter: [100, 900, 50], Montserrat: [100, 900, 50], 'Instrument Sans': [400, 700, 50], Poppins: [500, 800, 300] };
const SPOKEN: { id: Spoken; name: string }[] = [{ id: 'color', name: 'Coloured word' }, { id: 'box', name: 'Box behind it' }, { id: 'grow', name: 'Small jump' }, { id: 'fill', name: 'All words so far' }, { id: 'appear', name: 'Words appear' }];
function TextEdit({ clips, ids }: { clips: Clip[]; ids: string[] }) {
  const e = useEd(), t = clips[0].text!, d = (v: Partial<TextProps>) => draftAll(ids, { text: v }, 'Edit text'), s = (v: Partial<TextProps>) => setAll(ids, { text: v }, 'Edit text'), caption = findClip(e.project, ids[0])?.track.id === 'captions', weights = WEIGHTS[t.font];
  return (
    <Section title="Text">
      {clips.length === 1 && <textarea aria-label="Text" rows={Math.min(5, Math.max(2, t.content.split('\n').length))} value={t.content} onChange={x => ed.draft([{ op: 'updateClips', clips: ids, set: { text: { content: x.target.value } } }], 'Edit text')} onBlur={x => ed.commit(caption ? writeCaption(ed.history.project, ids[0], x.target.value).slice(1) : [])} />}
      {caption && <div className="field"><label title="The look and the place of all captions, not only of this one">All captions</label><Toggle label="Change all captions together" on={e.alike} onChange={v => e.set({ alike: v })} /></div>}
      <Select label="Style" value="" placeholder="Apply a style" options={TEXT_STYLES.filter(x => !!x.words === caption).map(x => ({ id: x.id, name: x.name }))} onChange={v => setAll(ids, { textStyle: v }, 'Apply text style')} />
      <Select label="Font" value={t.font} options={FONTS_LIST.map(f => ({ id: f, name: f, style: { fontFamily: `"${f}"` } }))} onChange={v => s({ font: v })} />
      <div className="field checks"><label>Capitals</label><Toggle label="Capitals" on={t.uppercase} onChange={v => s({ uppercase: v })} /><label>Italic</label><Toggle label="Italic" on={t.italic} onChange={v => s({ italic: v })} /><label>Shadow</label><Toggle label="Shadow" on={t.shadow} onChange={v => s({ shadow: v })} /></div>
      <Slider label="Size" value={t.size} min={1} max={40} step={0.1} digits={1} onDraft={v => d({ size: v })} onCommit={commit} />
      {weights && <Slider label="Weight" value={t.weight} min={weights[0]} max={weights[1]} step={weights[2]} onDraft={v => d({ weight: v })} onCommit={commit} />}
      <Color label="Colour" value={t.color} onDraft={v => d({ color: v })} onCommit={commit} />
      <Color label="Box" clear value={t.background} onDraft={v => d({ background: v })} onCommit={commit} off={{ set: on => s({ background: on ? '#000000b8' : null }) }} />
      <Color label="Spoken word" value={t.highlight} onDraft={v => d({ highlight: v })} onCommit={commit} off={{ set: on => s({ highlight: on ? '#ffd84a' : null }) }} />
      {t.highlight && <Select label="Shown as" value={t.spoken} options={SPOKEN} onChange={v => s({ spoken: v })} />}
      <Slider label="Outline" value={t.strokeWidth} min={0} max={30} step={1} onDraft={v => d({ strokeWidth: v })} onCommit={commit} />
      <Slider label="Spacing" value={t.letterSpacing} min={-0.1} max={0.5} step={0.01} reset={0} onDraft={v => d({ letterSpacing: v })} onCommit={commit} />
      <Slider label="Line height" value={t.lineHeight} min={0.8} max={2} step={0.05} onDraft={v => d({ lineHeight: v })} onCommit={commit} />
      <Slider label="Width" value={t.maxWidth} min={0.1} max={1} step={0.01} scale={100} unit="%" onDraft={v => d({ maxWidth: v })} onCommit={commit} />
      <div className="field"><label>Align</label><Segments label="Align" value={t.align} options={[{ id: 'left', name: 'Left' }, { id: 'center', name: 'Centre' }, { id: 'right', name: 'Right' }]} onChange={v => s({ align: v })} /></div>
    </Section>
  );
}
function Anim({ c, ids, k, label }: { c: Clip; ids: string[]; k: 'animIn' | 'animOut'; label: string }) {
  const a = c[k]; return <><Select label={label} value={a?.type ?? ''} options={[{ id: '', name: 'No animation' }, ...ANIMATIONS.filter(x => !x.textOnly || c.type === 'text').map(x => ({ id: x.id, name: x.name }))]} onChange={v => { if (setAll(ids, { [k]: v ? { type: v, duration: a?.duration ?? 0.5 } : null }, `${label} animation`) && v && k === 'animIn') { ed.seek(c.start); void ed.play(); setTimeout(() => { if (ed.playing) ed.pause(); }, 1100); } }} />{a && <Slider label="Length" value={a.duration} min={0.1} max={3} step={0.05} unit="s" onDraft={v => draftAll(ids, { [k]: { type: a.type, duration: v } }, `${label} animation`)} onCommit={commit} />}</>;
}
function Params({ defs, values, draft, effect }: { effect?: { clip: Clip; id: string }; defs: Param[]; values: Record<string, ParamValue>; draft: (v: Record<string, ParamValue>) => void }) {
  const nice = (s: string) => s[0].toUpperCase() + s.slice(1).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return <>{defs.map(q => { const v = values[q.name] ?? q.default; if (q.type === 'color') return <Color key={q.name} label={nice(q.name)} value={String(v)} onDraft={x => draft({ [q.name]: x })} onCommit={commit} />;
    if (q.type === 'bool') return <div className="field" key={q.name}><label>{nice(q.name)}</label><Toggle label={nice(q.name)} on={!!v} onChange={x => { draft({ [q.name]: x }); commit(); }} /></div>;
    const props = { label: nice(q.name), min: q.min ?? 0, max: q.max ?? 1, step: q.step ?? 0.01, digits: q.step && q.step < 0.01 ? 3 : undefined, reset: Number(q.default) };
    const update = (x: number) => draft({ [q.name]: x });
    return effect
      ? <AnimatedSlider key={q.name} {...props} c={effect.clip} name={`${effect.id}.${q.name}`} base={Number(v)} single draft={update} />
      : <Slider key={q.name} {...props} value={Number(v)} onDraft={update} onCommit={commit} />;
  })}</>;
}
function Transition({ c }: { c: Clip }) {
  const e = useEd(), t = findClip(e.project, c.id)!.track, i = t.clips.findIndex(x => x.id === c.id); if (i < 1 || c.start - clipEnd(t.clips[i - 1]) > 1 || t.id === 'captions') return null; const x = c.transition;
  const put = (v: { type?: string; duration?: number; params?: Record<string, ParamValue> }): Op[] => [{ op: 'setTransition', clip: c.id, type: v.type ?? x!.type, duration: v.duration ?? x?.duration ?? 0.6, params: v.params ?? (v.type ? {} : x!.params) }];
  return <Section title="Transition from the clip before"><Select label="Kind" value={x?.type ?? ''} options={[{ id: '', name: 'Straight cut' }, ...listShaders(e.project, 'transition').map(d => ({ id: d.id, name: d.name }))]} onChange={v => ed.do(v ? put({ type: v }) : [{ op: 'setTransition', clip: c.id, type: null }], v ? 'Change transition' : 'Remove transition')} />{x && <><Slider label="Length" value={x.duration} min={0.1} max={3} step={0.05} unit="s" onDraft={v => ed.draft(put({ duration: v }), 'Transition length')} onCommit={commit} /><Params defs={findShader(e.project, 'transition', x.type)?.params ?? []} values={x.params} draft={v => ed.draft(put({ params: { ...x.params, ...v } }), 'Adjust transition')} /></>}</Section>;
}
function Effects({ c, ids }: { c: Clip; ids: string[] }) {
  const e = useEd();
  return <Section title="Effects" extra={<button type="button" className="link" onClick={() => e.set({ lib: 'effects' })}>Browse</button>}>
    {!c.effects.length && <p className="note">None yet. Pick one from the Effects tab on the left.</p>}
    {c.effects.map(f => { const d = findShader(e.project, 'effect', f.type); return <div className={`fx ${f.enabled ? '' : 'off'}`} key={f.id}><header><Toggle label={`${d?.name ?? f.type} on`} on={f.enabled} onChange={v => ed.do([{ op: 'updateEffect', clip: c.id, effect: f.id, enabled: v }], v ? 'Turn effect on' : 'Turn effect off')} /><b>{d?.name ?? f.type}</b><IconButton icon="close" label={`Remove ${d?.name ?? f.type}`} onClick={() => ed.do([{ op: 'removeEffect', clip: c.id, effect: f.id }], 'Remove effect')} /></header>{f.enabled && <Params defs={d?.params ?? []} values={f.params} effect={ids.length === 1 ? { clip: c, id: f.id } : undefined} draft={v => ed.draft([{ op: 'updateEffect', clip: c.id, effect: f.id, params: v }], `Adjust ${d?.name.toLowerCase() ?? 'effect'}`)} />}</div>; })}
    {ids.length > 1 && c.effects.length > 0 && <p className="note">Showing effects of the first selected clip.</p>}
  </Section>;
}
function ProjectSettings() {
  const e = useEd(), p = e.project;
  return <><p className="note">Select a clip to change it. These settings are for the whole video.</p><Section title="Video"><div className="field"><label>Size</label><span className="pair"><Dim v={p.width} k="width" /> x <Dim v={p.height} k="height" /></span></div><Select label="Frame rate" value={String(p.fps)} options={[...new Set([24, 25, 30, 50, 60, p.fps])].sort((a, b) => a - b).map(f => ({ id: String(f), name: `${f} per second` }))} onChange={v => ed.do([{ op: 'setProject', fps: Number(v) }], 'Change frame rate')} /><Color label="Background" value={p.background} onDraft={v => ed.draft([{ op: 'setProject', background: v }], 'Change background colour')} onCommit={commit} /></Section>
    <Section title="Keys"><dl className="shortcuts"><dt>Space</dt><dd>Play or pause</dd><dt>S</dt><dd>Split at the orange line</dd><dt>Del</dt><dd>Delete</dd><dt>Ctrl+Z</dt><dd>Undo</dd><dt>/</dt><dd>Write to {NAMES[agent.provider]}</dd></dl><button type="button" className="link" onClick={() => e.set({ dialog: 'keys' })}>All keys</button></Section></>;
}
function Dim({ v, k }: { v: number; k: 'width' | 'height' }) { const [t, set] = useState(String(v)); useEffect(() => set(String(v)), [v]); return <input className="dim" aria-label={k} value={t} inputMode="numeric" onChange={e => set(e.target.value)} onBlur={() => { const n = Number(t); if (n !== v && !(n >= 16 && ed.do([{ op: 'setProject', [k]: n }], 'Change size'))) set(String(v)); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />; }

// --- agent -----------------------------------------------------------------------------------------------------------
const ideas = (): string[] => {
  if (!ed.length) return ['Make a 10 second title for a cooking channel', 'Import the newest video in ~/Videos and show me what is in it', 'Set up a vertical video for Instagram'];
  const speech = ed.project.media.some(m => m.hasAudio || m.kind === 'audio');
  return [...(speech ? ['Cut the silent parts', 'Add captions that light up the spoken word'] : ['Make the title feel more dramatic']), 'Invent a VHS tape effect and put it on the first clip', 'Make a vertical version of this'];
};
function Chat() {
  useEd(); const end = useRef<HTMLDivElement>(null), last = agent.messages.at(-1);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [last?.text, last?.tools.length, agent.messages.length]);
  const p = agent.providers, any = p && (p.claude.installed || p.codex.installed);
  if (!agent.messages.length) return (
    <div className="chat-empty">
      {agent.state !== 'on' ? <><h2>{agent.state === 'connecting' ? 'Looking for Reelwire on this computer' : 'Agents are not connected'}</h2><p>Editing works without them. To let Claude Code or Codex help, start Reelwire on {HOSTED ? 'your computer, then connect this page.' : 'this computer and open the address it prints.'}</p><button type="button" className="btn" onClick={() => ed.set({ dialog: 'connect' })}>Show me how</button></>
        : !any ? <><h2>No agent found</h2><p>Install Claude Code or Codex on this computer, sign in once, and reload this page. Reelwire uses the one you already have.</p><button type="button" className="btn" onClick={() => ed.set({ dialog: 'connect' })}>Show me how</button></>
        : <><h2>Ask {NAMES[agent.provider]} to edit</h2><p>It works on this timeline while you watch. Everything it does can be undone.</p><div className="ideas">{ideas().map(i => <button type="button" key={i} onClick={() => agent.ask(i)}>{i}</button>)}</div><p className="note">Using your own {NAMES[agent.provider]} on this computer. Project details and the frames it looks at go to {agent.provider === 'claude' ? 'Anthropic' : 'OpenAI'}; your files do not.</p></>}
    </div>);
  return <div className="chat" aria-live="polite">{agent.messages.map(m => <Bubble key={m.id} m={m} />)}{!agent.run && <button type="button" className="link" onClick={() => agent.clear()}>Start a new conversation</button>}<div ref={end} /></div>;
}
function Bubble({ m }: { m: Message }) {
  if (m.from === 'you') return <div className="you">{m.text}</div>;
  const n = m.tools.length;
  return <div className={`them ${m.state ?? ''}`}>{n > 0 && <details open={m.state === 'running'}><summary>{m.state === 'running' ? m.tools.at(-1) : `${n} ${n === 1 ? 'step' : 'steps'}`}</summary><ol>{m.tools.map((t, i) => <li key={i}>{t}</li>)}</ol></details>}<Prose text={m.text} />{m.state === 'running' && !m.text && !n && <p className="thinking">Reading your project</p>}{m.state === 'stopped' && <p className="note">Stopped. Anything already changed is in History.</p>}</div>;
}
/** Just enough Markdown for short replies. */
function Prose({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((x, i) => (x.startsWith('**') ? <b key={i}>{x.slice(2, -2)}</b> : x.startsWith('`') && x.length > 1 ? <code key={i}>{x.slice(1, -1)}</code> : <Fragment key={i}>{x}</Fragment>));
  // A list may follow a line of text directly, so split where bullets start and stop.
  const blocks = text.split(/\n{2,}/).flatMap(b => b.split(/\n(?=\s*(?:[-*]|\d+\.) )(?<!^\s*(?:[-*]|\d+\.) .*\n)|(?<=^\s*(?:[-*]|\d+\.) .*)\n(?!\s*(?:[-*]|\d+\.) )/m)).filter(Boolean);
  return <>{blocks.map((b, i) => { const l = b.split('\n'); return l.every(x => /^\s*([-*]|\d+\.) /.test(x)) ? <ul key={i}>{l.map((x, j) => <li key={j}>{inline(x.replace(/^\s*([-*]|\d+\.) /, ''))}</li>)}</ul> : <p key={i}>{l.map((x, j) => <Fragment key={j}>{j > 0 && <br />}{inline(x.replace(/^#+ /, ''))}</Fragment>)}</p>; })}</>;
}
function Composer() {
  const e = useEd(), [v, set] = useState(''), p = agent.providers, both = p?.claude.installed && p?.codex.installed, ready = agent.state === 'on' && p?.[agent.provider].installed, ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const t = ref.current!; t.style.height = '0'; t.style.height = `${Math.min(140, t.scrollHeight)}px`; }, [v]);
  const send = () => { if (!v.trim() || agent.run) return; ed.set({ side: 'agent' }); agent.ask(v.trim()); set(''); }, n = e.selection.length;
  return (
    <form className={`composer ${agent.run ? 'running' : ''}`} onSubmit={ev => { ev.preventDefault(); send(); }}>
      <textarea id="prompt" ref={ref} rows={1} value={v} disabled={!ready} aria-label="Message to your agent" placeholder={ready ? (n ? 'Ask for any change, or say "this clip"' : 'Ask for any change') : 'Connect an agent to edit by asking'} onChange={ev => set(ev.target.value)} onKeyDown={ev => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.nativeEvent.isComposing) { ev.preventDefault(); send(); } if (ev.key === 'Escape') ev.currentTarget.blur(); }} />
      <div>{ready ? both ? <Picker label="Agent" value={agent.provider} disabled={!!agent.run} options={(['claude', 'codex'] as const).map(id => ({ id, name: NAMES[id] }))} onChange={v => agent.pick(v)} /> : <span className="which">{NAMES[agent.provider]}</span> : <button type="button" className="link" onClick={() => ed.set({ dialog: 'connect' })}>Connect</button>}<span className="grow" />{agent.run ? <button type="button" className="send stop" aria-label="Stop" title="Stop" onClick={() => agent.stop()}><Icon name="stop" /></button> : <button type="submit" className="send" aria-label="Send" title="Send  (Enter)" disabled={!ready || !v.trim()}><Icon name="send" /></button>}</div>
    </form>
  );
}

// --- history ---------------------------------------------------------------------------------------------------------
function Past() {
  const e = useEd(), h = e.history, ago = (t: number) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h`; };
  if (!h.past.length && !h.future.length) return <p className="note">Every change shows up here, yours and your agent's. Click one to go back to it.</p>;
  return <ol className="past">{h.future.map(x => <li key={x.id} className="undone"><button type="button" onClick={() => { while (ed.history.future.includes(x)) if (!ed.redo()) break; }}><i className={x.by === 'you' ? 'you' : 'them'} /><span>{x.label}</span><em>undone</em></button></li>)}{[...h.past].reverse().map((x, i) => <li key={x.id} className={i === 0 ? 'now' : ''}><button type="button" title={i ? 'Go back to just after this change' : 'You are here'} onClick={() => { while (ed.history.past.at(-1) !== x) if (!ed.undo()) break; }}><i className={x.by === 'you' ? 'you' : 'them'} /><span>{x.label}</span><em>{x.by === 'you' ? ago(x.at) : x.by}</em></button></li>)}{h.past.length < 300 && <li className="base"><button type="button" onClick={() => { while (ed.undo()) { /* to the start */ } }}><i /><span>Start</span></button></li>}</ol>;
}
