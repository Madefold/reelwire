import { joinWords } from '../core/captions.ts';
import { describeCatalog, describeProject } from '../core/describe.ts';
import { byWords, type Wish } from '../core/lines.ts';
import type { Op } from '../core/ops.ts';
import { newFileId, findClip, type ShaderDef } from '../core/types.ts';
import type { Content, FromEditor, Provider, ProviderInfo, RunEvent, ToEditor, ToolResult } from '../shared/tools.ts';
import { ed, type Job } from './editor.ts';
import { SUBTITLES, addSubtitles } from './importing.ts';
import { script } from './script/state.ts';
import { transcribe } from './speech/speech.ts';
import { dropMedia, storeMedia } from './storage.ts';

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
    const sel = ed.selection.filter(id => findClip(ed.project, id)), words = chosen(); return `[Editor: playhead at ${(ed.frame / ed.project.fps).toFixed(2)}s${sel.length ? `, selected ${sel.join(', ')}` : ''}${words ? `, ${words}` : ''}]\n`;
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

const say = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
const base64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no(r.error); r.readAsDataURL(b); });
const sec = (f: number) => Math.round((f / ed.project.fps) * 1000) / 1000;
/** The words that are selected in the script. */
const chosen = () => { const w = script.words; return ed.lib === 'script' && script.runs.length ? `selected in the script: ${script.runs.slice(0, 5).map(([a, b]) => { const t = joinWords(w.slice(a, b + 1)); return `"${t.length > 300 ? `${t.slice(0, 299)}…` : t}" ${w[a].start.toFixed(2)}-${w[b].end.toFixed(2)}s`; }).join(', ')}` : ''; };

/** Codex gives a tool call 60 s, so long work answers early with its progress. */
async function settle(j: Job): Promise<ToolResult> {
  await Promise.race([j.promise.catch(() => {}), ed.view.call('sleep', 40000)]);
  if (j.state === 'done') return say(j.result!); if (j.state === 'failed') throw new Error(j.result);
  return say(`${j.label} is still running: ${j.note ?? `${Math.round(j.done * 100)}%`}. Call wait with job ${j.id}.`);
}

export async function runTool(by: string, tool: string, a: Record<string, any>): Promise<ToolResult> {
  switch (tool) {
    case 'get_project': { const j = [...ed.jobs.values()].filter(x => x.state === 'running'); return say(describeProject(ed.project, a) + `\n\nPlayhead ${sec(ed.frame)}s. Selected: ${ed.selection.join(', ') || 'nothing'}${chosen() ? `; ${chosen()}` : ''}.${j.length ? ` Running: ${j.map(x => `job ${x.id} ${x.label}`).join(', ')}.` : ''}`); }
    case 'import_media': {
      const out: string[] = [];
      for (const f of a.files as { url: string; name: string }[]) {
        const r = await fetch(f.url); if (!r.ok || !r.body) throw new Error(`Could not read ${f.name}`);
        if (SUBTITLES.test(f.name)) { const n = await addSubtitles(ed, f.name, await r.blob(), by); out.push(`"${f.name}": ${n} captions, now on the "captions" track`); continue; }
        // Through storage first, so even a very large file never sits in memory.
        const id = newFileId(); let file: File; let storedId: string | undefined; try { file = await storeMedia(id, r.body); storedId = id; } catch { file = new File([await (await fetch(f.url)).blob()], f.name); }
        try {
          const [m] = await ed.addFiles([{ name: f.name, file, storedId }], { place: false, by });
          if (m) { if (storedId && m.id !== storedId) void dropMedia(storedId); out.push(`[${m.id}] ${m.kind} "${m.name}"${m.duration ? ` ${m.duration.toFixed(2)}s` : ''}${m.width ? ` ${m.width}x${m.height}` : ''}${m.kind === 'video' && !m.hasAudio ? ' without sound' : ''}`); }
          else if (storedId) void dropMedia(storedId);
        } catch (e) { if (storedId) void dropMedia(storedId); throw e; }
      }
      return say(`Imported:\n${out.join('\n')}\nThe canvas is ${ed.project.width}x${ed.project.height} at ${ed.project.fps} fps.${out.some(l => l.startsWith('[')) ? ' Media is in the library now, not on the timeline yet.' : ''}`);
    }
    case 'edit': {
      if (!Array.isArray(a.ops)) throw new Error('ops must be a list of operations');
      const made = ed.run(a.ops as Op[], String(a.label ?? 'Edit').slice(0, 80), by);
      const lines = made.map((ids, i) => (ids.length ? `${i + 1}. ${a.ops[i].op}: ${ids.length > 12 ? `${ids.length} created, ${ids[0]} to ${ids.at(-1)}` : ids.join(', ')}` : '')).filter(Boolean);
      return say(`Done. The timeline is ${sec(ed.length)}s long.${lines.length ? `\nCreated:\n${lines.join('\n')}` : ''}`);
    }
    case 'look': {
      const end = Math.max(0, sec(ed.length - 1)); if (!ed.length) throw new Error('The timeline is empty');
      let times = (a.times as number[] | undefined)?.map(t => Math.max(0, Math.min(end, t)));
      if (!times?.length) { const f = Math.max(0, a.from ?? 0), t = Math.min(end, a.to ?? end), c = Math.max(1, Math.min(16, Math.round(a.count ?? 9))); times = Array.from({ length: c }, (_, i) => (c === 1 ? f : f + ((t - f) * i) / (c - 1))); }
      const tall = ed.project.height > ed.project.width, s = await ed.work.call('sheet', times.slice(0, 16), Math.min(tall ? 1100 : 1440, times.length === 1 ? 960 : 1440));
      return { content: [{ type: 'image', data: await base64(s.blob), mimeType: 'image/jpeg' }, { type: 'text', text: `Frames at ${times.map(t => t.toFixed(2)).join(', ')} s, left to right, top to bottom.` }] as Content[] };
    }
    case 'listen': {
      const end = sec(ed.length), from = Math.max(0, a.from ?? 0), to = Math.min(end, a.to ?? end); if (to <= from) throw new Error('There is nothing to listen to in that range');
      const l = await ed.work.call('loudness', from, to), db = Array.from(l, v => 20 * Math.log10(Math.max(1e-6, v))), loud = [...db].sort((x, y) => x - y)[Math.floor(db.length * 0.95)] ?? -120;
      if (loud < -70) return say('This range is silent.');
      const th = a.threshold_db ?? Math.max(-50, loud - 35), min = a.min_silence ?? 0.5, quiet: [number, number][] = []; let s = -1;
      db.forEach((v, i) => { if (v < th) { if (s < 0) s = i; } else if (s >= 0) { if ((i - s) / 50 >= min) quiet.push([from + s / 50, from + i / 50]); s = -1; } }); if (s >= 0 && (db.length - s) / 50 >= min) quiet.push([from + s / 50, to]);
      const total = quiet.reduce((x, [p, q]) => x + q - p, 0), steps = Math.max(1, Math.ceil((to - from) / 40)), curve: string[] = [];
      for (let t = from; t < to; t += steps) { const part = db.slice(Math.round((t - from) * 50), Math.round((t - from + steps) * 50)); if (part.length) curve.push(`${t.toFixed(0)}s ${Math.max(...part).toFixed(0)}`); }
      return say(`Loud parts reach ${loud.toFixed(1)} dB. Silence means below ${th.toFixed(1)} dB for at least ${min}s.\n${quiet.length} silent stretches, ${total.toFixed(1)}s in all:\n${quiet.slice(0, 200).map(([p, q]) => `[${p.toFixed(2)}, ${q.toFixed(2)}]`).join(' ')}\n\nPeak loudness over time (dB): ${curve.join(', ')}`);
    }
    case 'transcribe': return settle(transcribe({ ...a, by }));
    case 'script': { await ed.measured(); const plan = byWords(ed.project, ed.levels, a as Wish); if (plan.ops.length) ed.run(plan.ops, String(a.label ?? plan.label).slice(0, 80), by); return say(plan.answer(ed.project)); }
    case 'catalog': return say(describeCatalog(ed.project));
    case 'create_effect': {
      const d: ShaderDef = { kind: a.kind, id: a.id, name: a.name, description: a.description ?? '', glsl: a.glsl, author: by, params: (a.params ?? []).map((p: any) => ({ ...p, ...(p.type === 'number' ? { min: p.min ?? 0, max: p.max ?? 1, step: 0.01 } : {}) })) };
      const bad = await ed.work.call('check', d); if (bad) throw new Error(`The shader does not compile. Line numbers count from the first line of your code.\n${bad}`);
      ed.run([{ op: 'defineShader', def: d }], `Create ${d.kind} "${d.name}"`, by);
      return say(`Created ${d.kind} "${d.id}". ${d.kind === 'effect' ? 'Apply it with addEffect' : d.kind === 'transition' ? 'Apply it with setTransition' : 'Use it with addClip type "generator"'}, then look at the result.`);
    }
    case 'show': { if (a.select) ed.select((a.select as string[]).filter(id => findClip(ed.project, id))); if (a.time !== undefined) ed.seek(a.time * ed.project.fps); if (a.play === true && !ed.playing) await ed.play(); if (a.play === false) ed.pause(); return say('Shown.'); }
    case 'history': {
      if (a.action === 'list') return say(ed.history.past.slice(-20).reverse().map((e, i) => `${i + 1}. ${e.label} (${e.by})`).join('\n') || 'No changes yet.');
      const done: string[] = []; for (let i = 0; i < Math.min(100, a.steps ?? 1); i++) { const e = a.action === 'undo' ? ed.undo() : ed.redo(); if (!e) break; done.push(`${e.label} (${e.by})`); }
      return say(done.length ? `${a.action === 'undo' ? 'Undid' : 'Redid'}: ${done.join(', ')}` : `Nothing to ${a.action}.`);
    }
    case 'export_video': return settle(ed.export({ format: a.format, height: a.height, quality: a.quality, from: a.from, to: a.to }, async (f, r) => {
      const res = await fetch(a.upload, { method: 'PUT', body: f }); if (!res.ok) throw new Error(`Could not save the file: ${await res.text()}`);
      ed.toast(`Saved ${a.path}`); return `Saved ${a.path}: ${r.width ? `${r.width}x${r.height}, ` : ''}${r.seconds.toFixed(1)}s, ${(r.bytes / 1e6).toFixed(1)} MB, rendered in ${r.took.toFixed(1)}s.`;
    }));
    case 'wait': { const j = ed.jobs.get(a.job); if (!j) throw new Error(`No job ${a.job}`); return settle(j); }
    default: throw new Error(`Unknown tool "${tool}"`);
  }
}
