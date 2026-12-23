import { useEffect, useState } from 'react';
import { TEXT_STYLES, listShaders } from '../core/registry.ts';
import { defaultParams, sourceFrames, type Op } from '../core/ops.ts';
import { emptyProject, type Clip, type Project, type ShaderDef } from '../core/types.ts';
import { MIME, addItem, applyShader, cutNear, dragging, pickFiles, type Item } from './actions.ts';
import { NAMES, agent } from './agent/link.ts';
import { Bitmap, IconButton } from './controls.tsx';
import { ed, saveAs, timecode, useEd, type LibTab } from './editor.ts';
import { Icon } from './icons.tsx';
import { TextTile } from './looks.tsx';
import { ScriptTab } from './script/Script.tsx';
import { ShortsTab } from './shorts/Shorts.tsx';
import { CaptionTab } from './speech/Captions.tsx';

const TABS: { id: LibTab; name: string }[] = [{ id: 'media', name: 'Media' }, { id: 'script', name: 'Script' }, { id: 'captions', name: 'Captions' }, { id: 'shorts', name: 'Shorts' }, { id: 'text', name: 'Text' }, { id: 'transitions', name: 'Transitions' }, { id: 'effects', name: 'Effects' }];
const drag = (item: Item) => ({ draggable: true, onDragStart: (e: React.DragEvent) => { dragging.item = item; e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData(MIME, item.kind); }, onDragEnd: () => { dragging.item = null; } });

export function Library() {
  const e = useEd();
  return (
    <aside className="library" aria-label="Library">
      <nav role="tablist" aria-orientation="vertical">{TABS.map(t => <button type="button" role="tab" key={t.id} aria-selected={e.lib === t.id} onClick={() => e.set({ lib: t.id })}><Icon name={t.id} size={18} /><span>{t.name}</span></button>)}</nav>
      <div className="lib-body" role="tabpanel">{e.lib === 'media' ? <MediaTab /> : e.lib === 'script' ? <ScriptTab /> : e.lib === 'shorts' ? <ShortsTab /> : e.lib === 'text' ? <TextTab /> : e.lib === 'transitions' ? <ShaderTab kind="transition" /> : e.lib === 'effects' ? <ShaderTab kind="effect" /> : <CaptionTab />}</div>
    </aside>
  );
}

function MediaTab() {
  const e = useEd(), p = e.project, used = new Set(p.tracks.flatMap(t => t.clips.map(c => c.mediaId)));
  return (
    <>
      <div className="row-btns bring"><button type="button" className="btn" onClick={() => void pickFiles()}><Icon name="plus" />Import files</button><button type="button" className="btn" title="Record your screen, camera or voice  (R)" onClick={() => e.set({ dialog: 'record' })}><Icon name="rec" />Record</button></div>
      {e.importing > 0 && <p className="note" role="status">Reading files</p>}
      <div className="media-grid">{p.media.map(m => (
        <div key={m.id} className={`media ${m.kind} ${e.missing.has(m.id) ? 'lost' : ''}`} {...drag({ kind: 'media', id: m.id })} title={`${m.name}\nDrag to the timeline, or click + to add it to the end`}>
          <div className="thumb">{e.strips.get(m.id)?.length ? <Bitmap image={e.strips.get(m.id)![Math.floor(e.strips.get(m.id)!.length / 3)]} /> : <Icon name={m.kind === 'audio' ? 'wave' : 'media'} size={22} />}{m.duration > 0 && <i>{timecode(Math.round(m.duration * p.fps), p.fps).slice(0, 5)}</i>}{used.has(m.id) && <em title="Used in the timeline"><Icon name="check" size={10} /></em>}</div>
          <span>{m.name}</span>
          <div className="over"><IconButton icon="plus" label={`Add ${m.name} to the timeline`} onClick={() => addItem({ kind: 'media', id: m.id })} /><IconButton icon="trash" label={`Remove ${m.name}`} onClick={() => { ed.do([{ op: 'removeMedia', media: m.id }], `Remove ${m.name}`); }} /></div>
        </div>))}</div>
      {!p.media.length && <p className="note">Video, sound, pictures and SRT files. Drop them anywhere in this window.</p>}
      <h3>Backgrounds</h3>
      <Shaders kind="generator" />
    </>
  );
}

function TextTab() {
  return <><p className="note">Click to add at the orange line, or drag to the timeline.</p><div className="styles">{TEXT_STYLES.filter(s => !s.words).map(s => <TextTile key={s.id} s={s} drag={drag({ kind: 'text', style: s.id })} onClick={() => addItem({ kind: 'text', style: s.id })} />)}</div>
    <h3>Layers</h3><button type="button" className="btn wide" {...drag({ kind: 'adjustment' })} onClick={() => addItem({ kind: 'adjustment' })}><Icon name="effects" />Adjustment layer</button><p className="note">Effects on this layer change everything below it.</p></>;
}

/** Real renders: effects on the picture under the playhead, transitions between the clips at the nearest cut. */
function useThumbs(kind: 'effect' | 'transition' | 'generator', list: ShaderDef[]) {
  const [out, set] = useState<Map<string, ImageBitmap>>(new Map()), e = useEd(), p = e.project, at = kind === 'effect' ? ed.target() : kind === 'transition' ? cutNear() : null, basis = at?.type === 'text' || at?.type === 'adjustment' ? null : at;
  const key = `${kind}|${list.map(d => d.id + d.glsl.length).join()}|${basis?.id}|${basis?.in}|${basis?.duration}|${p.width}x${p.height}|${e.files.size}`;
  useEffect(() => {
    let off = false; const t = setTimeout(async () => {
      const base: Project = { ...emptyProject(), width: 320, height: 180, media: p.media, extensions: p.extensions }, plain = (c: Clip, start: number, duration: number, at = 0): Clip => ({ ...c, start, duration, in: c.in + (at / p.fps) * c.speed, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: 'cover', effects: [], keyframes: {}, animIn: undefined, animOut: undefined, transition: undefined });
      const gen = (id: string, type: string, start: number, params = {}): Clip => ({ id, type: 'generator', name: '', start, duration: 60, in: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: 'cover', blend: 'normal', effects: [], keyframes: {}, generator: { type, params } });
      const make = (d: ShaderDef): { project: Project; frame: number } => {
        const on = (clips: Clip[]) => ({ ...base, tracks: [{ ...base.tracks[0], clips }] });
        if (kind === 'generator') return { project: on([gen('g', d.id, 0)]), frame: 30 };
        if (kind === 'effect') { const c = basis ? plain(basis, 0, 60, Math.max(0, Math.min(basis.duration - 2, basis.duration * 0.4))) : gen('g', 'waves', 0); return { project: on([{ ...c, effects: [{ id: 'x', type: d.id, enabled: true, params: defaultParams(d) }] }]), frame: 12 }; }
        const t = p.tracks.find(x => x.clips.some(c => c.id === basis?.id)), i = t?.clips.findIndex(c => c.id === basis?.id) ?? -1, before = i > 0 ? t!.clips[i - 1] : null, a = before ? plain(before, 0, 60, Math.max(0, before.duration - 60)) : gen('a', 'waves', 0);
        // Two parts of the same video look alike, and then a wipe or an iris shows nothing at all.
        const b = before && basis && basis.mediaId !== before.mediaId ? plain(basis, 60, 60) : gen('b', 'gradient', 60);
        for (const c of [a, b]) c.duration = Math.min(60, sourceFrames({ ...base, fps: 30 } as Project, c)); if (a.duration < 60) { b.start = a.duration; }
        return { project: on([a, { ...b, transition: { type: d.id, duration: 0.8, params: defaultParams(d) } }]), frame: b.start - (d.id === 'dip' ? 6 : 1) };
      };
      try { const r = await ed.work.call('thumbs', list.map(make), 160, 90); if (!off) set(new Map(list.map((d, i) => [d.id, r[i]]))); } catch { /* keep the plain tiles */ }
    }, 200); return () => { off = true; clearTimeout(t); };
  }, [key]);
  return out;
}
function Shaders({ kind }: { kind: 'effect' | 'transition' | 'generator' }) {
  const e = useEd(), list = listShaders(e.project, kind), thumbs = useThumbs(kind, list), c = kind === 'transition' ? cutNear() : null;
  return <div className="tiles">{list.map(d => <button type="button" key={d.id} title={d.description} className={`${c?.transition?.type === d.id && e.selection.includes(c.id) ? 'on' : ''}`} {...drag({ kind, id: d.id } as Item)} onClick={() => applyShader(kind, d.id)}><Bitmap image={thumbs.get(d.id)} /><span>{d.name}</span>{d.author && <i title={`Made by ${d.author}`}>new</i>}</button>)}</div>;
}
function importPack() {
  const input = document.createElement('input'); input.type = 'file'; input.accept = '.json,application/json';
  input.onchange = async () => {
    const file = input.files?.[0]; if (!file) return;
    try {
      const raw = JSON.parse(await file.text()), list: unknown[] = Array.isArray(raw) ? raw : [raw];
      if (!list.length) throw new Error('That file has no effects or transitions in it.');
      const ops: Op[] = [];
      for (const item of list) {
        const d = item as Partial<ShaderDef>;
        if (!d || !['effect', 'transition', 'generator'].includes(String(d.kind)) || typeof d.id !== 'string' || typeof d.name !== 'string' || typeof d.glsl !== 'string') throw new Error('Invalid extension pack entry.');
        const def: ShaderDef = { kind: d.kind!, id: d.id, name: d.name, description: d.description ?? '', glsl: d.glsl, author: d.author ?? 'pack', params: Array.isArray(d.params) ? d.params : [] };
        const bad = await ed.work.call('check', def); if (bad) throw new Error(`"${def.name}" does not compile: ${bad}`);
        ops.push({ op: 'defineShader', def });
      }
      if (ed.do(ops, `Import ${ops.length} custom ${ops.length === 1 ? 'shader' : 'shaders'}`)) ed.toast(`Imported ${ops.length} custom ${ops.length === 1 ? 'extension' : 'extensions'}.`);
    } catch (e) { ed.toast((e as Error).message, true); }
  };
  input.click();
}
function ShaderTab({ kind }: { kind: 'effect' | 'transition' }) {
  const e = useEd(), t = kind === 'effect' ? ed.target() : cutNear(), custom = e.project.extensions.filter(x => x.kind === kind);
  return <><p className="note">{kind === 'effect' ? (t ? <>Click to put one on <b>{t.name}</b>.</> : 'Select a clip, then pick an effect.') : t ? <>Click to use one at the cut at <b>{timecode(t.start, e.project.fps).slice(0, 5)}</b>.</> : 'Transitions go between two clips on the main track.'}</p><Shaders kind={kind} /><p className="note tip">Want something that is not here? Ask {NAMES[agent.provider]}, for example: "{kind === 'effect' ? 'make a VHS tape effect' : 'make a transition like a page turning'}".</p><div className="row-btns"><button type="button" className="btn small" onClick={importPack}>Import pack</button>{custom.length > 0 && <button type="button" className="btn small" onClick={() => saveAs(new Blob([JSON.stringify(custom, null, 2)], { type: 'application/json' }), `reelwire-${kind}s.json`)}>Save custom {kind}s</button>}</div></>;
}
