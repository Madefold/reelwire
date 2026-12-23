import { memo, useEffect, useRef, useState } from 'react';
import { formatSrt } from '../../core/captions.ts';
import type { Op } from '../../core/ops.ts';
import { CAPTION_STYLES, type TextStyle } from '../../core/registry.ts';
import { said, writeCaption } from '../../core/script.ts';
import { clipEnd, type Clip } from '../../core/types.ts';
import { pickFiles } from '../actions.ts';
import { IconButton, Slider } from '../controls.tsx';
import { ed, saveAs, timecode, useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { CaptionTile } from '../looks.tsx';
import { MenuButton } from '../pop.tsx';
import { Hearing, ListenOptions, hearing, wish } from './Listen.tsx';
import { transcribe } from './speech.ts';

/** What the next captions will look like. */
const next = { style: CAPTION_STYLES[0], words: 0 };
const captions = () => ed.project.tracks.find(t => t.id === 'captions')?.clips ?? [];
/** The ready-made look a caption has, unless it was changed beyond recognition. */
const lookOf = (c: Clip): TextStyle | undefined => CAPTION_STYLES.find(s => (['font', 'uppercase', 'highlight', 'background', 'spoken'] as const).every(k => (s.text[k] ?? { uppercase: false, highlight: null, background: null, spoken: 'color' }[k as 'spoken']) === c.text![k]));
const divided = (words: number): Op => ({ op: 'regroupCaptions', maxWords: words });

export function make(again = false) {
  const j = transcribe({ captions: true, style: next.style.id, maxWords: next.words || undefined, language: wish.language, accurate: wish.accurate, again });
  j.promise.then(() => ed.toast('Captions are on the timeline.'), (e: Error) => { if (e.message !== 'Cancelled') ed.toast(e.message, true); });
}

export function CaptionTab() {
  const e = useEd(), p = e.project, clips = captions(), job = hearing(), list = useRef<HTMLDivElement>(null), all = clips.map(c => c.id), timed = clips.length > 0 && clips.every(c => c.words?.length), look = clips.length ? lookOf(clips[0]) : next.style, most = clips.length ? Math.max(...clips.slice(0, 200).map(c => c.words?.length ?? 1)) : next.words || next.style.words!, known = said(p).length > 0;
  const pick = (s: TextStyle) => { next.style = s; next.words = 0; if (!clips.length) return e.emit(); e.do([{ op: 'updateClips', clips: all, set: { textStyle: s.id } }, ...(timed && s.words !== most ? [divided(s.words!)] : [])], 'Change caption look'); };
  useEffect(() => { let was: Element | null = null; return ed.onFrame(f => {
    const el = list.current; if (!el) return; const i = clips.findLastIndex(c => c.start <= f), now = i >= 0 && clipEnd(clips[i]) > f ? el.children[i] : null; if (now === was) return; was?.classList.remove('now'); now?.classList.add('now'); was = now;
    if (now && ed.playing && !el.contains(document.activeElement)) now.scrollIntoView({ block: 'nearest' });
  }); }, [clips]);
  const file = () => saveAs(new Blob([formatSrt(clips.map(c => ({ start: c.start / p.fps, end: clipEnd(c) / p.fps, text: c.text!.content })))], { type: 'application/x-subrip' }), `${p.name}.srt`);
  return (
    <>
      {job ? <Hearing job={job} /> : !clips.length && <><button type="button" className="btn wide primary" disabled={!e.length} onClick={() => make()}><Icon name="captions" />Make captions</button>{!known && <ListenOptions />}</>}
      <div className="cap-head"><h3>{clips.length ? `${clips.length} ${clips.length === 1 ? 'caption' : 'captions'}` : 'Look'}</h3>
        <MenuButton label="More for captions" icon="more" items={() => [
          { label: 'Import an SRT file', icon: 'upload', run: () => void pickFiles() }, { label: 'Save as an SRT file', icon: 'export', off: !clips.length, run: file }, null,
          { label: 'Make them again from speech', icon: 'captions', off: !e.length || !!job, run: () => make() }, { label: 'Listen again', icon: 'ear', note: 'After changing the language', off: !e.length || !!job, run: () => make(true) }, null,
          { label: 'Delete all captions', icon: 'trash', bad: true, off: !clips.length, run: () => e.do([{ op: 'deleteTrack', track: 'captions' }], 'Delete all captions') }]} /></div>
      <div className="styles caps" role="radiogroup" aria-label="Look">{CAPTION_STYLES.map(s => <CaptionTile key={s.id} s={s} on={s === look} onClick={() => pick(s)} />)}</div>
      {(timed || !clips.length) && <Slider label="Words at once" value={most} min={1} max={10} step={1} onDraft={v => { next.words = v; if (clips.length) e.draft([divided(v)], 'Change caption length'); else e.emit(); }} onCommit={() => e.commit()} />}
      <div className="cues" ref={list}>{clips.map(c => <Cue key={c.id} c={c} fps={p.fps} />)}</div>
    </>
  );
}

const Cue = memo(function Cue({ c, fps }: { c: Clip; fps: number }) {
  const now = c.text!.content, [v, set] = useState(now); useEffect(() => { if (now) set(now); }, [now]);
  const remove = () => ed.do([{ op: 'deleteClips', clips: [c.id] }], 'Delete caption');
  const save = () => { if (v.trim()) ed.commit(writeCaption(ed.history.project, c.id, v).slice(1)); else { ed.discard(); remove(); } };
  // Enter in the middle of a caption divides it at that word.
  const divide = (at: number) => { const w = c.words, n = v.slice(0, at).trim().split(/\s+/).filter(Boolean).length; save(); if (w && n && n < w.length) ed.do([{ op: 'split', at: c.start / fps + (w[n - 1].end + w[n].start) / 2, clips: [c.id] }], 'Divide caption'); };
  return <div>
    <button type="button" title="Go there" onClick={() => { ed.seek(c.start); ed.select([c.id]); }}>{timecode(c.start, fps).slice(0, 5)}</button>
    {/* Selecting on focus keeps "the highlighted caption" and "what Delete acts on" the same thing. */}
    <textarea rows={1} value={v} aria-label="Caption text" onChange={e => { set(e.target.value); if (e.target.value.trim()) ed.draft([{ op: 'updateClips', clips: [c.id], set: { text: { content: e.target.value } } }], 'Edit caption'); }} onFocus={() => { ed.select([c.id]); if (ed.frame < c.start || ed.frame >= clipEnd(c)) ed.seek(c.start); }} onBlur={save}
      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); const t = e.currentTarget, at = t.selectionStart; if (at > 0 && at < v.trimEnd().length) divide(at); t.blur(); } if (e.key === 'Escape') { ed.discard(); set(now); requestAnimationFrame(() => (e.target as HTMLElement).blur()); } }} />
    <IconButton icon="trash" label="Delete caption" onClick={remove} />
  </div>;
});
