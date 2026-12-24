import { AudioSampleSink } from 'mediabunny';
import type { MediaPool } from './media.ts';

/** What the ear makes of sound before it judges how loud it is: more of the high tones, less of the rumble (the K curve of ITU-R BS.1770). */
function ear(rate: number) {
  const curve = (hz: number, q: number, db: number) => { const k = Math.tan((Math.PI * hz) / rate), h = 10 ** (db / 20), b = h ** 0.4996667741545416, a0 = 1 + k / q + k * k; return { a0, k, q, h, b }; };
  const s = curve(1681.974450955533, 0.7071752369554196, 3.999843853973347), r = curve(38.13547087602444, 0.5003270373238773, 0);
  const f = [(s.h + (s.b * s.k) / s.q + s.k * s.k) / s.a0, (2 * (s.k * s.k - s.h)) / s.a0, (s.h - (s.b * s.k) / s.q + s.k * s.k) / s.a0, (2 * (s.k * s.k - 1)) / s.a0, (1 - s.k / s.q + s.k * s.k) / s.a0, (2 * (r.k * r.k - 1)) / r.a0, (1 - r.k / r.q + r.k * r.k) / r.a0], z = [0, 0, 0, 0];
  return (x: number) => { const y = f[0] * x + z[0]; z[0] = f[1] * x - f[3] * y + z[1]; z[1] = f[2] * x - f[4] * y; const w = y + z[2]; z[2] = -2 * y - f[5] * w + z[3]; z[3] = y - f[6] * w; return w; };
}

/** `levels`: peak and average every 10 ms, for waveforms and pauses. `power`: what the ear gets every 100 ms, both sides together. */
export interface Measured { levels: Float32Array<ArrayBuffer>; power: Float32Array<ArrayBuffer> }
/** Listens to a whole file once. */
export async function measure(pool: MediaPool, id: string): Promise<Measured> {
  const { audio } = await pool.open(id); if (!audio) return { levels: new Float32Array(0), power: new Float32Array(0) };
  const rate = audio.sampleRate, step = rate / 100, n = Math.ceil((await audio.computeDuration()) * 100), levels = new Float32Array(n * 2), power = new Float32Array(Math.ceil(n / 10)), count = new Float32Array(n), sums: Float32Array[] = [], ears = [ear(rate), ear(rate)]; let buf = new Float32Array(0);
  for await (const s of new AudioSampleSink(audio).samples()) {
    const len = s.numberOfFrames, at = Math.round(s.timestamp * rate), one = s.numberOfChannels === 1; if (buf.length < len) buf = new Float32Array(len);
    for (let c = 0; c < s.numberOfChannels; c++) {
      s.copyTo(buf, { planeIndex: c, format: 'f32-planar' }); const sum = (sums[c] ??= new Float32Array(n)), hear = ears[c];
      for (let i = 0; i < len; i++) { const b = Math.floor((at + i) / step), v = buf[i], w = hear ? hear(v) : 0; if (b < 0 || b >= n) continue; const a = v < 0 ? -v : v; if (a > levels[b * 2]) levels[b * 2] = a; sum[b] += v * v; power[Math.floor(b / 10)] += (one ? 2 : 1) * w * w; if (!c) count[b]++; }
    }
    s.close();
  }
  for (let b = 0; b < n; b++) if (count[b]) levels[b * 2 + 1] = Math.sqrt(sums.reduce((m, q) => Math.max(m, q[b]), 0) / count[b]);
  for (let i = 0; i < power.length; i++) { let k = 0; for (let b = i * 10; b < Math.min(n, i * 10 + 10); b++) k += count[b]; power[i] = k ? power[i] / k : 0; }
  return { levels, power };
}
