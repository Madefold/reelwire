import { sourceLength, type Op } from './ops.ts';
import { clipEnd, newId, type Media, type Project } from './types.ts';

/** The files of one recording. They all began at the same moment. */
export interface Recorded { screen?: Media; camera?: Media; voice?: Media }

/** The canvas takes the shape of the first footage, unless a shape was chosen before. Small footage still gets sharp text. */
export function shape(p: Project, m: Media, name?: string): Extract<Op, { op: 'setProject' }>[] {
  if (m.kind === 'audio' || !m.width || !m.height || p.tracks.some(t => t.kind === 'visual' && t.clips.length)) return [];
  const long = Math.max(m.width, m.height), short = Math.min(m.width, m.height); let k = m.kind === 'image' ? 1920 / long : Math.min(1, 1920 / long); if (short * k < 720) k = Math.min(720 / short, 1920 / long);
  const fresh = p.width === 1920 && p.height === 1080, name0 = name && p.name === 'Untitled video' ? { name: name.replace(/\.[^.]+$/, '') } : {}, fps = m.fps && m.fps >= 23 && m.fps <= 60 ? { fps: m.fps } : {};
  return [{ op: 'setProject', ...(fresh ? { width: m.width * k, height: m.height * k } : {}), ...fps, ...name0 }];
}

/** A round picture in the corner at the bottom right. */
function corner(p: { width: number; height: number }, m: Media): { set: { x: number; y: number; scale: number }; crop: Record<string, number> } {
  const w = m.width || 16, h = m.height || 9, k = Math.min(p.width / w, p.height / h), side = Math.min(w, h) * k, small = Math.min(p.width, p.height), size = small * 0.3, off = small * 0.04 + size / 2, r = (n: number) => Math.round(n * 10000) / 10000;
  // A face is above the middle of a tall picture.
  const crop: Record<string, number> = w > h ? { left: r((1 - h / w) / 2), right: r((1 - h / w) / 2) } : { top: r((1 - w / h) * 0.3), bottom: r((1 - w / h) * 0.7) }, lift = w > h ? 0 : ((crop.top - crop.bottom) / 2) * h * k * (size / side);
  return { set: { x: r(0.5 - off / p.width), y: r(0.5 - (off + lift) / p.height), scale: r(size / side) }, crop: { ...crop, radius: 0.5 } };
}

/**
 * Puts a recording on the timeline. The screen, or else the camera, goes to the end of the main track, and what belongs to it lies above or below it at the same time.
 * A voice alone goes to the frame `at`. `ids` are the new clips, the most important one first.
 */
export function placeRecording(p: Project, r: Recorded, at: number): { ops: Op[]; ids: string[] } {
  const all = [r.screen, r.camera, r.voice].filter(m => !!m), first = r.screen ?? r.camera, ops: Op[] = all.filter(m => !p.media.some(x => x.id === m.id)).map(media => ({ op: 'addMedia', media })), ids: string[] = [], id = () => { const n = newId('c'); ids.push(n); return n; };
  const size = first ? shape(p, first) : [], canvas = { width: size[0]?.width ?? p.width, height: size[0]?.height ?? p.height }, main = p.tracks.find(t => t.kind === 'visual'), start = first ? (main?.clips.reduce((n, c) => Math.max(n, clipEnd(c)), 0) ?? 0) / p.fps : at / p.fps;
  // The two encoders can finish a frame or two apart. Trim only this small
  // difference so a partly recovered camera never cuts off a long screen take.
  const fps = size[0]?.fps ?? p.fps;
  let trim: { duration?: number } = {};
  if (r.screen && r.camera) {
    const screen = sourceLength(r.screen.duration, fps), camera = sourceLength(r.camera.duration, fps);
    if (Math.abs(screen - camera) <= 2) trim = { duration: Math.min(screen, camera) / fps };
  }
  ops.push(...size); if (first) ops.push({ op: 'addClip', id: id(), media: first.id, ...trim, ...(main ? { track: main.id } : {}) });
  if (r.screen && r.camera) { const { set, crop } = corner(canvas, r.camera), c = id(); ops.push({ op: 'addClip', id: c, media: r.camera.id, at: start, ...trim, ...set }, { op: 'addEffect', clips: [c], type: 'crop', params: crop }); }
  if (r.voice) ops.push({ op: 'addClip', id: id(), media: r.voice.id, at: start });
  return { ops, ids };
}
