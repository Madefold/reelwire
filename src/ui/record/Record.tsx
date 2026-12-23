import { useEffect, useRef, useState } from 'react';
import { IconButton, Modal, Select, Toggle } from '../controls.tsx';
import { ed, useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { recorder, type What } from './recorder.ts';

const WHATS: { id: What; name: string }[] = [{ id: 'screen', name: 'Screen' }, { id: 'camera', name: 'Camera' }, { id: 'both', name: 'Both' }, { id: 'voice', name: 'Voice' }];
/** Browsers add the numbers of the maker, which tell nobody anything. */
const short = (label: string) => label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '');
const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Calls `f` for every picture the screen shows. */
function useBeat(f: (t: number) => void) { const now = useRef(f); now.current = f; useEffect(() => { let id = 0; const beat = (t: number) => { now.current(t); id = requestAnimationFrame(beat); }; id = requestAnimationFrame(beat); return () => cancelAnimationFrame(id); }, []); }

export function Record() {
  const e = useEd(), r = recorder, going = r.busy, { wish } = r, along = wish.what === 'voice' && going && r.along;
  useEffect(() => { void r.prepare(); const seen = () => void r.prepare(); navigator.mediaDevices?.addEventListener('devicechange', seen); return () => { navigator.mediaDevices?.removeEventListener('devicechange', seen); if (!recorder.busy) recorder.close(); }; }, []);
  if (!r.can) return <Modal title="Record" onClose={() => e.set({ dialog: null })} small><p>This browser cannot record. Chrome and Edge can.</p></Modal>;
  return (
    <Modal title={r.state === 'count' ? 'Get ready' : r.state === 'saving' ? 'Saving' : r.state === 'held' ? 'Paused' : going ? 'Recording' : 'Record'} onClose={() => r.close()} locked={going && (() => r.cancel())} className={`rec ${along ? 'dock' : ''}`}>
      {!going && <div className="rec-kinds" role="radiogroup" aria-label="What to record">{WHATS.map(w => <button type="button" role="radio" key={w.id} aria-checked={wish.what === w.id} disabled={r.state === 'asking'} onClick={() => r.choose({ what: w.id })}><Icon name={w.id === 'voice' ? 'mic' : w.id} size={20} />{w.name}</button>)}</div>}
      <Look />
      {going ? <Bar /> : <Choices />}
    </Modal>
  );
}

/** What is being recorded, as well as it can be shown. */
function Look() {
  const { wish, state, films, shares, problem, left } = recorder, going = recorder.busy;
  return (
    <div className={`rec-look ${wish.what}`}>
      {shares && <div className="rec-screen"><Icon name="screen" size={44} /><span>{going ? 'Your screen' : 'You choose the screen or window next'}</span></div>}
      {films && <Live stream={recorder.camera} />}
      {wish.what === 'voice' && <Wave />}
      {problem && !going && <div className="rec-problem" role="alert"><p>{problem}</p><button type="button" className="btn" onClick={() => void recorder.prepare()}>Try again</button></div>}
      {state === 'count' && <div className="rec-count" role="status">{left || 1}</div>}
    </div>
  );
}
/** People know themselves from the mirror, so the preview is one. The recording is not. */
function Live({ stream }: { stream: MediaStream | null }) { const ref = useRef<HTMLVideoElement>(null); useEffect(() => { ref.current!.srcObject = stream; }, [stream]); return <video ref={ref} autoPlay muted playsInline aria-label="Your camera" />; }

function Choices() {
  const r = recorder, { wish } = r, live = (s: MediaStream | null, list: MediaDeviceInfo[], id: string) => { const own = s?.getTracks()[0]?.getSettings(); return list.find(d => d.deviceId === id || d.deviceId === own?.deviceId)?.deviceId ?? list.find(d => d.groupId === own?.groupId)?.deviceId ?? list[0]?.deviceId ?? ''; }, pick = (list: MediaDeviceInfo[]) => list.map(d => ({ id: d.deviceId, name: short(d.label) }));
  const mic = wish.mic === 'none' && wish.what !== 'voice' ? 'none' : live(r.voice, r.mics, wish.mic), mics = [...pick(r.mics), ...(wish.what === 'voice' ? [] : [{ id: 'none', name: 'No microphone' }])], ready = r.state === 'ready' && (!r.films || !!r.camera) && (wish.what !== 'voice' || !!r.voice);
  return (
    <>
      {r.films && r.cams.length > 1 && <Select label="Camera" value={live(r.camera, r.cams, wish.cam)} options={pick(r.cams)} onChange={cam => r.choose({ cam })} />}
      {mics.length > (wish.what === 'voice' ? 1 : 0) && <Select label="Microphone" value={mic} options={mics} onChange={id => r.choose({ mic: id })} />}
      {r.voice && wish.what !== 'voice' && <Level />}
      {r.shares && <div className="field"><label>Computer sound</label><Toggle label="Computer sound" on={wish.sound} onChange={sound => r.choose({ sound })} /></div>}
      {wish.what === 'voice' && ed.frame < ed.length - 1 && <div className="field"><label>Play the video while you talk</label><Toggle label="Play the video while you talk" on={wish.along} onChange={along => r.choose({ along })} /></div>}
      <button type="button" className="btn primary wide" data-first disabled={!ready} onClick={() => void r.start()}><Icon name="rec" />Start</button>
    </>
  );
}

function Bar() {
  const { state, hint, voice, wish } = recorder, clock = useRef<HTMLSpanElement>(null), stop = useRef<HTMLButtonElement>(null), on = state === 'on' || state === 'held';
  useBeat(() => { const s = time(recorder.seconds); if (clock.current && clock.current.textContent !== s) clock.current.textContent = s; });
  // Whoever has said everything presses Space.
  useEffect(() => { if (state === 'on') stop.current?.focus({ focusVisible: false } as FocusOptions); }, [state]);
  if (state === 'count') return <button type="button" className="btn wide" onClick={() => recorder.cancel()}>Cancel</button>;
  return (
    <>
      <div className="rec-bar">
        <i className={state === 'on' ? 'on' : ''} /><span ref={clock} role="timer">0:00</span>{voice && wish.what !== 'voice' ? <Level bare /> : <span className="grow" />}
        <IconButton icon="trash" label="Throw away" disabled={!on} onClick={() => void recorder.discard()} />
        <button type="button" className="btn" disabled={!on} onClick={() => void recorder.pause()}><Icon name={state === 'held' ? 'rec' : 'pause'} />{state === 'held' ? 'Go on' : 'Pause'}</button>
        <button type="button" ref={stop} className="btn primary" disabled={!on} onClick={() => void recorder.stop()}><Icon name="stop" />Stop</button>
      </div>
      {hint && <p className="note" role="status">{hint}</p>}
    </>
  );
}

/** How loud the microphone is. Says so when it stays silent, because nobody wants to find that out afterwards. */
function Level({ bare }: { bare?: boolean }) {
  const bar = useRef<HTMLElement>(null), since = useRef(0), [silent, set] = useState(false);
  useBeat(t => { const v = recorder.level(); if (bar.current) bar.current.style.scale = `${v.toFixed(3)} 1`; if (v > 0.12 || !since.current) since.current = t; const s = t - since.current > 4000; if (s !== silent) set(s); });
  const meter = <span className="level" aria-hidden="true"><b ref={bar} /></span>; if (bare) return <span className="grow">{meter}</span>;
  return <div className="field"><label /><span className="grow">{meter}{silent && <span className="note" role="status">No sound comes from this microphone</span>}</span></div>;
}

function Wave() {
  const ref = useRef<HTMLCanvasElement>(null), bars = useRef<number[]>([]), last = useRef(0), top = useRef(0);
  useBeat(t => {
    top.current = Math.max(top.current, recorder.level()); if (t - last.current < 45) return; last.current = t; if (recorder.state !== 'held') bars.current.push(top.current); top.current = 0;
    const c = ref.current; if (!c) return; const k = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight, g = c.getContext('2d')!, n = Math.floor(w / 5); if (c.width !== Math.round(w * k) || c.height !== Math.round(h * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); } bars.current = bars.current.slice(-n);
    g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = getComputedStyle(c).color; bars.current.forEach((v, i) => { const y = Math.max(3, v * v * h * 0.86); g.beginPath(); g.roundRect(w - (bars.current.length - i) * 5, (h - y) / 2, 3, y, 1.5); g.fill(); });
  });
  return <canvas ref={ref} className="rec-wave" role="img" aria-label="Your voice" />;
}
