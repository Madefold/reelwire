/** Noise at the level of the last bit of a CD, far too quiet to hear. It keeps the AAC encoder out of its endless loop. Silence stays silent. */
export function dither(data: Float32Array, seed: number, level = 1) {
  let x = seed | 0 || 1; const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 2 ** 32; };
  for (let i = 0; i < data.length; i++) if (data[i] !== 0) data[i] += ((next() + next() - 1) * level) / 32768;
}
