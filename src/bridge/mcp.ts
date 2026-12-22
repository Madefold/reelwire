import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import WebSocket from 'ws';
import { INSTRUCTIONS, TOOLS, type ToolResult } from '../shared/tools.ts';
import { PORT, VERSION, startHub, token, type HubOptions } from './hub.ts';

type Call = (tool: string, args: Record<string, unknown>) => Promise<ToolResult>;

/** The MCP side, started by the agent itself. Becomes the hub if none is running, otherwise joins the running one. */
export async function serveMcp(o: HubOptions) {
  let name = process.env.REELWIRE_AGENT ?? 'Agent', link: Promise<Call> | null = null, rename: (n: string) => void = () => {};
  const pretty = (n = '') => (/claude/i.test(n) ? 'Claude Code' : /codex/i.test(n) ? 'Codex' : n || 'Agent');

  const join = (): Promise<Call> => new Promise((ok, no) => {
    const ws = new WebSocket(`ws://127.0.0.1:${o.port ?? PORT}/agent`, { headers: { 'x-reelwire-token': token() } }), open = new Map<number, (r: ToolResult) => void>(); let n = 0;
    ws.on('open', () => { rename = x => ws.send(JSON.stringify({ t: 'hello', name: x })); rename(name); ok((tool, args) => new Promise(r => { const id = ++n; open.set(id, r); ws.send(JSON.stringify({ t: 'call', id, tool, args })); })); });
    ws.on('message', d => { const m = JSON.parse(String(d)); open.get(m.id)?.(m.result); open.delete(m.id); });
    ws.on('error', no); ws.on('close', () => { link = null; for (const r of open.values()) r({ content: [{ type: 'text', text: 'Lost the connection to Reelwire. Try again.' }], isError: true }); setTimeout(() => void connect().catch(() => {}), 300 + Math.random() * 700); });
  });
  const connect = (): Promise<Call> => (link ??= (async () => {
    try { const hub = await startHub({ ...o, by: 'agent' }); let leave = hub.join(name); rename = x => { leave(); leave = hub.join(x); }; return (t: string, a: Record<string, unknown>) => hub.call(name, t, a); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e; return await join(); }
  })().catch(e => { link = null; throw new Error(`Could not reach Reelwire on port ${o.port ?? PORT}: ${(e as Error).message}`); }));

  const server = new Server({ name: 'reelwire', version: VERSION }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  server.oninitialized = () => { if (!process.env.REELWIRE_AGENT) { name = pretty(server.getClientVersion()?.name); rename(name); } };
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS.map(t => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.schema as { type: 'object' }, annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false } })) }));
  server.setRequestHandler(CallToolRequestSchema, async r => {
    if (!TOOLS.some(t => t.name === r.params.name)) return { content: [{ type: 'text' as const, text: `No tool "${r.params.name}"` }], isError: true };
    try { return { ...(await (await connect())(r.params.name, r.params.arguments ?? {})) }; } catch (e) { return { content: [{ type: 'text' as const, text: (e as Error).message }], isError: true }; }
  });
  await server.connect(new StdioServerTransport());
  void connect().catch(() => {});
  const bye = () => process.exit(0); process.stdin.on('close', bye); process.on('SIGTERM', bye); process.on('SIGINT', bye);
}
