import type { Op } from './ops.ts';

const BEAT = 0.6;
/** A 12 second title sequence made only of generators and text, so the first try needs no download. */
export function sampleOps(music?: string): Op[] {
  const T = (n: number) => n * BEAT, g = (id: string, a: number, b: number, type: string, params: Record<string, string | number>): Op => ({ op: 'addClip', id, type: 'generator', at: T(a), duration: T(b - a), track: 'main', generator: { type, params } });
  const t = (id: string, a: number, b: number, content: string, extra: Record<string, unknown>): Op => ({ op: 'addClip', id, type: 'text', at: T(a), duration: T(b - a), text: { content, ...(extra.text as object) }, ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'text')) } as Op);
  return [
    { op: 'setProject', name: 'Sample: Night market', width: 1920, height: 1080, fps: 30, background: '#0f1114' },
    g('shot1', 0, 6, 'waves', { back: '#f2c879', front: '#7a2e2e', layers: 6, speed: 0.5 }),
    g('shot2', 6, 10, 'dots', { back: '#1c2b3a', ink: '#f2a65a', count: 22 }),
    g('shot3', 10, 15, 'gradient', { from: '#143642', to: '#e07a5f', angle: 60, drift: 0.8 }),
    g('shot4', 15, 20, 'waves', { back: '#1d2433', front: '#e8a64c', layers: 5, speed: 0.7 }),
    t('title', 1, 5.5, 'Night market', { textStyle: 'title', text: { size: 21, color: '#fff6e5', uppercase: true }, animIn: { type: 'rise', duration: 0.6 }, animOut: { type: 'fade', duration: 0.3 } }),
    t('when', 2, 5.5, 'Every Friday, from sunset', { textStyle: 'headline', text: { size: 4.6, weight: 600, color: '#fff6e5', letterSpacing: 0 }, y: 0.17, animIn: { type: 'fade', duration: 0.5 }, animOut: { type: 'fade', duration: 0.3 } }),
    t('eat', 6.5, 9.7, 'Eat', { textStyle: 'editorial', text: { size: 30, color: '#ffffff' }, animIn: { type: 'pop', duration: 0.4 } }),
    t('stay', 10.5, 14.7, 'Stay late', { textStyle: 'handwritten', text: { size: 26, color: '#fff6e5' }, rotation: -5, animIn: { type: 'type', duration: 0.9 } }),
    t('end', 16, 20, 'See you there', { textStyle: 'title', text: { size: 17, color: '#fff6e5', uppercase: true }, animIn: { type: 'zoom', duration: 0.5 }, animOut: { type: 'fade', duration: 0.6 } }),
    { op: 'setTransition', clip: 'shot2', type: 'iris', duration: 0.6 }, { op: 'setTransition', clip: 'shot3', type: 'slide', duration: 0.5 }, { op: 'setTransition', clip: 'shot4', type: 'dissolve', duration: 0.8 },
    { op: 'addClip', id: 'finish', type: 'adjustment', at: 0, duration: T(20) }, { op: 'addEffect', clips: ['finish'], type: 'grain', params: { amount: 0.22 } }, { op: 'addEffect', clips: ['finish'], type: 'vignette', params: { amount: 0.4 } },
    ...(music ? [{ op: 'addClip', id: 'music', media: music, at: 0, track: 'audio1', volume: 0.8, fadeOut: 1 } as Op] : []),
  ];
}

/** Synthesises the sample's soundtrack: a soft kick, a shaker and plucked chords at 100 beats a minute. */
export function sampleMusic(): Blob {
  const rate = 32000, n = Math.round(20 * BEAT * rate), out = new Float32Array(n), add = (at: number, len: number, f: (t: number) => number) => { const a = Math.round(at * rate), m = Math.round(len * rate); for (let i = 0; i < m && a + i < n; i++) out[a + i] += f(i / rate); };
  let seed = 7; const noise = () => ((seed = (seed * 16807) % 2147483647) / 1073741823.5) - 1, hz = (m: number) => 440 * 2 ** ((m - 69) / 12), chords = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 55, 60, 64], [55, 59, 62, 65]];
  for (let b = 0; b < 20; b++) {
    if (b % 2 === 0 || b % 8 === 7) add(b * BEAT, 0.3, t => Math.sin(2 * Math.PI * (48 * t + 6 * (1 - Math.exp(-t * 30)))) * Math.exp(-t * 11) * 0.75);
    for (const h of [0, 0.5]) add((b + h) * BEAT, 0.06, t => noise() * Math.exp(-t * 90) * (h ? 0.13 : 0.06));
    const ch = chords[Math.floor(b / 4) % 4]; if (b % 4 === 0) add(b * BEAT, BEAT * 4, t => Math.sin(2 * Math.PI * hz(ch[0] - 12) * t) * Math.min(1, t * 40) * Math.exp(-t * 0.9) * 0.24);
    for (let k = 0; k < 2; k++) { const f = hz(ch[(b * 2 + k) % 4] + 12); add((b + k / 2) * BEAT, 0.9, t => (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t * 8)) * Math.exp(-t * 5) * Math.min(1, t * 400) * 0.14); }
  }
  const v = new DataView(new ArrayBuffer(44 + n * 2)), w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, out[i])) * 32000, true);
  return new Blob([v.buffer], { type: 'audio/wav' });
}
