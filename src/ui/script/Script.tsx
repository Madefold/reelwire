import { useEffect, useMemo, useRef, useState } from 'react';
import { joinWords } from '../../core/captions.ts';
import { cleanUp, paragraphs } from '../../core/script.ts';
import { chosen } from '../../core/shorts.ts';
import { pickFiles } from '../actions.ts';
import { IconButton, Toggle } from '../controls.tsx';
import { ed, saveAs, useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { nice } from '../keys.ts';
import { MenuButton } from '../pop.tsx';
import { make } from '../speech/Captions.tsx';
import { languageName } from '../speech/languages.ts';
import { edit } from '../shorts/shorts.ts';
import { Hearing, ListenOptions, Unheard, hear, hearing } from '../speech/Listen.tsx';
import { FINDS, script } from './state.ts';
import { Text } from './Text.tsx';

const seconds = (s: number) => `${s.toFixed(1)} s`, focusText = () => { const go = () => document.querySelector<HTMLElement>('.words')?.focus({ preventScroll: true }); go(); requestAnimationFrame(go); };

/** The video as text. What happens to the words happens to the video. */
export function ScriptTab() {
  const e = useEd(), words = script.words, job = hearing(), [again, setAgain] = useState(false), { gone, kept } = script.finds;
  useEffect(() => {
    const find = (ev: KeyboardEvent) => { if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey || ev.key.toLowerCase() !== 'f' || document.querySelector('dialog[open], .pop') || !script.words.length) return; ev.preventDefault(); script.tidy = null; script.query ??= ''; ed.emit(); document.querySelector<HTMLInputElement>('.find-bar input')?.select(); };
    addEventListener('keydown', find); return () => { removeEventListener('keydown', find); script.moving = script.fixing = script.query = script.tidy = null; };
  }, []);
  if (!e.length) return <div className="script"><div className="script-start"><p>Your video as text. Delete a word here, and it is gone from the video.</p><button type="button" className="btn wide" onClick={() => void pickFiles({ place: true })}><Icon name="plus" />Import a video</button></div></div>;
  if (!words.length) return <div className="script"><div className="script-start">{job ? <Hearing job={job} /> : <><p>Your video as text. Delete a word here, and it is gone from the video.</p><button type="button" className="btn wide primary" onClick={() => hear()}><Icon name="ear" />Turn speech into text</button><ListenOptions /></>}</div></div>;
  return (
    <div className="script">
      {script.tidy ? <CleanUp /> : script.query !== null ? <Find /> : <div className="script-head"><button type="button" className="btn" disabled={!!job} onClick={() => { setAgain(false); script.start(); }}><Icon name="wand" />Clean up</button><span className="grow" /><IconButton icon="search" label="Find in the script" keys="Ctrl+F" onClick={() => { script.query = ''; ed.emit(); }} /><More again={() => setAgain(true)} busy={!!job} /></div>}
      {job ? <div className="script-note"><Hearing job={job} /></div> : again ? <div className="script-note"><ListenOptions /><p className="note">This replaces the text, also what you corrected.</p><div className="answers"><button type="button" className="btn small" onClick={() => setAgain(false)}>Cancel</button><button type="button" className="btn small primary" onClick={() => { setAgain(false); hear({ again: true }); }}>Listen again</button></div></div>
        : !script.tidy && <Unheard className="script-note" />}
      <div className="script-scroll"><Text gone={gone} kept={kept} /></div>
      <Foot />
    </div>
  );
}

/** What can be done with the selected words. */
function Foot() {
  const e = useEd(), n = script.count, one = script.runs.length === 1, w = script.words, [a, b] = script.runs[0] ?? [], at = (s: number) => Math.round(s * e.project.fps), on = e.playing && one && e.part?.from === at(w[a].start);
  if (script.moving) return <div className="script-foot"><span className="grow">Click where the words go</span><button type="button" className="btn small" onClick={() => { script.letGo(); focusText(); }}>Cancel</button></div>;
  if (!n || script.tidy) return localStorage.getItem('reelwire.script') || script.tidy ? <p className="sr" role="status" /> : <div className="script-foot"><span className="note">Select words and press {nice('Delete')} to cut them out of the video.</span></div>;
  return <div className="script-foot"><span className="grow">{n} {n === 1 ? 'word' : 'words'}, {seconds(script.seconds)}</span><span className="sr" role="status">{script.text.slice(0, 80)}</span><IconButton icon={on ? 'pause' : 'play'} label="Play these words" disabled={!one} onClick={() => { if (on) e.pause(); else e.playPart(at(w[a].start), at(w[b].end)); }} /><IconButton icon="pencil" label="Correct" keys="Enter" disabled={!one} onClick={() => script.fix()} />{!e.project.short && <IconButton icon="shorts" label="Make a short of these words" disabled={!one || script.seconds < 2} onClick={() => edit(chosen(e.project, a, b + 1))} />}<button type="button" className="btn small" title={nice('Cut them out of the video  (Del)')} onClick={() => { script.remove(); focusText(); }}><Icon name="trash" />Delete</button></div>;
}

function CleanUp() {
  const p = ed.project, o = script.tidy!, { gone } = script.finds, alone = useMemo(() => FINDS.map(f => cleanUp(p, { [f.id]: true }, ed.levels)), [p, ed.levels.size]), sum = (k?: string) => gone.reduce((s, c) => (!k || c.kind === k ? s + c.to - c.from : s), 0), any = alone.some(l => l.length);
  const close = () => { script.stop(); focusText(); };
  return <div className="tidy" onKeyDown={ev => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } }}>
    <div className="script-head"><h2>Clean up</h2><span className="grow" /><IconButton icon="close" label="Close" onClick={close} /></div>
    {any ? <>{FINDS.map((f, i) => { const n = o[f.id] ? gone.filter(c => c.kind === f.kind).length : alone[i].length; return <div className="field" key={f.id}><label>{f.name}</label><span className={o[f.id] && n ? '' : 'off'}>{n || 'None'}{o[f.id] && n ? `, ${seconds(sum(f.kind))}` : ''}</span>{n > 0 && <Toggle label={f.name} on={o[f.id]} onChange={v => { script.tidy = { ...o, [f.id]: v }; ed.emit(); }} />}</div>; })}
      <button type="button" className="btn wide primary" disabled={!gone.length} onClick={() => { script.clean(); focusText(); }}>Take out {seconds(sum())}</button><p className="note">Click something marked in the text to keep it.</p></>
      : <p className="note">Nothing to clean up. There are no long pauses, filler words or repeated words.</p>}
  </div>;
}

function Find() {
  const e = useEd(), hits = script.hits, ref = useRef<HTMLInputElement>(null), q = script.query ?? '', at = script.runs.length === 1 ? hits.findIndex(h => h[0] === script.runs[0][0] && h[1] === script.runs[0][1]) : -1;
  useEffect(() => { ref.current!.focus(); }, []);
  const go = (i: number) => { const h = hits[(i + hits.length) % hits.length]; if (h) { script.choose([h]); script.go(h[0]); } }, close = () => { script.query = null; e.emit(); focusText(); };
  const type = (v: string) => { script.query = v; const now = script.hits, from = script.runs[0]?.[0] ?? script.now(), h = now.find(x => x[0] >= from) ?? now[0]; if (h) { script.choose([h]); script.go(h[0]); } else script.choose([]); };
  return <div className="script-head find-bar"><input ref={ref} type="text" aria-label="Find in the script" placeholder="Find" value={q} onChange={ev => type(ev.target.value)} onKeyDown={ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); go(at < 0 ? 0 : at + (ev.shiftKey ? -1 : 1)); } else if (ev.key === 'Escape') close(); }} />
    <span className="many" role="status">{q.trim() ? (hits.length ? `${at < 0 ? '' : `${at + 1} of `}${hits.length}` : 'None') : ''}</span><IconButton icon="up" label="Previous" keys="Shift+Enter" disabled={!hits.length} onClick={() => go(at - 1)} /><IconButton icon="down" label="Next" keys="Enter" disabled={!hits.length} onClick={() => go(at + 1)} />
    <button type="button" className="btn small" disabled={!hits.length} onClick={() => { script.choose(hits); focusText(); }}>Select all</button><IconButton icon="close" label="Close" onClick={close} /></div>;
}

function More({ again, busy }: { again: () => void; busy: boolean }) {
  const p = ed.project, words = script.words, text = () => paragraphs(words).map(([a, b]) => joinWords(words.slice(a, b))).join('\n\n'), heard = [...new Set(p.media.flatMap(m => (m.words?.length && m.language ? [languageName(m.language)] : [])))], captions = p.tracks.some(t => t.id === 'captions' && t.clips.length);
  return <MenuButton label="More for the script" icon="more" items={() => [
    { label: 'Copy the text', icon: 'copy', run: () => void navigator.clipboard.writeText(text()).then(() => ed.toast('The text is in the clipboard.')) }, { label: 'Save as a text file', icon: 'export', run: () => saveAs(new Blob([text()], { type: 'text/plain' }), `${p.name}.txt`) }, null,
    { label: captions ? 'Go to the captions' : 'Make captions', icon: 'captions', off: busy, run: () => { ed.set({ lib: 'captions' }); if (!captions) make(); } }, { label: 'Listen again', icon: 'ear', note: heard.length ? `Heard as ${heard.join(' and ')}` : undefined, off: busy, run: again }]} />;
}
