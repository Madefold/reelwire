import { describeCatalog, describeProject } from '../../core/describe.ts';
import { byWords, type Wish } from '../../core/lines.ts';
import type { Op } from '../../core/ops.ts';
import { ORDER, bars, repair, review, type Fault } from '../../core/review.ts';
import { said } from '../../core/script.ts';
import { between } from '../../core/shorts.ts';
import { copyOf, findClip, newFileId, projectFrames, type Project, type ShaderDef } from '../../core/types.ts';
import type { Content, ToolResult } from '../../shared/tools.ts';
import { ed, type Job } from '../editor.ts';
import { croppable, followFaces } from '../faces/faces.ts';
import { SUBTITLES, addSubtitles } from '../importing.ts';
import { known } from '../review/look.ts';
import { script } from '../script/state.ts';
import { keep, making, own, parts, recall, seconds } from '../shorts/shorts.ts';
import { matchVolume } from '../sound/sound.ts';
import { transcribe } from '../speech/speech.ts';
import { dropMedia, listProjects, loadProject, saveProject, storeMedia } from '../storage.ts';

const say = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
const base64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no(r.error); r.readAsDataURL(b); });
const sec = (f: number, p = ed.project) => Math.round((f / p.fps) * 1000) / 1000;
const brief = (p: Project) => `[${p.id}] "${p.name}" ${(projectFrames(p) / p.fps).toFixed(1)}s ${p.width}x${p.height}`;

/** A project that is not open, or nothing when the call is about the open one. */
async function other(id: string | undefined): Promise<Project | undefined> {
  if (!id || id === ed.project.id) return undefined; const s = await loadProject(id); if (!s) throw new Error(`There is no project "${id}". Call projects to see them all.`); return s.project;
}
/** Work on another project needs its files. */
const whole = (p: Project) => { const lost = p.media.filter(m => !ed.files.has(m.id)); if (lost.length) throw new Error(`${lost.map(m => `"${m.name}"`).join(', ')} ${lost.length === 1 ? 'is' : 'are'} missing from "${p.name}". Open it with projects and import ${lost.length === 1 ? 'the file' : 'the files'} again.`); };

async function goodParts(): Promise<string> {
  if (!ed.length) throw new Error('There is nothing on the timeline.'); if (!said(ed.project).length) throw new Error('The words of this video are not known yet. Call transcribe first, or give the times with make.');
  await ed.measured(); await recall(); const list = parts(); if (!list.length) return 'No part of this video stands on its own. You can still give your own times with make.';
  return `${list.length === 1 ? 'One part' : `${list.length} parts`} can stand alone, best first. Times are on the timeline, lengths are those of the short:\n${list.map((p, i) => { const s = own(p); return `${i + 1}. ${p.from.toFixed(2)}-${p.to.toFixed(2)}s, ${seconds(p).toFixed(0)}s: "${s?.name ?? p.title}"${s ? `, made before: project [${s.id}]` : ''}`; }).join('\n')}`;
}
async function makeShorts(a: Record<string, any>): Promise<Job> {
  const end = sec(ed.length); if (!end) throw new Error('There is nothing on the timeline.'); await ed.measured();
  const list = (a.make as { from: number; to: number; name?: string }[]).map((m, i) => { if (!(m.from >= 0 && m.to >= m.from + 1 && m.from < end)) throw new Error(`Part ${i + 1} of make needs a from and a later to, at least a second apart, within the ${end}s of this video.`); const p = between(ed.project, m.from, Math.min(end, m.to)); return m.name ? { ...p, title: String(m.name).slice(0, 80) } : p; });
  const o = { tighten: a.tighten ?? making.tighten, style: a.style === undefined ? making.style : a.style === 'none' ? null : String(a.style) }, from = ed.project;
  return keep(list, o, (made, failed) => `${made.map((m, i) => `${i + 1}. ${brief(m.project)}${m.before ? ', made before and left as it is' : ''}`).join('\n')}${failed.length ? `\nNot made: ${failed.join('; ')}` : ''}\n"${from.name}" is still open and has not changed. Give these ids as project to look, and to export_video when the user wants files.`);
}

/** Checks a project, and repairs what the agent asks for. */
async function check(a: Record<string, any>, by: string): Promise<string> {
  const q = await other(a.project), look = async (p: Project) => (p === q ? ed.lend(p, () => known(p)) : known(p)), kinds: Fault[] = a.fix?.includes('all') ? ORDER : a.fix ?? []; let p = q ?? ed.project, k = await look(p), done = '';
  if (kinds.length) {
    if (q) throw new Error(`Only the open project can be repaired. Open "${q.name}" with projects first.`); const wide = kinds.includes('bars') ? bars(p).map(c => c.id) : [], some = review(p, k).filter(f => f.fix && kinds.includes(f.kind)), ops = repair(p, k, kinds);
    if (ops.length) { ed.run(ops, some.length === 1 ? some[0].fix!.label : `Fix ${some.length} things`, by); p = ed.project; k = await look(p); }
    done = `${ops.length ? `Done: ${some.map(f => f.fix!.label.toLowerCase()).join(', ')}.${croppable(wide).length ? ' The sides are cut off now, so call follow_faces if somebody talks.' : ''}` : 'There was nothing to repair.'}\n`;
  }
  const list = review(p, k); return `${done}${list.length ? list.map(f => `${f.kind}: ${f.text}. At ${f.at.slice(0, 12).map(x => `${sec(x.frame, p)}s${x.clip ? ` [${x.clip}]` : ''}`).join(', ')}${f.at.length > 12 ? ` and ${f.at.length - 12} more` : ''}. ${f.fix ? `fix would ${f.fix.label[0].toLowerCase()}${f.fix.label.slice(1)}` : 'This needs a decision, so fix leaves it'}.`).join('\n') : 'Nothing is wrong.'}`;
}

/** Codex gives a tool call 60 s, so long work answers early with its progress. */
async function settle(j: Job): Promise<ToolResult> {
  await Promise.race([j.promise.catch(() => {}), ed.view.call('sleep', 40000)]);
  if (j.state === 'done') return say(j.result!); if (j.state === 'failed') throw new Error(j.result);
  return say(`${j.label} is still running: ${j.note ?? `${Math.round(j.done * 100)}%`}. Call wait with job ${j.id}.`);
}

export async function runTool(by: string, tool: string, a: Record<string, any>): Promise<ToolResult> {
  switch (tool) {
    case 'get_project': { const q = await other(a.project), j = [...ed.jobs.values()].filter(x => x.state === 'running'); return say(q ? describeProject(q, a) : describeProject(ed.project, a) + `\n\nPlayhead ${sec(ed.frame)}s. Selected: ${ed.selection.join(', ') || 'nothing'}${script.told ? `; ${script.told}` : ''}.${j.length ? ` Running: ${j.map(x => `job ${x.id} ${x.label}`).join(', ')}.` : ''}`); }
    case 'import_media': {
      const out: string[] = [];
      for (const f of a.files as { url: string; name: string }[]) {
        const r = await fetch(f.url); if (!r.ok || !r.body) throw new Error(`Could not read ${f.name}`);
        if (SUBTITLES.test(f.name)) { const n = await addSubtitles(ed, f.name, await r.blob(), by); out.push(`"${f.name}": ${n} captions, now on the "captions" track`); continue; }
        // Through storage first, so even a very large file never sits in memory.
        const id = newFileId(); let file: File; let storedId: string | undefined; try { file = await storeMedia(id, r.body); storedId = id; } catch { file = new File([await (await fetch(f.url)).blob()], f.name); }
        try {
          const [m] = await ed.addFiles([{ name: f.name, file, storedId }], { place: false, by });
          if (m) { if (storedId && m.id !== storedId) void dropMedia(storedId); out.push(`[${m.id}] ${m.kind} "${m.name}"${m.family ? `, in a text as font:"${m.family}"` : ''}${m.duration ? ` ${m.duration.toFixed(2)}s` : ''}${m.width ? ` ${m.width}x${m.height}` : ''}${m.kind === 'video' && !m.hasAudio ? ' without sound' : ''}`); }
          else if (storedId) void dropMedia(storedId);
        } catch (e) { if (storedId) void dropMedia(storedId); throw e; }
      }
      return say(`Imported:\n${out.join('\n')}\nThe canvas is ${ed.project.width}x${ed.project.height} at ${ed.project.fps} fps.${out.some(l => l.startsWith('[')) ? ' Media is in the library now, not on the timeline yet.' : ''}`);
    }
    case 'edit': {
      if (!Array.isArray(a.ops)) throw new Error('ops must be a list of operations');
      const match = a.ops.find(o => o?.op === 'matchVolume') as { clips?: string[] } | undefined; if (match && a.ops.length > 1) throw new Error('Send matchVolume in a call of its own, after the other changes. It has to listen to the clips first.');
      if (match) { const ops = await matchVolume(ed, match.clips); if (ops.length) ed.run(ops, String(a.label ?? 'Match volume').slice(0, 80), by); return say(ops.length ? `Equally loud now. New volumes: ${ops.map(o => (o.op === 'updateClips' ? `${o.clips.join(', ')} ${o.set.volume}` : o.op === 'setKeyframes' ? `${o.clip} (keyframes scaled)` : '')).join('; ')}` : 'They were equally loud already.'); }
      const made = ed.run(a.ops as Op[], String(a.label ?? 'Edit').slice(0, 80), by);
      const lines = made.map((ids, i) => (ids.length ? `${i + 1}. ${a.ops[i].op}: ${ids.length > 12 ? `${ids.length} created, ${ids[0]} to ${ids.at(-1)}` : ids.join(', ')}` : '')).filter(Boolean);
      return say(`Done. The timeline is ${sec(ed.length)}s long.${lines.length ? `\nCreated:\n${lines.join('\n')}` : ''}`);
    }
    case 'look': {
      const q = await other(a.project), p = q ?? ed.project, long = projectFrames(p), end = Math.max(0, sec(long - 1, p)); if (!long) throw new Error('The timeline is empty');
      let times = (a.times as number[] | undefined)?.map(t => Math.max(0, Math.min(end, t)));
      if (!times?.length) { const f = Math.max(0, a.from ?? 0), t = Math.min(end, a.to ?? end), c = Math.max(1, Math.min(16, Math.round(a.count ?? 9))); times = Array.from({ length: c }, (_, i) => (c === 1 ? f : f + ((t - f) * i) / (c - 1))); }
      const width = Math.min(p.height > p.width ? 1100 : 1440, times.length === 1 ? 960 : 1440), draw = () => ed.work.call('sheet', times.slice(0, 16), width, q), s = await (q ? ed.lend(q, () => { whole(q); return draw(); }) : draw());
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
    case 'follow_faces': { const ids = (a.clips as string[] | undefined) ?? ed.project.tracks.flatMap(t => t.clips.map(c => c.id)), gone = ids.find(id => !findClip(ed.project, id)); if (gone) throw new Error(`No clip "${gone}". Read the project again, ids change when clips are split.`); if (!croppable(ids).length) throw new Error('These clips fit into the frame, so there is nothing to move. Make the project narrower with setProject first, for example 1080x1920.'); return settle(followFaces(ids, by)); }
    case 'shorts': return a.make ? settle(await makeShorts(a)) : say(await goodParts());
    case 'projects': {
      await ed.save(); const here = ed.project.id;
      if (a.action === 'new') { await ed.create(a.name && String(a.name).slice(0, 80)); return say(`Opened a new empty project: ${brief(ed.project)}. The last one was saved.`); }
      if (a.action === 'duplicate') { const q = copyOf((await other(a.project)) ?? ed.project, a.name && String(a.name).slice(0, 80)); await saveProject(q); return say(`Copied to ${brief(q)}. It is not open yet; projects with action open shows it.`); }
      if (a.action === 'open') { if (!a.project) throw new Error('Which project? Give its id, from action list.'); const q = await other(a.project); if (q && !(await ed.open(q))) throw new Error(`"${q.name}" is open in another tab. Ask the user to close it there.`); return say(`${brief(ed.project)} is open now.`); }
      const all = await listProjects(); return say(all.map(s => `${brief(s.project)}, changed ${new Date(s.updated).toLocaleString('sv').slice(0, 16)}${s.id === here ? ', open now' : ''}${s.project.short ? `, a short of [${s.project.short.of}]` : ''}`).join('\n') || 'Only the project that is open, and it is empty.');
    }
    case 'review': return say(await check(a, by));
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
    case 'export_video': { const q = await other(a.project); return settle(ed.export({ format: a.format, height: a.height, quality: a.quality, from: a.from, to: a.to }, async (f, r) => {
      const res = await fetch(a.upload, { method: 'PUT', body: f }); if (!res.ok) throw new Error(`Could not save the file: ${await res.text()}`);
      ed.toast(`Saved ${a.path}`); return `Saved ${a.path}: ${r.width ? `${r.width}x${r.height}, ` : ''}${r.seconds.toFixed(1)}s, ${(r.bytes / 1e6).toFixed(1)} MB, rendered in ${r.took.toFixed(1)}s.`;
    }, q)); }
    case 'wait': { const j = ed.jobs.get(a.job); if (!j) throw new Error(`No job ${a.job}`); return settle(j); }
    default: throw new Error(`Unknown tool "${tool}"`);
  }
}
