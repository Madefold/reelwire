import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { WebSocketServer, type WebSocket } from 'ws';
import type { FromEditor, Provider, ProviderInfo, ToEditor, ToolResult } from '../shared/tools.ts';
import { version as VERSION } from '../../package.json';
import { runAgent } from './run.ts';

export { VERSION };
export const PORT = Number(process.env.REELWIRE_PORT || 4717);
export const HOME = process.env.REELWIRE_HOME || join(homedir(), '.reelwire');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.m4v': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif' };
const MEDIA = /\.(mp4|m4v|mov|webm|mkv|mp3|wav|m4a|aac|flac|ogg|opus|png|jpe?g|webp|gif|avif|svg|bmp|hei[cf]|srt|vtt|ttf|otf|woff2?)$/i;
const EXPORTS = ['.mp4', '.webm', '.gif', '.mp3', '.wav'];
const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) });
const tidy = (p: string) => (p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p);

/** A secret only this user's processes can read. Agents present it; web pages never see it. */
export function token(): string {
  const f = join(HOME, 'token');
  if (existsSync(f)) return readFileSync(f, 'utf8').trim();
  mkdirSync(HOME, { recursive: true, mode: 0o700 }); const t = randomBytes(24).toString('hex'); writeFileSync(f, t, { mode: 0o600 }); return t;
}
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function onPath(cmd: string): string | null {
  for (const d of (process.env.PATH ?? '').split(delimiter)) for (const e of process.platform === 'win32' ? ['.cmd', '.exe', ''] : ['']) if (d && existsSync(join(d, cmd + e))) return join(d, cmd + e);
  return null;
}
export function openBrowser(url: string) {
  if (process.env.REELWIRE_NO_OPEN) return;
  const [c, a] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(c as string, a as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

export interface HubOptions { port?: number; web: string; cli: string[]; /** Started by a person, or by an agent whose session may end at any time. */ by?: 'app' | 'agent'; /** A hosted copy of the editor that may also connect, such as https://example.com. */ site?: string }
export interface Hub { url: string; port: number; close(): void; call(agent: string, tool: string, args: Record<string, unknown>): Promise<ToolResult>; join(name: string): () => void; ready: () => boolean }

/** Sits between agents and the open editor tab. Holds no project data. Rejects with EADDRINUSE when one already runs. */
export function startHub(o: HubOptions): Promise<Hub> {
  const port = o.port ?? PORT, secret = token(), origins = new Set([`http://localhost:${port}`, `http://127.0.0.1:${port}`, ...(process.env.REELWIRE_ORIGINS ?? '').split(',').filter(Boolean), ...(o.site ? [o.site] : [])]);
  const editors: { ws: WebSocket; seen: number; project: string; origin?: string }[] = [], agents = new Map<string, string>(), downloads = new Map<string, string>(), uploads = new Map<string, { path: string; overwrite: boolean }>();
  const waiting = new Map<number, { ok: (r: ToolResult) => void; ws: WebSocket }>(), runs = new Map<string, { child: { kill(): void }; ws: WebSocket }>(); let n = 0;
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  const allowed = (r: IncomingMessage) => hosts.has(r.headers.host ?? '') && (!r.headers.origin || origins.has(r.headers.origin));

  const server = createServer((req, res) => void handle(req, res).catch(e => { if (!res.headersSent) res.writeHead(500); res.end(String((e as Error).message)); }));
  async function handle(req: IncomingMessage, res: ServerResponse) {
    // The Host check stops other sites from reaching us through a DNS name that points at this machine.
    if (!allowed(req)) { res.writeHead(403).end('Not allowed'); return; }
    const url = new URL(req.url ?? '/', `http://localhost:${port}`), base: Record<string, string> = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'cross-origin', 'X-Content-Type-Options': 'nosniff' };
    if (req.headers.origin) { base['Access-Control-Allow-Origin'] = req.headers.origin; base['Access-Control-Allow-Methods'] = 'GET, PUT'; base.Vary = 'Origin'; }
    if (req.method === 'OPTIONS') { res.writeHead(204, base).end(); return; }
    if (url.pathname === '/health') { res.writeHead(200, { ...base, 'Content-Type': 'application/json' }).end(JSON.stringify({ app: 'reelwire', version: VERSION, editors: editors.length, by: o.by ?? 'app' })); return; }
    // Lets a hosted copy in, or shuts it out again. Only a program that can read the secret may ask, never a web page.
    if (url.pathname === '/site' && (req.method === 'PUT' || req.method === 'DELETE')) {
      const site = url.searchParams.get('origin') ?? ''; if (req.headers.origin || !same(String(req.headers['x-reelwire-token'] ?? ''), secret) || !/^https:\/\/[^/]+$/.test(site)) { res.writeHead(403, base).end('Not allowed'); return; }
      if (req.method === 'PUT') origins.add(site); else { origins.delete(site); for (const e of editors) if (e.origin === site) e.ws.close(); } res.writeHead(200, base).end('ok'); return;
    }
    const [, area, key] = url.pathname.split('/');
    if (area === 'media' && req.method === 'GET') {
      const p = downloads.get(key); if (!p) { res.writeHead(404, base).end(); return; }
      res.writeHead(200, { ...base, 'Content-Type': TYPES[extname(p).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': statSync(p).size }); await pipeline(createReadStream(p), res); return;
    }
    if (area === 'upload' && req.method === 'PUT') {
      const u = uploads.get(key); uploads.delete(key); if (!u) { res.writeHead(404, base).end(); return; }
      mkdirSync(dirname(u.path), { recursive: true }); const part = `${u.path}.${key.slice(0, 6)}.part`;
      try { await pipeline(req, createWriteStream(part, { flags: 'wx' })); if (existsSync(u.path) && !u.overwrite) throw new Error(`${u.path} already exists`); renameSync(part, u.path); } catch (e) { rmSync(part, { force: true }); throw e; }
      res.writeHead(200, base).end('saved'); return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, base).end(); return; }
    let decoded: string; try { decoded = decodeURIComponent(url.pathname); } catch { res.writeHead(400, base).end('Bad path'); return; }
    let f = normalize(join(o.web, decoded)); if (f !== o.web && !f.startsWith(o.web + sep)) { res.writeHead(403, base).end(); return; }
    if (!existsSync(f) || statSync(f).isDirectory()) { if (url.pathname.startsWith('/assets/')) { res.writeHead(404, base).end(); return; } f = join(o.web, 'index.html'); } // A part of another version must not get the page instead.
    if (!existsSync(f)) { res.writeHead(500, base).end('The editor has not been built. Run: npm run build'); return; }
    res.writeHead(200, { ...base, 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream', 'Cache-Control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' }); createReadStream(f).pipe(res);
  }

  const providers = (): Record<Provider, ProviderInfo> => {
    const has = (f: string, re: RegExp) => { try { return re.test(readFileSync(f, 'utf8')); } catch { return false; } };
    let claude = false; try { claude = !!JSON.parse(readFileSync(join(process.env.CLAUDE_CONFIG_DIR ?? homedir(), '.claude.json'), 'utf8')).mcpServers?.reelwire; } catch { /* not set up */ }
    return { claude: { installed: !!onPath('claude'), added: claude }, codex: { installed: !!onPath('codex'), added: has(join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'config.toml'), /^\[mcp_servers\.reelwire\]/m) } };
  };
  const send = (ws: WebSocket, m: ToEditor) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
  const tellAgents = () => { for (const e of editors) send(e.ws, { t: 'agents', list: [...agents].map(([id, name]) => ({ id, name })) }); };
  const current = () => editors.reduce<(typeof editors)[number] | null>((a, b) => (!a || b.seen > a.seen ? b : a), null);

  function forward(agent: string, tool: string, args: Record<string, unknown>): Promise<ToolResult> {
    const e = current(); if (!e) return Promise.resolve(text('No editor is open. Call open_editor first.', true));
    const id = ++n; return new Promise(ok => { waiting.set(id, { ok, ws: e.ws }); send(e.ws, { t: 'call', id, agent, tool, args }); });
  }
  async function call(agent: string, tool: string, args: Record<string, unknown>): Promise<ToolResult> {
    try {
      if (tool === 'open_editor') {
        if (!current()) { openBrowser(hub.url); for (let i = 0; i < 60 && !current(); i++) await new Promise(r => setTimeout(r, 250)); }
        return current() ? text(`The editor is open at ${hub.url} with the project "${current()!.project}".`) : text(`The browser did not connect yet. Ask the user to open ${hub.url}`, true);
      }
      if (tool === 'list_files') {
        const dir = resolve(tidy(String(args.folder))), q = String(args.search ?? '').toLowerCase();
        const list = readdirSync(dir, { withFileTypes: true }), dirs = list.filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name + '/').slice(0, 60);
        const files = list.filter(d => d.isFile() && MEDIA.test(d.name) && d.name.toLowerCase().includes(q)).map(d => { const st = statSync(join(dir, d.name)); return { p: join(dir, d.name), mb: st.size / 1e6, m: st.mtimeMs }; }).sort((a, b) => b.m - a.m);
        return text([`${files.length} media files in ${dir}`, ...files.slice(0, 100).map(f => `${f.p}  ${f.mb.toFixed(1)} MB`), ...(dirs.length ? ['', `Folders: ${dirs.join('  ')}`] : [])].join('\n'));
      }
      if (tool === 'import_media') {
        const files = (args.paths as string[]).map(p => { const f = resolve(tidy(p)); if (!existsSync(f) || !statSync(f).isFile()) throw new Error(`No file at ${f}`); if (!MEDIA.test(f)) throw new Error(`${basename(f)} is not a video, sound, picture, subtitle or font file`); return f; });
        if (!current()) return forward(agent, tool, args);
        return forward(agent, tool, { files: files.map(f => { const k = randomBytes(16).toString('hex'); downloads.set(k, f); return { url: `http://localhost:${port}/media/${k}`, name: basename(f), size: statSync(f).size }; }) });
      }
      if (tool === 'export_video') {
        const path = resolve(tidy(String(args.path))), ext = extname(path).toLowerCase(); if (!EXPORTS.includes(ext)) throw new Error(`The path must end in ${EXPORTS.join(', ')}`);
        if (existsSync(path) && args.overwrite !== true) throw new Error(`${path} already exists. Choose another name, or set overwrite to true if the user wants it replaced.`);
        const k = randomBytes(16).toString('hex'); uploads.set(k, { path, overwrite: args.overwrite === true });
        return forward(agent, tool, { ...args, path, format: ext.slice(1), upload: `http://localhost:${port}/upload/${k}` });
      }
      return await forward(agent, tool, args);
    } catch (e) { return text((e as Error).message, true); }
  }

  const wss = new WebSocketServer({ server, maxPayload: 64 * 2 ** 20, verifyClient: ({ req }: { req: IncomingMessage }) => {
    if (!hosts.has(req.headers.host ?? '')) return false;
    // Browsers always send Origin and cannot fake it. Agents send the token instead.
    return req.url === '/agent' ? !req.headers.origin && same(String(req.headers['x-reelwire-token'] ?? ''), secret) : req.url === '/editor' && !!req.headers.origin && origins.has(req.headers.origin);
  } });
  wss.on('connection', (ws, req) => {
    if (req.url === '/agent') {
      const id = `a${++n}`;
      ws.on('message', async d => { const m = JSON.parse(String(d)); if (m.t === 'hello') { agents.set(id, String(m.name).slice(0, 60)); tellAgents(); } else if (m.t === 'call') { const result = await call(agents.get(id) ?? 'Agent', m.tool, m.args ?? {}); if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'result', id: m.id, result })); } });
      ws.on('close', () => { agents.delete(id); tellAgents(); }); return;
    }
    const me = { ws, seen: Date.now(), project: 'Untitled', origin: req.headers.origin }; editors.push(me);
    send(ws, { t: 'welcome', version: VERSION, providers: providers(), command: [...o.cli, 'mcp'] }); tellAgents();
    ws.on('message', d => {
      const m = JSON.parse(String(d)) as FromEditor;
      if (m.t === 'hello' || m.t === 'focus') { me.seen = Date.now(); me.project = m.project; }
      else if (m.t === 'result') { waiting.get(m.id)?.ok(m.result); waiting.delete(m.id); }
      else if (m.t === 'ask') { const child = runAgent({ provider: m.provider, prompt: m.prompt, session: m.session, cli: o.cli, port, emit: ev => { send(ws, { t: 'run', run: m.run, ev }); if (ev.type === 'done' || ev.type === 'error') runs.delete(m.run); } }); if (child) runs.set(m.run, { child, ws }); }
      else if (m.t === 'stop') runs.get(m.run)?.child.kill();
      else if (m.t === 'add') {
        // Only these two fixed commands can be started from the page.
        const cmd = [...o.cli, 'mcp'], a = m.provider === 'claude' ? ['mcp', 'add', '--scope', 'user', 'reelwire', '--', ...cmd] : ['mcp', 'add', 'reelwire', '--', ...cmd]; let log = '';
        const c = spawn(m.provider === 'claude' ? 'claude' : 'codex', a, { stdio: ['ignore', 'pipe', 'pipe'] }); c.stdout.on('data', x => (log += x)); c.stderr.on('data', x => (log += x));
        c.on('error', e => send(ws, { t: 'added', provider: m.provider, ok: false, message: e.message, providers: providers() })); c.on('close', code => send(ws, { t: 'added', provider: m.provider, ok: code === 0 || providers()[m.provider].added, message: log.trim().slice(0, 400), providers: providers() }));
      }
    });
    ws.on('close', () => {
      editors.splice(editors.indexOf(me), 1);
      for (const [id, w] of waiting) if (w.ws === ws) { w.ok(text('The editor tab was closed before this finished. Call open_editor to continue.', true)); waiting.delete(id); }
      for (const [k, r] of runs) if (r.ws === ws) { r.child.kill(); runs.delete(k); }
    });
  });

  const hub: Hub = { url: `http://localhost:${port}`, port, call, ready: () => !!current(), join(name) { const id = `a${++n}`; agents.set(id, name); tellAgents(); return () => { agents.delete(id); tellAgents(); }; }, close() { for (const r of runs.values()) r.child.kill(); wss.close(); for (const c of wss.clients) c.terminate(); server.close(); server.closeAllConnections(); } };
  return new Promise((ok, no) => { wss.on('error', () => {}); server.once('error', no); server.listen(port, '127.0.0.1', () => { server.off('error', no); ok(hub); }); });
}
