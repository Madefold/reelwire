/** TAR archives, the format of project backups. Every computer can open them, also without Reelwire. */

const BLOCK = 512, HUGE = 8 ** 11, writer = new TextEncoder(), reader = new TextDecoder();
const padded = (n: number) => Math.ceil(n / BLOCK) * BLOCK;

function header(name: string, size: number, type: string, time: number): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(BLOCK), put = (s: string, at: number) => b.set(writer.encode(s), at), octal = (n: number, digits: number) => n.toString(8).padStart(digits, '0');
  put(name.replace(/[^\x20-\x7e]/g, '_').slice(0, 99), 0); put('0000644\0', 100); put('0000000\0', 108); put('0000000\0', 116); put(octal(size < HUGE ? size : 0, 11), 124); put(octal(Math.floor(time / 1000), 11), 136); put(type, 156); put('ustar\x0000', 257);
  b.fill(32, 148, 156); put(`${octal(b.reduce((n, v) => n + v, 0), 6)}\0`, 148); return b;
}
/** One line of extra facts about a file. It begins with its own length, and that length counts itself. */
function fact(key: string, value: string): string { const rest = writer.encode(` ${key}=${value}\n`).length; let n = rest; while (n !== rest + String(n).length) n = rest + String(n).length; return `${n} ${key}=${value}\n`; }

/** What comes after a file, so that the next one begins at a whole block. */
export const tail = (size: number) => new Uint8Array(padded(size) - size);
/** What comes before a file. Names that are long or not plain English, and sizes from 8 GB up, need extra facts. */
export function lead(name: string, size: number, time: number): Uint8Array<ArrayBuffer>[] {
  const more = (/^[\x20-\x7e]{1,99}$/.test(name) ? '' : fact('path', name)) + (size < HUGE ? '' : fact('size', String(size))), own = header(name, size, '0', time); if (!more) return [own];
  const facts = writer.encode(more); return [header('PaxHeader', facts.length, 'x', time), facts, tail(facts.length), own];
}
/** What the archive ends with. */
export const END = new Uint8Array(BLOCK * 2);

export interface Entry { name: string; /** Where its content begins in the archive. */ from: number; size: number }
/** Finds the files in an archive without reading what is in them. Archives that other programs packed can be read too. */
export async function entries(size: number, read: (from: number, to: number) => Promise<Uint8Array>): Promise<Entry[]> {
  const out: Entry[] = []; let at = 0, name = '', long: number | null = null;
  while (at + BLOCK <= size) {
    const h = await read(at, at + BLOCK); if (h.every(v => !v)) return out;
    const text = (from: number, n: number) => reader.decode(h.subarray(from, from + n)).replace(/\0[^]*$/, ''), number = (from: number, n: number) => (h[from] & 128 ? h.subarray(from + 1, from + n).reduce((v, b) => v * 256 + b, 0) : parseInt(text(from, n).trim() || '0', 8));
    if (h.reduce((n, v, i) => n + (i >= 148 && i < 156 ? 32 : v), 0) !== number(148, 8)) throw new Error('This file is damaged, or it is not a backup.');
    const type = String.fromCharCode(h[156] || 48), own = type === 'x' || type === 'L' ? null : long, bytes = own ?? number(124, 12); at += BLOCK; if (at + bytes > size) break;
    if (type === 'x' || type === 'L') {
      if (bytes > 1 << 20) throw new Error('This file is damaged, or it is not a backup.'); const d = await read(at, at + bytes);
      if (type === 'L') name = reader.decode(d).replace(/\0+$/, ''); else for (let i = 0; i < d.length;) { const gap = d.indexOf(32, i), n = Number(reader.decode(d.subarray(i, gap))); if (gap < i || !(n > gap - i)) break; const [, key, value] = /^([^=]*)=([^]*)\n$/.exec(reader.decode(d.subarray(gap + 1, i + n))) ?? []; if (key === 'path') name = value; else if (key === 'size') long = Number(value); i += n; }
    } else if (type !== 'g') { if (type === '0' || type === '7') { const folder = text(257, 6) === 'ustar' ? text(345, 155) : ''; out.push({ name: name || (folder ? `${folder}/` : '') + text(0, 100), from: at, size: bytes }); } name = ''; long = null; }
    at += padded(bytes);
  }
  throw new Error('This backup is not complete. Copy it again from where it came from.');
}
