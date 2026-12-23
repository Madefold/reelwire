import { clipEnd, findClip, type Track } from '../../core/types.ts';
import { ed } from '../editor.ts';
import type { Entry } from '../pop.tsx';
import { atLine, copy, detach, freeze, hasSound, inHand, paste, pasteLook, replace } from './clips.ts';

const failed = (e: Error) => ed.toast(e.message, true);

/** What can be done with the selected clips. */
export function clipMenu(): (Entry | null)[] {
  const c = findClip(ed.project, ed.selection[0] ?? '')?.clip, one = ed.selection.length === 1 ? c : undefined, held = inHand(), under = atLine(), there = !!one && ed.frame > one.start && ed.frame < clipEnd(one);
  return [
    { label: 'Split', icon: 'split', keys: 'S', off: !under, run: () => ed.split() },
    null,
    { label: 'Cut', icon: 'cut', keys: 'Ctrl+X', off: !c, run: () => copy(true) },
    { label: 'Copy', icon: 'copy', keys: 'Ctrl+C', off: !c, run: () => copy() },
    { label: 'Paste', icon: 'paste', keys: 'Ctrl+V', off: !held, run: () => void paste().catch(failed) },
    ...(held && c && c.type !== 'audio' ? [{ label: 'Paste look', icon: 'look', off: held.clips[0].clip.type === 'audio' || held.clips[0].clip.id === one?.id, run: pasteLook }] : []),
    { label: 'Duplicate', icon: 'layers', keys: 'Ctrl+D', off: !c, run: () => ed.duplicate(ed.selection) },
    ...(one?.mediaId ? [null, ...(one.type === 'video' ? [{ label: 'Freeze frame', icon: 'freeze', off: !there, note: there ? undefined : 'Move the orange line over it', run: () => void freeze(one).catch(failed) }] : []), ...(one.type === 'video' && hasSound(one) ? [{ label: 'Detach sound', icon: 'wave', run: () => detach(one) }] : []), { label: 'Replace file', icon: 'swap', run: () => void replace(one).catch(failed) }] : []),
    null,
    { label: 'Delete', icon: 'trash', keys: 'Del', off: !c, bad: true, run: () => ed.remove() },
  ];
}
/** What can be done at an empty place of a track. */
export function laneMenu(t: Track): (Entry | null)[] {
  return [
    { label: 'Paste', icon: 'paste', keys: 'Ctrl+V', off: !inHand(), run: () => void paste().catch(failed) },
    { label: 'Select all on this track', icon: 'check', off: !t.clips.length, run: () => ed.select(t.clips.map(c => c.id)) },
    { label: 'Close gaps', icon: 'magnet', off: !t.clips.some((c, i) => c.start !== (i ? clipEnd(t.clips[i - 1]) : 0)), run: () => ed.do(ed.step([{ op: 'closeGaps', track: t.id }]), 'Close gaps') },
  ];
}
export function trackMenu(t: Track, rename: () => void): (Entry | null)[] {
  const same = ed.project.tracks.filter(x => x.kind === t.kind), kin = same.filter(x => x.id !== 'captions'), i = kin.indexOf(t), fixed = t.id === ed.mainId || t.id === 'captions';
  // Pictures are listed from the top layer down, sounds from the first one down.
  const to = (way: 1 | -1) => kin[i + (t.kind === 'visual' ? way : -way)], move = (way: 1 | -1) => { const x = to(way); if (x) ed.do([{ op: 'updateTrack', track: t.id, position: same.indexOf(x) }], 'Move track'); };
  return [
    { label: 'Rename', icon: 'pencil', run: rename },
    { label: 'Move up', icon: 'up', off: fixed || !to(1) || to(1)?.id === ed.mainId, run: () => move(1) },
    { label: 'Move down', icon: 'down', off: fixed || !to(-1) || to(-1)?.id === ed.mainId, run: () => move(-1) },
    ...laneMenu(t).slice(1),
    null,
    { label: 'Delete track', icon: 'trash', bad: true, off: t.id === ed.mainId || (t.kind === 'audio' && kin.length < 2), run: () => ed.do([{ op: 'deleteTrack', track: t.id }], `Delete ${t.name}`) },
  ];
}
