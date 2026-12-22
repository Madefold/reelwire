import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { INSTRUCTIONS, TOOLS, type Provider, type RunEvent } from '../shared/tools.ts';
import { HOME } from './hub.ts';

interface Ask { provider: Provider; prompt: string; session?: string; cli: string[]; port: number; emit: (e: RunEvent) => void }
/** The model Codex accepted after the one in its settings was refused. Kept for the rest of this run; settings are not touched. */
let codexModel: string | null = null;
function otherModel(refused: string): string | null {
  try { const l = JSON.parse(readFileSync(join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'models_cache.json'), 'utf8')).models as { slug: string; visibility?: string; priority?: number }[]; return l.filter(m => m.visibility === 'list' && !refused.includes(`'${m.slug}'`) && /^[\w.-]+$/.test(m.slug)).sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))[0]?.slug ?? null; } catch { return null; }
}
const title = (tool: string) => TOOLS.find(t => t.name === tool)?.title ?? tool;

/**
 * Runs the user's own Claude Code or Codex for one message. Claude gets the editor's tools and nothing else;
 * Codex runs in its read-only sandbox. The prompt goes in through stdin, never through a shell.
 */
export function runAgent(a: Ask): { kill(): void } | null {
  let next: { kill(): void } | null = null;
  const dir = join(HOME, 'workspace'); mkdirSync(dir, { recursive: true });
  if (a.session && !/^[\w-]{8,80}$/.test(a.session)) { a.emit({ type: 'error', message: 'Bad session id' }); return null; }
  const server = { command: a.cli[0], args: [...a.cli.slice(1), 'mcp'], env: { REELWIRE_PORT: String(a.port), REELWIRE_HOME: HOME, REELWIRE_AGENT: a.provider === 'claude' ? 'Claude Code' : 'Codex' } };
  const args = a.provider === 'claude'
    ? ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--restricted', '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: { reelwire: server } }), '--tools', '', '--allowedTools', 'mcp__reelwire', '--append-system-prompt', `You are helping the user edit a video from inside the Reelwire editor. Keep replies short: they appear in a narrow side panel.\n\n${INSTRUCTIONS}`, ...(a.session ? ['--resume', a.session] : [])]
    : ['exec', ...(a.session ? ['resume', a.session] : []), '--json', '--skip-git-repo-check', ...(codexModel ? ['-c', `model="${codexModel}"`] : []), '-c', 'sandbox_mode="read-only"', '-c', `mcp_servers.reelwire.command=${JSON.stringify(server.command)}`, '-c', `mcp_servers.reelwire.args=${JSON.stringify(server.args)}`, '-c', `mcp_servers.reelwire.env={REELWIRE_PORT="${a.port}",REELWIRE_AGENT="Codex",REELWIRE_HOME=${JSON.stringify(HOME)}}`, '-c', 'mcp_servers.reelwire.default_tools_approval_mode="approve"', '-c', 'mcp_servers.reelwire.tool_timeout_sec=120', '-'];
  const env = { ...process.env, ENABLE_TOOL_SEARCH: 'false' }; delete (env as Record<string, unknown>).CLAUDECODE;
  const child = spawn(a.provider, args, { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
  let ended = false, err = '', streamed = false; const end = (e: RunEvent) => { if (!ended) { ended = true; a.emit(e); } };
  const lead = a.provider === 'codex' && !a.session ? 'You are helping the user edit a video that is open in the Reelwire editor. Use only the reelwire tools; do not run shell commands. Keep replies short: they appear in a narrow side panel.\n\nThe user says:\n' : '';
  child.stdin.on('error', () => {}); child.stdin.end(lead + a.prompt);
  child.stderr.on('data', d => { err = (err + d).slice(-2000); });
  createInterface({ input: child.stdout }).on('line', line => {
    let m: any; try { m = JSON.parse(line); } catch { return; }
    if (a.provider === 'claude') {
      if (m.type === 'system' && m.subtype === 'init') a.emit({ type: 'session', id: m.session_id });
      else if (m.type === 'stream_event' && m.event?.type === 'content_block_delta' && m.event.delta?.type === 'text_delta') { streamed = true; a.emit({ type: 'delta', text: m.event.delta.text }); }
      else if (m.type === 'assistant') { for (const c of m.message?.content ?? []) if (c.type === 'tool_use') a.emit({ type: 'tool', name: c.name.replace('mcp__reelwire__', ''), label: c.input?.label ?? title(c.name.replace('mcp__reelwire__', '')) }); else if (c.type === 'text' && !streamed) a.emit({ type: 'text', text: c.text }); streamed = false; }
      else if (m.type === 'result') end(m.is_error ? { type: 'error', message: String(m.result ?? m.errors?.join(' ') ?? 'Claude Code stopped early').slice(0, 500) } : { type: 'done' });
    } else {
      if (m.type === 'thread.started') a.emit({ type: 'session', id: m.thread_id });
      else if (m.type === 'item.started' && m.item?.type === 'mcp_tool_call') a.emit({ type: 'tool', name: m.item.tool, label: m.item.arguments?.label ?? title(m.item.tool) });
      else if (m.type === 'item.completed' && m.item?.type === 'agent_message') a.emit({ type: 'text', text: m.item.text });
      else if (m.type === 'turn.completed') end({ type: 'done' });
      else if (m.type === 'turn.failed' || m.type === 'error') {
        const raw = String(m.error?.message ?? m.message ?? 'Codex stopped early'), refused = /model is not supported/i.test(raw);
        if (m.type === 'error') { err = raw; return; }
        const pick = refused && !codexModel ? otherModel(raw) : null;
        if (pick) { codexModel = pick; ended = true; a.emit({ type: 'text', text: `The model in your Codex settings is not available to your account, so I am using ${pick}.` }); next = runAgent(a); return; }
        end({ type: 'error', message: (refused ? `${raw} Change the "model" setting in ~/.codex/config.toml to a model your account supports.` : raw).slice(0, 500) });
      }
    }
  });
  child.on('error', e => end({ type: 'error', message: (e as NodeJS.ErrnoException).code === 'ENOENT' ? `${a.provider === 'claude' ? 'Claude Code' : 'Codex'} is not installed on this computer.` : e.message }));
  child.on('close', (code, sig) => end(sig ? { type: 'done' } : { type: 'error', message: err.trim().split('\n').slice(-3).join(' ') || `The agent stopped (code ${code})` }));
  return { kill() { child.kill(); next?.kill(); } };
}
