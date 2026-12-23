/** How text is laid out in the world's scripts: where a line may break and in which order words appear. Drawing happens elsewhere. */

const RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u, LETTER = /\p{L}/u;
/** Whether a text is written from right to left, judged by its first letter as browsers do. */
export const isRtl = (text: string) => RIGHT.test(text.match(LETTER)?.[0] ?? '');
/** Joined scripts fall apart when letters are moved away from each other. */
export const joined = (text: string) => /[\u0600-\u08ff\u0900-\u0dff\u0f00-\u0fff\ufb50-\ufdff\ufe70-\ufefc]/.test(text);

/** The order in which the words of a line appear from left to right, each with its own direction. */
export function visualOrder(words: string[], rtl: boolean): { i: number; rtl: boolean }[] {
  const strong = words.map(w => { const l = w.match(LETTER)?.[0]; return l === undefined ? null : RIGHT.test(l); }), sides: boolean[] = [];
  // Numbers follow the word before them. Signs and emoji take the side both neighbours agree on.
  words.forEach((w, i) => { const s = strong[i], before = i ? sides[i - 1] : rtl; if (s !== null) sides.push(s); else if (/\p{N}/u.test(w)) sides.push(before); else { const after = strong.slice(i + 1).find(x => x !== null) ?? rtl; sides.push(before === after ? before : rtl); } });
  const runs: { rtl: boolean; at: number[] }[] = []; sides.forEach((s, i) => { const r = runs.at(-1); if (r?.rtl === s) r.at.push(i); else runs.push({ rtl: s, at: [i] }); });
  return (rtl ? runs.reverse() : runs).flatMap(r => (r.rtl ? [...r.at].reverse() : r.at).map(i => ({ i, rtl: r.rtl })));
}

export interface Piece { text: string; space: boolean; br?: true }
const NO_SPACES = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/, CJK = '\\u3040-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff', HAS_CJK = new RegExp(`[${CJK}]`);
/** Closing signs, small kana and the long-vowel mark never start a line; opening brackets never end one. */
const CELL = new RegExp(`[「『（〈《【]*[${CJK}][、。，．！？：；」』）〉》】ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ]*|[^${CJK}「『（〈《【]+|[「『（〈《【]+`, 'g');
const byWord = new Intl.Segmenter(undefined, { granularity: 'word' }), byLetter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const letters = (text: string) => Array.from(byLetter.segment(text), s => s.segment);

/** Splits text where a line may break: at spaces, between Chinese and Japanese characters, and between Thai, Khmer or Burmese words. */
export function breakable(text: string): Piece[] {
  const out: Piece[] = [];
  text.split('\n').forEach((line, n) => {
    if (n) out.push({ text: '', space: false, br: true });
    for (const chunk of line.split(/[ \t]+/).filter(Boolean)) {
      let parts = [chunk];
      if (NO_SPACES.test(chunk)) { parts = []; for (const s of byWord.segment(chunk)) if (s.isWordLike || !parts.length) parts.push(s.segment); else parts[parts.length - 1] += s.segment; }
      else if (HAS_CJK.test(chunk)) parts = chunk.match(CELL) ?? [chunk];
      parts.forEach((t, i) => out.push({ text: t, space: i === 0 && !!out.length && !out.at(-1)!.br }));
    }
  });
  return out;
}
