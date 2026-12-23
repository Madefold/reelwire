import { expect, it } from 'vitest';
import { breakable, isRtl, visualOrder } from '../src/core/writing.ts';

const seen = (line: string) => { const w = line.split(' '); return visualOrder(w, isRtl(line)).map(o => w[o.i]).join(' '); };

// The right-hand side is what a reader sees from left to right, checked against the browser's own text layout in e2e/text.mjs.
it.each([
  ['The quick fox', 'The quick fox'], ['שלום לכולם ברוכים', 'ברוכים לכולם שלום'], ['مرحبا بكم في Reelwire 2026 اليوم', 'اليوم Reelwire 2026 في بكم مرحبا'], ['The word שלום עולם means hello', 'The word עולם שלום means hello'],
  ['נכון 10 20 אנשים', 'אנשים 20 10 נכון'], ['Room 12 in מלון 5 ירושלים today', 'Room 12 in ירושלים 5 מלון today'], ['2026 שנה', 'שנה 2026'], ['iPhone 17 خبر', 'iPhone 17 خبر'],
])('draws "%s" in reading order', (line, want) => expect(seen(line)).toBe(want));
it('takes the direction from the first letter, not from numbers or signs', () => { expect([isRtl('123 "שלום"'), isRtl('(hello) שלום'), isRtl('2026!'), isRtl('')]).toEqual([true, false, false, false]); });
it('breaks lines where a reader of that language would', () => {
  expect(breakable('Hello there').map(t => [t.text, t.space])).toEqual([['Hello', false], ['there', true]]);
  expect(breakable('今日は、「動画」です').map(t => t.text)).toEqual(['今', '日', 'は、', '「動', '画」', 'で', 'す']);
  const thai = breakable('สวัสดีครับยินดีต้อนรับ').map(t => t.text); expect(thai.join('')).toBe('สวัสดีครับยินดีต้อนรับ'); expect(thai.length).toBeLessThan(8); expect(thai.every(w => !/^[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/.test(w))).toBe(true);
  expect(breakable('a\n\nb').map(t => t.br ?? t.text)).toEqual(['a', true, true, 'b']);
});
