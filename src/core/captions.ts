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

const SMALL = /^(a|an|the|of|to|in|on|at|by|for|and|or|but|as|is|with|from|that|if|its|my|your|our|their)$/i, ABBR = /^(no|mr|mrs|ms|dr|st|vs|prof|sr|jr)\.$/i;
/** Groups timed words into short cues, breaking at pauses, sentence ends and length. */
export function cuesFromWords(words: Word[], maxWords = 5): Cue[] {
  const cues: Cue[] = []; let cur: Word[] = [];
  const flush = () => { if (cur.length) cues.push({ start: cur[0].start, end: cur.at(-1)!.end, text: joinWords(cur), words: cur }); cur = []; };
  for (const w of words) {
    const text = w.text.trim(); if (!text) continue;
    const prev = cur.at(-1);
    if (prev && (w.start - prev.end > 0.6 || (/[.!?。！？।]$/.test(prev.text) && !ABBR.test(prev.text)))) flush();
    else if (prev && (cur.length >= maxWords || joinWords(cur).length + text.length > 34)) {
      // "the", "of" and the like read better at the start of the next line than hanging at the end of this one.
      const hang = cur.length > 2 && (SMALL.test(prev.text) || ABBR.test(prev.text)) ? cur.pop()! : null;
      flush(); if (hang) cur.push(hang);
    }
    cur.push({ ...w, text });
  }
  flush();
  // A last word on its own would only flash, so it joins the line before it.
  for (let i = cues.length - 1; i > 0; i--) { const c = cues[i], b = cues[i - 1]; if (c.end - c.start < 0.45 && c.start - b.end < 0.4 && (b.words!.length <= maxWords) && !/[.!?。！？।]$/.test(b.text)) { const words = [...b.words!, ...c.words!]; cues.splice(i - 1, 2, { start: b.start, end: c.end, text: joinWords(words), words }); } }
  // Hold each cue until the next one when the pause is short, so captions do not flicker.
  return cues.map((c, i) => ({ ...c, end: cues[i + 1] && cues[i + 1].start - c.end < 0.4 ? cues[i + 1].start : c.end + (cues[i + 1] ? 0 : 0.2) }));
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
const space = (a: string, b: string) => (a && !(CJK.test(a.at(-1)!) && CJK.test(b[0])) ? ' ' : '');
export const joinWords = (ws: { text: string }[]) => ws.reduce((s, w) => s + space(s, w.text) + w.text, '');
/** Caption text with only some of its words. Line breaks between words that stay are kept. */
export function keepWords(text: string, words: { text: string }[], keep: boolean[]): string {
  const found = [...text.matchAll(TOKEN)]; if (found.length !== words.length) return joinWords(words.filter((_, i) => keep[i]));
  let last = -2; return found.reduce((out, m, i) => { if (!keep[i]) return out; const gap = last === i - 1 ? text.slice(found[last].index + found[last][0].length, m.index) : space(out, m[0]); last = i; return out + gap + m[0]; }, '');
}
/** Writes one word of a text differently. Empty when the text does not have as many words as its timings say. */
export function swapWord(text: string, count: number, at: number, word: string): string { const found = [...text.matchAll(TOKEN)], m = found[at]; return found.length !== count ? '' : (text.slice(0, m.index) + word + text.slice(m.index + m[0].length)).replace(/[ \t]{2,}/g, ' ').trim(); }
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
