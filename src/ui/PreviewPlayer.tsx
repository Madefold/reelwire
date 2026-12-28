import { useRef, useState, type CSSProperties } from 'react';
import { Icon } from './icons.tsx';

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export function PreviewPlayer({ src, audio = false, autoPlay = false }: { src: string; audio?: boolean; autoPlay?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLMediaElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [failed, setFailed] = useState(false);
  function toggle() {
    const el = media.current;
    if (!el) return;
    if (el.paused) {
      if (el.error) el.load();
      void el.play().catch((error) => {
        if (error.name !== "AbortError" && el.isConnected) setFailed(true);
      });
    }
    else el.pause();
  }
  const events = {
    src, autoPlay, preload: 'metadata',
    ref: (el: HTMLMediaElement | null) => { media.current = el; },
    onPlay: () => { setPlaying(true); setFailed(false); },
    onPause: () => setPlaying(false),
    onError: () => setFailed(true),
    onEmptied: () => { setPlaying(false); setTime(0); setDuration(0); setFailed(false); },
    onDurationChange: () => {
      const value = media.current?.duration;
      setDuration(value && Number.isFinite(value) ? value : 0);
    },
    onTimeUpdate: () => setTime(media.current?.currentTime ?? 0),
    onVolumeChange: () => setMuted(!!media.current?.muted),
  };
  return <div className="preview-player" ref={root}>
    {audio ? <audio {...events} /> : <video {...events} playsInline onClick={toggle} />}
    <div className="preview-bar">
      <button type="button" aria-label={playing ? 'Pause preview' : 'Play preview'} onClick={toggle}>
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      <span>{clock(time)}</span>
      <input type="range" aria-label="Seek preview" min={0} max={duration} step={0.01} value={Math.min(time, duration)}
        disabled={!duration} aria-valuetext={clock(time)}
        style={{ '--at': (duration ? time / duration * 100 : 0) + '%' } as CSSProperties}
        onChange={e => { if (media.current) media.current.currentTime = e.currentTarget.valueAsNumber; }} />
      <span>{clock(duration)}</span>
      <button type="button" aria-label={muted ? 'Unmute preview' : 'Mute preview'}
        onClick={() => { if (media.current) media.current.muted = !muted; }}>
        <Icon name={muted ? 'mute' : 'sound'} />
      </button>
      {!audio && document.fullscreenEnabled && <button type="button" aria-label="Toggle fullscreen" onClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void root.current?.requestFullscreen().catch(() => {});
      }}><Icon name="full" /></button>}
    </div>
    {failed && <div role="alert">Preview unavailable. You can still save your file.</div>}
  </div>;
}
