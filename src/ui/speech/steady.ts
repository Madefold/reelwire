type Fetch = (url: string | URL, init?: RequestInit) => Promise<Response>;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Large files over a weak connection: tries again, and goes on where the download stopped instead of starting over. */
export function steady(get: Fetch, pause = 1000, most = 5): Fetch {
  const ask = async (url: string | URL, init?: RequestInit) => { for (let n = 1; ; n++) { try { const r = await get(url, init); if (r.status < 500 || n >= most) return r; } catch (e) { if (n >= most || init?.signal?.aborted) throw e; } await wait(pause * 2 ** (n - 1)); } };
  return async (url, init) => {
    const first = await ask(url, init), size = Number(first.headers.get('content-length')); if (!first.ok || !first.body || first.headers.get('content-encoding') || !(size > 1e6)) return first;
    let reader = first.body.getReader(), at = 0, failed = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        for (;;) {
          try {
            const { done, value } = await reader.read(); if (value) { at += value.length; failed = 0; return c.enqueue(value); }
            if (done && at >= size) return c.close(); throw new Error('The download ended too early');
          } catch (e) {
            if (++failed >= most) return c.error(e); await wait(pause * 2 ** (failed - 1));
            const headers = new Headers(init?.headers); headers.set('Range', `bytes=${at}-`); const next = await ask(url, { ...init, headers }).catch(() => null); if (next?.status !== 206 || !next.body) return c.error(e); reader = next.body.getReader();
          }
        }
      },
      cancel: reason => reader.cancel(reason),
    });
    return new Response(body, { status: 200, headers: first.headers });
  };
}
