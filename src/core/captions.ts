import type { Word } from './types.ts';

export interface Cue { start: number; end: number; text: string; words?: Word[] }

const TIME = '((?:\\d+:)?\\d{1,2}:\\d{1,2}(?:[.,]\\d{1,3})?)', TIMES = new RegExp(`^\\s*${TIME}\\s*-{1,2}>\\s*${TIME}`);
const stamp = (s: string) => { const [, h, m, sec, ms] = s.match(/^(?:(\d+):)?(\d+):(\d+)(?:[.,](\d+))?/)!; return +(h ?? 0) * 3600 + +m * 60 + +sec + +(ms ?? '0').padEnd(3, '0') / 1000; };
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'", lrm: '', rlm: '' };

/** Subtitle files come in several encodings. Most are UTF-8; old ones are UTF-16 or the Windows alphabet. */
export function readText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

/** Reads SRT and WebVTT, also when they are written loosely. Tags such as <i> are dropped. */
export function parseSrt(input: string): Cue[] {
  const cues: Cue[] = [], lines = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(TIMES); if (!m) continue;
    const start = stamp(m[1]), end = stamp(m[2]), said: string[] = [];
    while (lines[i + 1]?.trim() && !TIMES.test(lines[i + 1])) said.push(lines[++i]);
    // Some files have no empty line between captions. Then the last line is the number of the next one.
    if (TIMES.test(lines[i + 1] ?? '') && /^\s*\d+\s*$/.test(said.at(-1) ?? '')) said.pop();
    const text = said.join('\n').replace(/<[^>]+>|\{\\[^}]+\}/g, '').replace(/&(\w+);/g, (all, name: string) => ENTITIES[name] ?? all).trim();
    if (text && end > start) cues.push({ start, end, text });
  }
  return cues;
}
export function formatSrt(cues: Cue[]): string {
  const f = (s: number) => { const ms = Math.round(s * 1000); const p = (n: number, l = 2) => String(n).padStart(l, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
  return cues.map((c, i) => `${i + 1}\n${f(c.start)} --> ${f(c.end)}\n${c.text}\n`).join('\n');
}

const ABBR = /^(no|mr|mrs|ms|dr|st|vs|prof|sr|jr)\.$/i, SENTENCE = /[.!?。！？।…]["'”’)»]*$/, BREATH = /[,;:،、，؛]["'”’)»]*$|^[-–]+$/, list = (s: string) => new Set(s.split(' '));
/** Words that belong to the one after them, so a caption should not end on them. */
const LEANS = list("a an the of to in on at by for from with into and or but if as so that than is are was were be been am i we they he she my your our his her its their this these those no not very just more really how what where why who i'm we're you're it's don't can will would should could have has had un una uno el la los las lo le les l' de del della di da do dos das des du al au aux en em na no con com per por para pour y e et o ou que qui che mi tu su se sa ses mon ma mes ton ta ce cette ces je il elle on nous vous un' der die das dem den ein eine einen einem im zu zum zur mit und oder aber dass ich wir sie er es auf von für ki aur ya jo agar lekin toh kya bahut ek और या जो अगर लेकिन बहुत एक कि इस उस ये वो यह वह");
/** Words that belong to the one before them, so a caption should not start with them. */
const CLINGS = list('karo karna karen karke kare ka ke ko mein par hai hain tha thi hoon hun hoga hogi honge bhi hi wala wali wale raha rahi rahe sakte sakta sakti का के की को में से पर ने है हैं था थी थे हूँ हूं हो भी ही वाला वाली वाले रहा रही रहे सकते सकता सकती は が を に で と も の へ や か ね よ です ます');
/** "Show you" and "tell me" stay together. */
const GIVES = list('show tell give let help thank teach ask want make see get love'), WHOM = list('you me him her us them it');
/** A new thought often starts here. */
const STARTS = list('and but because so when where how what why who if then while after before with to for or which until about y pero porque cuando como para si et mais parce quand comment pour si und aber weil wenn wie um e ma perché quando come per mas porque quando como para aur lekin kyunki jab kaise toh phir और लेकिन क्योंकि जब कैसे तो फिर');
const WIDE = /[\u1100-\u11ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uff60]/g, wide = (s: string) => s.length + (s.match(WIDE)?.length ?? 0), core = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}]+$/gu, '').replace(/’/g, "'");
/** Words between longer pauses never share a caption. */
const PAUSE = 0.6;
/** Groups timed words into short captions. Of all the ways to divide what is said, it takes the one that reads best: lines of about the same length that end where a thought ends. */
export function cuesFromWords(input: Word[], maxWords = 5): Cue[] {
  const words = input.map(w => ({ ...w, text: w.text.trim() })).filter(w => w.text), n = words.length, most = Math.max(34, maxWords * 6.8), cues: Cue[] = [];
  const bare = words.map(w => core(w.text)), size = words.map(w => wide(w.text) + 1), sum = [0], stop = words.map(w => SENTENCE.test(w.text) && !ABBR.test(w.text)), rest = words.map((w, i) => (words[i + 1] ? words[i + 1].start - w.end : 1)); size.forEach(v => sum.push(sum.at(-1)! + v));
  // Languages without spaces come in single signs, and three of those are about one word.
  const count = [0]; for (const w of words) count.push(count.at(-1)! + (CJK.test(w.text) ? Math.max(1, w.text.length) / 3 : 1));
  for (let from = 0; from < n;) {
    let to = from + 1; while (to < n && rest[to - 1] <= PAUSE) to++;
    const best: { cost: number; back: number }[] = [{ cost: 0, back: from }];
    for (let j = from + 1; j <= to; j++) {
      let pick = { cost: Infinity, back: j - 1 };
      for (let i = j - 1; i >= from; i--) {
        const long = sum[j] - sum[i] - 1, many = count[j] - count[i]; if (i < j - 1 && (long > most || many > maxWords)) break;
        // How long lines are next to it decides what is even, so each sentence is measured by itself.
        let a = i, z = j - 1; while (a > from && !stop[a - 1]) a--; while (z < to - 1 && !stop[z]) z++;
        const all = sum[z + 1] - sum[a] - 1, ideal = all / Math.max(1, Math.ceil(Math.max(all / most, (count[z + 1] - count[a]) / maxWords) - 1e-9)), last = j - 1, time = words[last].end - words[i].start + Math.min(0.5, rest[last]);
        let cost = 0.3 + (long > ideal ? 6 : 3) * ((long - ideal) / most) ** 2 + (time < 0.7 ? (0.7 - time) * 2 : 0) + (many <= 1 && maxWords > 2 ? 0.35 : 0);
        for (let k = i; k < last; k++) if (stop[k]) cost += 1.1;
        if (j < to && !stop[last]) cost += (LEANS.has(bare[last]) ? 0.5 : 0) + (CLINGS.has(bare[j]) || (WHOM.has(bare[j]) && GIVES.has(bare[last])) ? 0.5 : 0) - (BREATH.test(words[last].text) ? 0.45 : 0) - (STARTS.has(bare[j]) ? 0.15 : 0) - Math.min(0.4, Math.max(0, rest[last] - 0.1)) + (ABBR.test(words[last].text) ? 0.8 : 0);
        if ((cost += best[i - from].cost) < pick.cost) pick = { cost, back: i };
      }
      best.push(pick);
    }
    const cuts: number[] = []; for (let j = to; j > from; j = best[j - from].back) cuts.unshift(j);
    let i = from; for (const j of cuts) { const part = words.slice(i, j); cues.push({ start: part[0].start, end: part.at(-1)!.end, text: joinWords(part), words: part }); i = j; }
    from = to;
  }
  // Each caption stays until the next one when the pause is short, so they do not flicker, and a little longer than the voice otherwise.
  return cues.map((c, i) => { const next = cues[i + 1]?.start ?? Infinity; return { ...c, end: next - c.end < 0.4 ? next : Math.min(next, c.end + 0.2) }; });
}
/** Speech models sometimes time the last words after the sound has ended. Those words share the time that is left. */
export function fitWords(words: Word[], limit: number): Word[] {
  let i = words.findIndex(w => w.end > limit); if (i < 0) return words;
  const room = () => 0.18 * (words.length - i), before = () => (i ? words[i - 1].end : 0);
  while (i > 0 && limit - before() < room()) i--;
  const late = words.slice(i), from = Math.max(before(), late[0].start <= limit - room() ? late[0].start : limit - 0.35 * late.length), all = late.reduce((n, w) => n + w.text.length, 0); let at = 0;
  return [...words.slice(0, i), ...late.map(w => { const start = from + ((limit - from) * at) / all; at += w.text.length; return { ...w, start, end: from + ((limit - from) * at) / all }; })];
}
const CJK = /[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]/, TOKEN = /[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]|[^\s\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]+/g;
/** What stands between two words. Chinese, Japanese and Thai have no spaces. */
export const space = (a: string, b: string) => (a && !(CJK.test(a.at(-1)!) && CJK.test(b[0])) ? ' ' : '');
export const joinWords = (ws: { text: string }[]) => ws.reduce((s, w) => s + space(s, w.text) + w.text, '');
/** Caption text with only some of its words. Line breaks between words that stay are kept. */
export function keepWords(text: string, words: { text: string }[], keep: boolean[]): string {
  const found = [...text.matchAll(TOKEN)]; if (found.length !== words.length) return joinWords(words.filter((_, i) => keep[i]));
  let last = -2; return found.reduce((out, m, i) => { if (!keep[i]) return out; const gap = last === i - 1 ? text.slice(found[last].index + found[last][0].length, m.index) : space(out, m[0]); last = i; return out + gap + m[0]; }, '');
}
/** Writes some words of a text differently, from the first to the last one. Null when the text does not have as many words as its timings say. */
export function swapWords(text: string, count: number, from: number, last: number, words: string): string | null { const found = [...text.matchAll(TOKEN)], a = found[from], z = found[last]; return found.length !== count ? null : (text.slice(0, a.index) + words + text.slice(z.index + z[0].length)).replace(/[ \t]{2,}/g, ' ').trim(); }
/** Estimated times for text that has none: every word gets a share of the time that fits its length. */
export function spread(text: string, seconds: number, from = 0): Word[] {
  const found = text.match(TOKEN) ?? [], all = found.reduce((n, w) => n + w.length, 0); let at = 0;
  return found.map(w => { const start = from + (seconds * at) / all; at += w.length; return { text: w, start, end: from + (seconds * at) / all }; });
}

/** Gives corrected text the timing of the words it replaces, so fixing a misheard word keeps the highlight in step. */
export function retime(old: Word[], text: string): Word[] {
  const next = text.match(TOKEN) ?? [], same = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, '');
  if (!old.length || !next.length) return [];
  let a = 0, b = 0; const least = Math.min(old.length, next.length);
  while (a < least && same(old[a].text, next[a])) a++;
  while (b < least - a && same(old[old.length - 1 - b].text, next[next.length - 1 - b])) b++;
  // Added words have no time of their own, so they share that of a neighbour.
  if (a + b === old.length && next.length > old.length) { if (a) a--; else b--; }
  const was = old.slice(a, old.length - b), now = next.slice(a, next.length - b), keep = (w: Word, t: string): Word => ({ ...w, text: t });
  let mid: Word[] = [];
  if (now.length === was.length) mid = was.map((w, i) => keep(w, now[i]));
  else if (now.length) mid = spread(now.join(' '), was.at(-1)!.end - was[0].start, was[0].start);
  return [...old.slice(0, a).map((w, i) => keep(w, next[i])), ...mid, ...(b ? old.slice(-b).map((w, i) => keep(w, next[next.length - b + i])) : [])];
}
