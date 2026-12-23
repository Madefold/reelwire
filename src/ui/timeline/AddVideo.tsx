import { useState } from 'react';
import type { Op } from '../../core/ops.ts';
import { findClip, newId, type Media } from '../../core/types.ts';
import { chooseFiles } from '../actions.ts';
import { Modal } from '../controls.tsx';
import { ed, timecode, useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';

type Mode = 'insert' | 'end' | 'layer';

export function AddVideo({ frame, close, reveal }: { frame: number; close: () => void; reveal: (frame: number) => void }) {
  const e = useEd(), p = e.project, [mode, choose] = useState<Mode>(frame ? 'insert' : 'end'), videos = p.media.filter(m => m.kind === 'video' && !e.missing.has(m.id));
  const choices: [Mode, string, string][] = [
    ['insert', 'Insert at orange line', e.magnet ? 'Cuts there. Later clips and their titles move right' : 'Cuts there. Later clips on this track move right'],
    ['end', 'Add to end', 'After the last clip on the main track'],
    ['layer', 'Overlay at orange line', 'On top, playing at the same time'],
  ];
  function place(media: Media) {
    if (ed.project.id !== p.id) return;
    const id = newId('c'), layer = mode === 'layer' ? newId('vis') : null, ops: Op[] = layer ? [{ op: 'addTrack', kind: 'visual', id: layer }] : [];
    ops.push({ op: 'addClip', media: media.id, id, track: layer ?? ed.mainId, at: mode === 'end' ? undefined : frame / p.fps, insert: mode === 'insert' ? 'exact' : false });
    if (!ed.do(ed.step(ops), `Add ${media.name}`)) return;
    ed.select([id], !!layer); reveal(findClip(ed.project, id)!.clip.start); close();
  }
  async function pick(from: HTMLElement) {
    const [file] = await chooseFiles('video/*,.mkv,.mov,.webm', false), [m] = file ? await ed.addFiles([{ name: file.name, file }], { place: false }) : []; if (!m || !from.isConnected) return;
    if (m.kind === 'video') place(m); else ed.toast('Choose a video file.', true);
  }
  return <Modal title="Add video" onClose={close}>
    <p className="note">Orange line at {timecode(frame, p.fps)}</p>
    <fieldset className="choices" disabled={!!e.importing}>
      <legend className="sr">Where to add the video</legend>
      {choices.map(([value, title, detail]) => <label key={value}><input type="radio" name="placement" checked={mode === value} onChange={() => choose(value)} /><span><b>{title}</b><small>{detail}</small></span></label>)}
    </fieldset>
    <button type="button" className="btn primary wide" disabled={!!e.importing} onClick={ev => void pick(ev.currentTarget)}><Icon name="plus" />{e.importing ? 'Reading video' : 'Choose video from device'}</button>
    {!!videos.length && <><h3>Or one you already have</h3><div className="video-library">{videos.map(m => <button type="button" key={m.id} disabled={!!e.importing} onClick={() => place(m)} title={m.name}><Icon name="media" /><span>{m.name}</span><small>{timecode(Math.round(m.duration * p.fps), p.fps)}</small></button>)}</div></>}
  </Modal>;
}
