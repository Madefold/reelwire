import { sounds } from '../../core/hearing.ts';
import type { Op } from '../../core/ops.ts';
import type { Range } from '../../core/ranges.ts';
import { audible, matched, voiced } from '../../core/sound.ts';
import { findClip, type Clip, type Project } from '../../core/types.ts';
import type { Editor } from '../editor.ts';

/** How much quieter music gets while somebody speaks, in decibels. */
export const STEP_BACK = 12;
/** The part of its file that a clip plays, in seconds. */
export const played = (p: Project, c: Clip): Range => [c.in, c.in + (c.duration / p.fps) * c.speed];

/**
 * Measures clips and says which volumes make them equally loud. What is left of one file after cutting is measured together, so that a
 * soft sentence stays soft. Without `ids` it takes all voices, or everything when nobody speaks.
 */
export async function matchVolume(ed: Editor, ids?: string[]): Promise<Op[]> {
  await ed.measured(); const p = ed.project, gone = ids?.find(id => !findClip(p, id)); if (gone) throw new Error(`No clip "${gone}". Ids change when clips are split.`); const files = new Map<string, Clip[]>(), ops: Op[] = []; let heard = false;
  const voice = (c: Clip) => { const l = ed.levels.get(c.mediaId!); return !!p.media.find(m => m.id === c.mediaId)!.words?.length || !l?.length || sounds(l) === 'voice'; };
  let clips = p.tracks.flatMap(t => t.clips.filter(c => (ids ? ids.includes(c.id) : !t.muted && !c.duck) && audible(p, c) && !ed.missing.has(c.mediaId!))); if (!ids && clips.some(voice)) clips = clips.filter(voice);
  for (const c of clips) files.set(c.mediaId!, [...(files.get(c.mediaId!) ?? []), c]);
  for (const [file, list] of files) {
    const volume = matched(await ed.work.call('loud', file, list.map(c => played(p, c))), 10); if (volume === null) continue; heard = true;
    const plain = list.filter(c => !c.keyframes.volume?.length && Math.abs(c.volume - volume) > 0.005); if (plain.length) ops.push({ op: 'updateClips', clips: plain.map(c => c.id), set: { volume } });
    // A volume that changes over time keeps its shape. Its loudest moment gets the measured value.
    for (const c of list) { const keys = c.keyframes.volume ?? [], top = Math.max(...keys.map(k => k.v)); if (top > 0 && Math.abs(top - volume) > 0.005) ops.push({ op: 'setKeyframes', clip: c.id, prop: 'volume', keys: keys.map(k => ({ ...k, v: Math.round((k.v / top) * volume * 1000) / 1000 })) }); }
  }
  if (!heard) throw new Error(`There is nothing to hear in ${ids?.length === 1 ? 'this clip' : 'these clips'}.`); return ops;
}

const offered = new Set<string>();
/** Once a video has music and a voice, the music can make room. Offered once per project. */
export async function offerRoom(ed: Editor) {
  await ed.measured(); const p = ed.project; if (offered.has(p.id)) return;
  const music = p.tracks.filter(t => t.kind === 'audio' && !t.muted).flatMap(t => t.clips.filter(c => !c.duck && audible(p, c) && ed.levels.has(c.mediaId!) && sounds(ed.levels.get(c.mediaId!)!) === 'music')).map(c => c.id);
  if (!music.length || !voiced(p, music, m => ed.talk(m))) return; offered.add(p.id);
  ed.toast('Music can step back while somebody speaks.', false, { label: 'Turn on', run: () => { ed.do([{ op: 'updateClips', clips: music.filter(id => findClip(ed.project, id)), set: { duck: STEP_BACK } }], 'Make room for voices'); } });
}
