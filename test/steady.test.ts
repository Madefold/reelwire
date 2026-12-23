import { expect, it } from 'vitest';
import { steady } from '../src/ui/speech/steady.ts';

const DATA = Uint8Array.from({ length: 3e6 }, (_, i) => i % 251);
/** A server whose connections break after so many bytes. */
function server(breaks: (number | 'refuse' | 503)[], ranges = true) {
  const asked: string[] = [];
  return { asked, get: async (_: string | URL, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('range') ?? '', from = ranges ? Number(range.match(/\d+/)?.[0] ?? 0) : 0, how = breaks.shift(); asked.push(range);
    if (how === 'refuse') throw new TypeError('Failed to fetch'); if (how === 503) return new Response('busy', { status: 503 });
    let at = from; const stop = typeof how === 'number' ? from + how : Infinity;
    return new Response(new ReadableStream({ pull(c) { if (at >= stop) return c.error(new TypeError('network error')); if (at >= DATA.length) return c.close(); const to = Math.min(at + 65536, DATA.length, stop); c.enqueue(DATA.slice(at, to)); at = to; } }), { status: from ? 206 : 200, headers: { 'content-length': String(DATA.length - from) } });
  } };
}
const load = async (s: ReturnType<typeof server>) => new Uint8Array(await (await steady(s.get, 1)('x')).arrayBuffer());

it('a download goes on where the connection broke', async () => { const s = server([1e6, 5e5]), got = await load(s); expect(got.length).toBe(DATA.length); expect(got).toEqual(DATA); expect(s.asked).toEqual(['', 'bytes=1000000-', 'bytes=1500000-']); });
it('a server that is busy or out of reach is asked again', async () => { const s = server(['refuse', 503]); expect((await load(s)).length).toBe(DATA.length); expect(s.asked.length).toBe(3); });
it('gives up when nothing helps, and never mixes up a file', async () => {
  await expect(load(server(Array(9).fill('refuse')))).rejects.toThrow(/fetch/); await expect(load(server(Array(20).fill(0)))).rejects.toThrow(); await expect(load(server([1e6], false))).rejects.toThrow(/network/);
});
