import { findClip } from '../../core/types.ts';
import type { FromEditor, Provider, ProviderInfo, RunEvent, ToEditor, ToolResult } from '../../shared/tools.ts';
import { ed } from '../editor.ts';
import { script } from '../script/state.ts';
import { runTool } from './tools.ts';

export interface Message { id: number; from: 'you' | 'agent'; text: string; tools: string[]; state?: 'running' | 'error' | 'stopped' }
export interface Activity { at: number; agent: string; what: string; ok: boolean }

/** True on a hosted copy. The browser asks the visitor before such a page may reach their computer, so it waits for a click. */
export const HOSTED = !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const LINKED = 'reelwire.linked';

/** The link to the local bridge: carries out agents' calls and runs the side-panel conversation. */
class AgentLink {
  state: 'off' | 'connecting' | 'on' = 'connecting';
  agents: { id: string; name: string }[] = [];
  providers: Record<Provider, ProviderInfo> | null = null;
  command: string[] = [];
  provider: Provider = (localStorage.getItem('reelwire.provider') as Provider) || 'claude';
  messages: Message[] = [];
  sessions: Partial<Record<Provider, string>> = {};
  activity: Activity[] = [];
  run: string | null = null;
  adding: Provider | null = null;
  working = 0;
  private ws: WebSocket | null = null;
  private n = 0;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  start() { if (!HOSTED || localStorage.getItem(LINKED)) this.connect(); else { this.state = 'off'; ed.emit(); } }
  connect() {
    if (HOSTED && window.top !== window) return; // Another site must not be able to frame this page and steer clicks to an agent.
    if (this.ws && this.ws.readyState < 2) return; clearTimeout(this.timer);
    const host = !HOSTED && location.port !== '5173' ? location.host : 'localhost:4717';
    this.state = 'connecting'; let ws: WebSocket; try { ws = new WebSocket(`ws://${host}/editor`); } catch { this.state = 'off'; ed.emit(); return; } this.ws = ws;
    ws.onopen = () => { this.tries = 0; this.state = 'on'; if (HOSTED) localStorage.setItem(LINKED, '1'); this.send({ t: 'hello', role: 'editor', project: ed.project.name }); ed.emit(); };
    ws.onmessage = e => void this.receive(JSON.parse(e.data) as ToEditor);
    ws.onclose = () => { this.state = 'off'; this.agents = []; if (this.run) this.finish('error', 'The connection to Reelwire was lost.'); ed.emit(); this.timer = setTimeout(() => this.connect(), Math.min(8000, 600 * 2 ** this.tries++)); };
  }
  private send(m: FromEditor) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  focus() { this.send({ t: 'focus', project: ed.project.name }); }

  private async receive(m: ToEditor) {
    if (m.t === 'welcome') { this.providers = m.providers; this.command = m.command; if (!m.providers[this.provider].installed) this.provider = m.providers.claude.installed ? 'claude' : m.providers.codex.installed ? 'codex' : this.provider; }
    else if (m.t === 'agents') { const fresh = m.list.find(a => !this.agents.some(b => b.id === a.id)); if (fresh && !this.run) ed.toast(`${fresh.name} is connected`); this.agents = m.list; }
    else if (m.t === 'added') { this.adding = null; this.providers = m.providers; const n = NAMES[m.provider]; ed.toast(m.ok ? `Reelwire was added to ${n}. Start a new ${n} session to use it.` : `Could not add Reelwire to ${n}: ${m.message}`, !m.ok); }
    else if (m.t === 'run') this.onrun(m.run, m.ev);
    else if (m.t === 'call') {
      this.working++; ed.emit(); let result: ToolResult; const t = performance.now();
      try { result = await runTool(m.agent, m.tool, m.args); } catch (e) { result = { content: [{ type: 'text', text: (e as Error).message }], isError: true }; }
      this.working--; this.activity = [...this.activity.slice(-199), { at: Date.now(), agent: m.agent, what: `${(m.args.label as string) ?? m.tool.replace(/_/g, ' ')} (${Math.round(performance.now() - t)} ms)`, ok: !result.isError }];
      this.send({ t: 'result', id: m.id, result });
    }
    ed.emit();
  }

  ask(prompt: string) {
    if (this.run || !prompt.trim()) return; this.run = `r${Date.now()}`;
    this.messages = [...this.messages, { id: ++this.n, from: 'you', text: prompt, tools: [] }, { id: ++this.n, from: 'agent', text: '', tools: [], state: 'running' }];
    this.send({ t: 'ask', run: this.run, provider: this.provider, prompt: this.context() + prompt, session: this.sessions[this.provider] }); ed.emit();
  }
  /** What "this clip" and "here" mean right now. */
  private context() {
    const sel = ed.selection.filter(id => findClip(ed.project, id)), words = script.told; return `[Editor: playhead at ${(ed.frame / ed.project.fps).toFixed(2)}s${sel.length ? `, selected ${sel.join(', ')}` : ''}${words ? `, ${words}` : ''}]\n`;
  }
  stop() { if (this.run) { this.send({ t: 'stop', run: this.run }); this.finish('stopped'); } }
  private patch(f: (m: Message) => Message) { this.messages = this.messages.map((m, i) => (i === this.messages.length - 1 ? f(m) : m)); }
  private finish(state?: Message['state'], text?: string) { this.run = null; this.patch(m => ({ ...m, state, text: text ? (m.text ? `${m.text}\n\n${text}` : text) : m.text })); ed.emit(); }
  private onrun(run: string, e: RunEvent) {
    if (run !== this.run) return;
    if (e.type === 'session') this.sessions[this.provider] = e.id;
    else if (e.type === 'delta') this.patch(m => ({ ...m, text: m.text + e.text }));
    else if (e.type === 'text') this.patch(m => ({ ...m, text: m.text ? `${m.text}\n\n${e.text}` : e.text }));
    else if (e.type === 'tool') this.patch(m => ({ ...m, text: m.text && !m.text.endsWith('\n\n') ? m.text + '\n\n' : m.text, tools: [...m.tools, e.label] }));
    else if (e.type === 'done') this.finish(); else this.finish('error', e.message);
  }
  pick(p: Provider) { this.provider = p; localStorage.setItem('reelwire.provider', p); ed.emit(); }
  clear() { this.stop(); this.messages = []; this.sessions = {}; ed.emit(); }
  add(p: Provider) { this.adding = p; this.send({ t: 'add', provider: p }); ed.emit(); }
}
export const NAMES: Record<Provider, string> = { claude: 'Claude Code', codex: 'Codex' };
export const agent = new AgentLink();
