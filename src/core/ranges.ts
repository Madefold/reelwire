/** Stretches of time, as [from, to] in seconds. */
export type Range = [number, number];

/** The same time in as few stretches as possible, in order. */
export function merge(list: Range[], near = 0.05): Range[] { const out: Range[] = []; for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) { const l = out.at(-1); if (l && a <= l[1] + near) l[1] = Math.max(l[1], b); else out.push([a, b]); } return out; }
/** What is wanted and not there yet. Leftovers shorter than `least` do not count. */
export function missing(want: Range[], have: Range[], least = 0.3): Range[] {
  const out: Range[] = []; for (const [a, b] of want) { let from = a; for (const [x, y] of merge(have)) { if (y <= from || x >= b) continue; if (x - from > least) out.push([from, x]); from = Math.max(from, y); } if (b - from > least) out.push([from, b]); } return out;
}
