import { LOW } from './cover.ts';
import { divide, follow, overhang, type Seen } from './framing.ts';
import { applyOps, type Op } from './ops.ts';
import { cleanUp, cutOps, isFiller, playsOn, said, sentences, type Levels, type Said } from './script.ts';
import { clipEnd, emptyProject, projectFrames, type Clip, type Project, type Word } from './types.ts';

/** Finds the parts of a long talk that work on their own, and makes tall videos of them. */

/** Seconds: shorter than `least` says nothing, longer than `most` is no short any more. In between, `good` is best. */
const LONG = { least: 15, good: [20, 40], most: 60 };

/** A part of the timeline that could stand alone. Times are in seconds, `words` are the first one and the one after the last. */
export interface Pick { /** The same words have the same key, wherever they are on the timeline. */ key: string; from: number; to: number; words: [number, number]; title: string; score: number }

const list = (s: string) => new Set(s.split(' ')), plain = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}']/gu, ''), root = (w: string) => w.replace(/(?<=..)'(s|re|ve|ll|d|m)$/, '');
/** Whoever begins with one of these goes on with something that was said before. */
const LEANS = list('because which that this these those it he she they him her them therefore however also either neither otherwise porque eso esto ese esa ellos ellas él ella por parce que cela ça ce il elle ils elles weil das dies es er sie deshalb isso isto ele ela eles elas perché questo quello kyunki isliye yeh ye woh wo uska unka iska isse क्योंकि इसलिए यह ये वह वो उसका उनका इसका इससे');
/** Weaker: many people begin every thought with these. */
const LINKS = list('and but so or then well now okay ok yeah yes no right exactly y pero entonces o sí no bueno et mais donc alors oui non und aber also dann ja nein e mas então sim não ma allora sì aur lekin par magar toh to phir haan nahi matlab और लेकिन पर मगर तो फिर हाँ हां नहीं');
/** A promise, a claim or the start of a story: reasons to go on listening. */
const HOOKS = new RegExp(`(?<![\\p{L}\\p{M}])(${[
  "here'?s? (is )?(the thing|what|why|how)|the (truth|problem|secret|reason|biggest|best|worst|only|most|hardest|first time|difference|trick|answer|question)|no ?body|no one|most people|every ?(one|body)|let me (tell|show)|i('ll| will| want to) (tell|show)|imagine|what if|did you know|have you ever|if you (want|are|re)|how (to|do|did)|why (do|does|did|is|are)|one day|years ago|when i was|i (remember|used to|never|realized|learned|had no)|never|stop|mistakes?|turns out|believe it or not",
  'la verdad|el problema|el secreto|nadie|la mayoría|todo el mundo|imagina|qué pasa si|sabías que|alguna vez|si quieres|cómo|por qué|un día|hace años|cuando (yo )?era|nunca|errores?|resulta que', 'a verdade|o problema|o segredo|ninguém|a maioria|todo mundo|imagine|e se|você sabia|se você quer|como|por que|um dia|quando eu era|nunca|erros?', 'la vérité|le problème|le secret|personne|la plupart|tout le monde|imaginez|et si|saviez-vous|si vous voulez|comment|pourquoi|un jour|quand j\'étais|jamais|erreurs?', 'die wahrheit|das problem|das geheimnis|niemand|die meisten|jeder|stell dir vor|was wäre|wusstest du|wenn du|wie|warum|eines tages|als ich|nie(mals)?|fehler',
  'sach|sabse|koi nahi|zyadatar|log|socho|kya aap|agar aap|agar tum|kaise|kyun|kyon|ek din|jab main|kabhi|galti|asli', 'सच|सबसे|कोई नहीं|ज़्यादातर|ज्यादातर|सोचो|सोचिए|क्या आप|अगर आप|अगर तुम|कैसे|क्यों|एक दिन|जब मैं|कभी|गलती|ग़लती|असली',
].join('|')})(?![\\p{L}\\p{M}])`, 'giu');
/** Hellos, thanks and housekeeping belong to the long video. */
const CHATTER = /(?<![\p{L}\p{M}])(welcome( back)?|thank you|thanks|subscribe|see you|next (week|time|episode|video)|sponsor|good (morning|evening|afternoon)|hello|hi (everyone|everybody|guys)|bienvenid[oa]s|gracias|suscríb\w*|hasta la próxima|bem-vind[oa]s|obrigad[oa]|inscreva\w*|bienvenue|merci|abonnez\w*|willkommen|danke|abonnier\w*|namaste|namaskar|swagat|dhanyavaad|shukriya|नमस्ते|नमस्कार|स्वागत|धन्यवाद|शुक्रिया|सब्सक्राइब)(?![\p{L}\p{M}])/iu;
const NUMBER = /\d|(?<!\p{L})(two|three|four|five|six|seven|ten|twenty|thirty|fifty|hundred|thousand|million|billion|percent|dos|tres|cinco|diez|cien|mil|millones|deux|trois|cinq|dix|cent|mille|zwei|drei|fünf|zehn|hundert|tausend|lakh|crore|hazaar|do|teen|paanch)(?!\p{L})|लाख|करोड़|हज़ार|हजार|दो|तीन|पाँच|पांच/iu;
/** One of several things in a row, or the headline of the next one. */
const ORDER = list('first second third fourth fifth next finally lastly another number primero segundo tercero luego finalmente primeiro terceiro premier deuxième troisième enfin erstens zweitens drittens pehla doosra teesra पहला दूसरा तीसरा पहली दूसरी');
const ASKS = /[?？؟]["'”’)]*$/, STOPS = /[.!?。！？।…]["'”’)]*$/, clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

interface Line { from: number; to: number; start: number; end: number; text: string; words: string[]; /** How well a short could begin with it. */ opens: number; /** How much is in it. */ rich: number; chatter: boolean; asks: boolean; stops: boolean }

/** How much the subject changes before each line, 0 to 1: the words of the lines before it are compared with those after it. */
function turns(lines: Line[]): number[] {
  const stem = (w: string) => w.slice(0, 6), long = (w: string) => w.length > (/\p{Script=Latin}/u.test(w) ? 3 : 2), bags = lines.map(l => new Set(l.words.filter(long).map(stem))), seen = new Map<string, number>(); for (const b of bags) for (const w of b) seen.set(w, (seen.get(w) ?? 0) + 1);
  // Words that are everywhere say nothing about the subject.
  const weight = (w: string) => { const n = seen.get(w)!; return n < 2 || n > lines.length * 0.15 ? 0 : Math.log(lines.length / n); }, near = 6;
  const side = (from: number, to: number) => { const v = new Map<string, number>(); for (let i = Math.max(0, from); i < Math.min(lines.length, to); i++) for (const w of bags[i]) v.set(w, (v.get(w) ?? 0) + weight(w)); return v; };
  const raw = lines.map((_, i) => { if (!i) return 1; const a = side(i - near, i), b = side(i, i + near); let both = 0, x = 0, y = 0; for (const [w, v] of a) { x += v * v; both += v * (b.get(w) ?? 0); } for (const v of b.values()) y += v * v; return 1 - both / (Math.sqrt(x * y) || 1); });
  const mean = raw.reduce((n, v) => n + v, 0) / raw.length, spread = Math.sqrt(raw.reduce((n, v) => n + (v - mean) ** 2, 0) / raw.length) || 1; return raw.map(v => clamp(0.5 + (0.3 * (v - mean)) / spread));
}

function read(words: Said[]): Line[] {
  return sentences(words).map(([from, to]) => {
    const part = words.slice(from, to), text = part.map(w => w.text).join(' '), w = part.map(x => plain(x.text)).filter(Boolean), start = w.findIndex(x => !isFiller(x)), [first = '', next = ''] = w.slice(Math.max(0, start)).map(root), hooks = Math.min(2, [...text.matchAll(HOOKS)].length), asks = ASKS.test(part.at(-1)!.text), number = NUMBER.test(text), chatter = CHATTER.test(text);
    // "And why is that?" says nothing to somebody who has not heard the rest.
    const leans = LEANS.has(first) ? 0.9 : LINKS.has(first) ? (LEANS.has(next) ? 0.9 : asks ? 0.55 : 0.3) : 0, short = w.length < 3 || w.filter(x => x.length > 3 && !LEANS.has(root(x))).length < 2 ? 0.6 : w.length > 28 ? 0.3 : 0, vague = w.filter(x => LEANS.has(root(x))).length > w.length * 0.25 ? 0.4 : 0;
    return { from, to, start: part[0].start, end: part.at(-1)!.end, text, words: w, asks, stops: STOPS.test(part.at(-1)!.text), chatter, opens: (asks ? 0.6 : 0) + hooks * 0.45 + (number ? 0.25 : 0) - leans - short - vague - (chatter ? 1.2 : 0), rich: clamp(hooks * 0.3 + (number ? 0.35 : 0) + (asks ? 0.2 : 0) + (w.length > 5 ? 0.15 : 0)) };
  });
}

const title = (lines: Line[]) => { let t = ''; for (const l of lines) { t = `${t} ${l.text}`.trim(); if (l.words.length > 2 || t.split(' ').length > 3) break; } const words = t.split(' ').filter((w, i) => i || !isFiller(w)); let out = ''; for (const w of words) { if (out && out.length + w.length > 78) { out = `${out.replace(/[,;:.]$/, '')}…`; break; } out += (out ? ' ' : '') + w; } out = out.replace(/[.,;:]$/, ''); return out[0].toUpperCase() + out.slice(1); };

/** A part by its words, the first one and the one after the last, with a little air around them. */
function part(words: Said[], a: number, b: number, title: string, score = 1): Pick {
  const first = words[a], last = words[b - 1], before = words[a - 1]?.end ?? 0, after = words[b]?.start ?? Infinity;
  return { key: `${first.media}:${first.i}-${last.media}:${last.i}`, from: Math.max(0, first.start - Math.min(0.15, Math.max(0, first.start - before) / 2)), to: last.end + Math.min(0.45, Math.max(0, after - last.end) * 0.6), words: [a, b], title, score };
}
/** A part that somebody chose by its words. */
export const chosen = (p: Project, a: number, b: number): Pick => { const words = said(p); return part(words, a, b, title(read(words.slice(a, b)))); };
/** A part that somebody chose by its times. */
export function between(p: Project, from: number, to: number): Pick {
  const words = said(p), inside = (w: Said) => w.end > from + 0.05 && w.start < to - 0.05, a = words.findIndex(inside), b = words.findLastIndex(inside) + 1;
  return a < 0 ? { key: `${from}-${to}`, from, to, words: [0, 0], title: p.name, score: 1 } : { ...chosen(p, a, b), from, to };
}

/** The part a key stands for, as long as its words are still in the video. */
export function partOf(p: Project, key: string): Pick | null {
  const times = /^([\d.]+)-([\d.]+)$/.exec(key); if (times) return { key, from: Number(times[1]), to: Number(times[2]), words: [0, 0], title: p.name, score: 1 };
  const words = said(p), [a, b] = key.split('-').map(k => { const i = k.lastIndexOf(':'); return words.findIndex(w => w.media === k.slice(0, i) && w.i === Number(k.slice(i + 1))); }); return a >= 0 && b >= a ? chosen(p, a, b + 1) : null;
}

/** The best parts, best first. They never overlap. */
export function suggest(p: Project, most = 12): Pick[] {
  const words = said(p), lines = read(words); if (!lines.length) return [];
  const pick = (a: number, b: number, score: number) => part(words, lines[a].from, lines[b].to, title(lines.slice(a, b + 1)), score);
  if (lines.at(-1)!.end - lines[0].start < LONG.least * 2) return [pick(0, lines.length - 1, 1)];
  const turn = turns(lines), all: (Pick & { a: number; b: number })[] = [];
  for (let a = 0; a < lines.length; a++) for (let b = a; b < lines.length; b++) {
    const long = lines[b].end - lines[a].start; if (long > LONG.most) break; if (long < LONG.least) continue;
    const inside = lines.slice(a, b + 1), next = lines[b + 1], last = lines[b], rest = (i: number) => (lines[i] && lines[i - 1] ? clamp((lines[i].start - lines[i - 1].end) / 1.2) : 1), hole = Math.max(0, ...inside.slice(1).map((l, i) => l.start - inside[i].end));
    const rich = inside.reduce((n, l) => n + l.rich, 0) / inside.length, chatter = Math.min(3, inside.filter(l => l.chatter).length), seam = Math.max(0, ...turn.slice(a + 1, b + 1)) - 0.75;
    // A thought is complete when the next one begins with something of its own, best of all with a question.
    const goes = !!next && (LEANS.has(root(next.words[0] ?? '')) || LINKS.has(next.words[0])), closes = (last.asks ? -0.9 : 0) + (last.stops || !lines.some(l => l.stops) ? 0 : -1.2) + (!next ? 0.15 : next.asks && !last.asks ? 0.35 : goes ? -0.35 * (1 - rest(b + 1)) : 0.25) + (last.words.length < 4 || ORDER.has(last.words[0]) ? -0.5 : last.words.length <= 10 ? 0.15 : 0) + 0.3 * rest(b + 1);
    const size = long < LONG.good[0] ? (long - LONG.least) / (LONG.good[0] - LONG.least) : long > LONG.good[1] ? 1 - (long - LONG.good[1]) / (LONG.most - LONG.good[1]) : 1, dull = Math.max(0, long - LONG.good[0]) * 0.008;
    const score = (inside[0].opens < 0 ? 1.8 : 1.2) * inside[0].opens + 2 * rich + closes + 0.5 * size + 0.5 * (turn[a] + (next ? turn[b + 1] : 0.5)) - 0.8 * Math.max(0, seam) + 0.25 * rest(a) - 0.6 * chatter - (hole > 5 ? 1 : 0) - dull;
    all.push({ ...pick(a, b, score), a, b });
  }
  all.sort((x, y) => y.score - x.score); const out: typeof all = [];
  for (const x of all) { if (out.length >= most || x.score < all[0].score * 0.45) break; if (!out.some(o => x.a <= o.b && x.b >= o.a)) out.push(x); }
  return out.map(({ a: _, b: __, ...x }) => x);
}

// --- making them ----------------------------------------------------------------------------------------------------

export interface Making { name?: string; /** The look of the captions, or null for none. */ style?: string | null; /** Take out long pauses, filler words and repeated words. */ tighten?: boolean }
const TALL = { width: 1080, height: 1920 };
/** Pictures and videos that fill the frame, or nearly. A small picture in a corner stays what it is. */
const fills = (c: Clip) => (c.type === 'video' || c.type === 'image') && c.fit !== 'none' && c.scale >= 0.85 && Math.abs(c.x) < 0.12 && Math.abs(c.y) < 0.12 && !c.keyframes.scale?.some(k => k.v < 0.85);
/** Only what was heard around the parts that are used. An hour of words would be saved with every short otherwise. */
function around(p: Project, id: string, words: Word[] | undefined, heard: [number, number][] | undefined): { words?: Word[]; heard?: [number, number][] } {
  if (!words?.length) return {}; const used = p.tracks.flatMap(t => t.clips.filter(c => c.mediaId === id)), from = Math.min(...used.map(c => c.in)) - 20, to = Math.max(...used.map(c => c.in + (c.duration / p.fps) * c.speed)) + 20;
  const near = words.filter(w => w.start >= from && w.end <= to); return { words: near, ...(heard ? { heard: heard.flatMap(([a, b]): [number, number][] => { const x = Math.max(a, from), y = Math.min(b, to); return y > x ? [[x, y]] : []; }) } : {}) };
}

/** A part of the timeline as a tall project of its own, with captions. The files are shared, and the long video stays as it is. */
export function take(p: Project, from: number, to: number, o: Making = {}, levels?: Levels): Project {
  const end = projectFrames(p) / p.fps, act = (q: Project, ops: Op[]) => (ops.length ? applyOps(q, ops).project : q), wide = p.width > p.height, cuts = ([[0, from], [to, end]] as [number, number][]).filter(([a, b]) => b - a > 0.5 / p.fps);
  // Captions are made again below. The old ones have the lines and the place of the wide picture.
  let q: Project = { ...p, tracks: p.tracks.filter(t => t.id !== 'captions') }; const songs = new Set(playsOn(q)); if (cuts.length) q = act(q, [{ op: 'cutRanges', ranges: cuts, through: [...songs] }]);
  if (o.tighten) q = act(q, cutOps(q, cleanUp(q, { pauses: true, fillers: true, repeats: true }, levels)));
  const total = projectFrames(q), used = new Set(q.tracks.flatMap(t => t.clips.map(c => c.mediaId))), tidy = (c: Clip, i: number): Clip => {
    const out = { ...c }; if (!i) delete out.transition;
    // Music that went on in the long video ends softly here.
    if (c.type === 'audio' && songs.has(c.id) && clipEnd(c) === total && !c.fadeOut) out.fadeOut = Math.min(0.8, c.duration / q.fps / 4);
    if (!wide) return out; const { x: _, y: __, scale: ___, ...rest } = c.keyframes; if (fills(c)) return { ...out, x: 0, y: 0, scale: 1, fit: 'blur', keyframes: rest };
    if (c.type === 'text') { const { x: _a, ...keep } = c.keyframes; return { ...out, x: 0, y: Math.max(-0.34, Math.min(LOW.text, c.y)), keyframes: keep }; } return out;
  };
  q = { ...q, ...emptyProject(o.name ?? p.name), ...(wide ? TALL : { width: p.width, height: p.height }), fps: p.fps, background: p.background, extensions: p.extensions, media: q.media.filter(m => used.has(m.id) || m.kind === 'font'), tracks: q.tracks.filter((t, i) => !i || t.clips.length).map(t => ({ ...t, clips: t.clips.map(tidy) })) };
  q.media = q.media.map(({ words, heard, ...m }) => ({ ...m, ...around(q, m.id, words, heard) }));
  const words = o.style === null ? [] : said(q).map(({ text, start, end }) => ({ text, start, end })); return words.length ? act(q, [{ op: 'addCaptions', words, style: o.style ?? 'caption-pop' }]) : q;
}

/** The shots somebody has to look at before it is known which part of them fits into the frame. */
export const footage = (p: Project): Clip[] => p.tracks.flatMap(t => t.clips.filter(c => fills(c) && overhang(p, c)));
/** Shots with a face fill the frame and stay on it. The others are shown whole, in front of a soft copy of themselves. */
export function framed(p: Project, seen: (media: string) => Seen[]): Project {
  const shots = new Set(footage(p).map(c => c.id)); return { ...p, tracks: p.tracks.map(t => { const clips = t.clips.filter(c => shots.has(c.id)); if (!clips.length) return t; const found = follow(p, clips, seen); return { ...t, clips: t.clips.flatMap(c => (shots.has(c.id) ? divide(p, c, found.get(c.id) ?? []) : [c])) }; }) };
}
