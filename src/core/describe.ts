import { fontsOf } from './fonts.ts';
import { ANIMATIONS, CAPTION_STYLES, TEXT_STYLES, listShaders } from './registry.ts';
import { clipEnd, projectFrames, type Clip, type Project, type ShaderDef } from './types.ts';

const s = (n: number) => `${Math.round(n * 1000) / 1000}`;

function clipLine(p: Project, c: Clip): string {
  const bits = [`[${c.id}] ${s(c.start / p.fps)}-${s(clipEnd(c) / p.fps)}s ${c.type}`];
  if (c.mediaId) bits.push(`media=${c.mediaId} source=${s(c.in)}-${s(c.in + (c.duration / p.fps) * c.speed)}s`);
  if (c.text) bits.push(`"${c.text.content.replace(/\n/g, '\\n').slice(0, 80)}" font=${c.text.font} size=${c.text.size} color=${c.text.color}`);
  if (c.generator) bits.push(`generator=${c.generator.type}${Object.keys(c.generator.params).length ? JSON.stringify(c.generator.params) : ''}`);
  const base = { speed: 1, volume: 1, duck: 0, clean: 0, fadeIn: 0, fadeOut: 0, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: 'contain', blend: 'normal' } as const;
  for (const [k, v] of Object.entries(base)) if ((c[k as keyof Clip] ?? v) !== v) bits.push(`${k}=${c[k as keyof Clip]}`);
  if (c.transition) bits.push(`transition=${c.transition.type}(${c.transition.duration}s)`);
  if (c.animIn) bits.push(`in=${c.animIn.type}(${c.animIn.duration}s)`);
  if (c.animOut) bits.push(`out=${c.animOut.type}(${c.animOut.duration}s)`);
  for (const e of c.effects) bits.push(`effect[${e.id}]=${e.type}${e.enabled ? '' : '(off)'}${JSON.stringify(e.params)}`);
  for (const [k, v] of Object.entries(c.keyframes)) bits.push(`keys.${k}=${v.map(f => `${s(f.t)}:${s(f.v)}`).join(',')}`);
  return '  ' + bits.join(' ');
}

/** A compact view of the project for an agent. Long tracks are shortened unless a range is asked for. */
export function describeProject(p: Project, o: { from?: number; to?: number; max?: number } = {}): string {
  const max = o.max ?? 60, a = (o.from ?? 0) * p.fps, b = (o.to ?? Infinity) * p.fps;
  const out = [`Project [${p.id}] "${p.name}" ${p.width}x${p.height} ${p.fps}fps, ${s(projectFrames(p) / p.fps)}s long, background ${p.background}${p.short ? `, a short of project [${p.short.of}]` : ''}`, '', 'MEDIA'];
  out.push(...(p.media.length ? p.media.map(m => m.kind === 'font' ? `  [${m.id}] font "${m.name}", in a text as font:"${m.family}"` : `  [${m.id}] ${m.kind} "${m.name}"${m.kind === 'image' ? '' : ` ${s(m.duration)}s`}${m.width ? ` ${m.width}x${m.height}` : ''}${m.kind === 'image' && m.duration ? `, moves, again every ${s(m.duration)}s` : ''}${m.fps ? ` ${s(m.fps)}fps` : ''}${m.kind === 'video' ? (m.hasAudio ? ' with sound' : ' silent') : ''}${m.words?.length ? `, words known${m.language ? ` (${m.language})` : ''}` : ''}`) : ['  none']));
  out.push('', 'TRACKS (last visual track is on top)');
  for (const t of p.tracks) {
    const hits = t.clips.filter(c => c.start < b && clipEnd(c) > a);
    out.push(`${t.id} "${t.name}" ${t.kind}${t.muted ? ' muted' : ''}${t.hidden ? ' hidden' : ''}, ${t.clips.length} clip${t.clips.length === 1 ? '' : 's'}`);
    out.push(...hits.slice(0, max).map(c => clipLine(p, c)));
    if (hits.length > max) out.push(`  ... ${hits.length - max} more. Ask for a from/to range to see them.`);
  }
  if (p.extensions.length) out.push('', `CUSTOM: ${p.extensions.map(e => `${e.kind} ${e.id}`).join(', ')}`);
  return out.join('\n');
}

const shader = (d: ShaderDef) => `  ${d.id}${d.author ? ' (custom)' : ''}: ${d.description}${d.params.length ? ` Params: ${d.params.map(q => `${q.name}${q.type === 'number' ? ` ${q.min}..${q.max}` : ` ${q.type}`} =${q.default}`).join('; ')}` : ''}`;
export function describeCatalog(p: Project): string {
  return [
    'EFFECTS (addEffect)', ...listShaders(p, 'effect').map(shader), '', 'TRANSITIONS (setTransition on the later clip)', ...listShaders(p, 'transition').map(shader), '',
    'GENERATORS (addClip type:"generator")', ...listShaders(p, 'generator').map(shader), '',
    `ANIMATIONS (animIn / animOut): ${ANIMATIONS.map(a => a.id + (a.textOnly ? ' (text only)' : '')).join(', ')}`,
    `TEXT STYLES (textStyle): ${TEXT_STYLES.filter(t => !t.words).map(t => t.id).join(', ')}`, `CAPTION STYLES (textStyle, or style in addCaptions): ${CAPTION_STYLES.map(t => `${t.id} (${t.words} word${t.words === 1 ? '' : 's'} at a time${t.text.highlight ? `, spoken word: ${t.text.spoken ?? 'color'}` : ''})`).join(', ')}`, `FONTS: ${fontsOf(p).join(', ')}`, 'EASES: linear, in, out, inOut, back, hold',
  ].join('\n');
}
