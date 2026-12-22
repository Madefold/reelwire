import type { Word } from './types.ts';

export interface Cue { start: number; end: number; text: string; words?: Word[] }

const stamp = (s: string) => { const m = s.trim().match(/(?:(\d+):)?(\d+):(\d+)[.,](\d{1,3})/); return m ? +(m[1] ?? 0) * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000 : NaN; };

/** Reads SRT and WebVTT. Tags such as <i> are dropped. */
export function parseSrt(input: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of input.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n'); const i = lines.findIndex(l => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->'); const start = stamp(a), end = stamp(b);
    const text = lines.slice(i + 1).join('\n').replace(/<[^>]+>|\{\\[^}]+\}/g, '').trim();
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
const CJK = /[぀-ヿ㐀-鿿฀-๿]/;
export const joinWords = (ws: { text: string }[]) => ws.reduce((s, w) => (s && !(CJK.test(s.at(-1)!) && CJK.test(w.text[0])) ? `${s} ${w.text}` : s + w.text), '');

/** Gives corrected text the timing of the words it replaces, so fixing a misheard word keeps the highlight in step. */
export function retime(old: Word[], text: string): Word[] {
  const next = text.match(/[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]|[^\s\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]+/g) ?? [], same = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, '');
  if (!old.length || !next.length) return [];
  let a = 0, b = 0; const least = Math.min(old.length, next.length);
  while (a < least && same(old[a].text, next[a])) a++;
  while (b < least - a && same(old[old.length - 1 - b].text, next[next.length - 1 - b])) b++;
  // Added words have no time of their own, so they share that of a neighbour.
  if (a + b === old.length && next.length > old.length) { if (a) a--; else b--; }
  const was = old.slice(a, old.length - b), now = next.slice(a, next.length - b), keep = (w: Word, t: string): Word => ({ ...w, text: t });
  let mid: Word[] = [];
  if (now.length === was.length) mid = was.map((w, i) => keep(w, now[i]));
  else if (now.length) { const from = was[0].start, span = was.at(-1)!.end - from, all = now.reduce((n, w) => n + w.length, 0); let at = 0; mid = now.map(w => { const start = from + (span * at) / all; at += w.length; return { text: w, start, end: from + (span * at) / all }; }); }
  return [...old.slice(0, a).map((w, i) => keep(w, next[i])), ...mid, ...(b ? old.slice(-b).map((w, i) => keep(w, next[next.length - b + i])) : [])];
}
