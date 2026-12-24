import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { space } from '../../core/captions.ts';
import { paragraphs, type Cut, type Said } from '../../core/script.ts';
import { ed, timecode } from '../editor.ts';
import { PopMenu, type Spot } from '../pop.tsx';
import { script, type Edge, type Run } from './state.ts';

/** Colours words without touching the page, so an hour of speech stays quick. The looks are in style.css. These ranges stay as they are when the page changes, because the browser needs far too long to keep hundreds of them up to date. */
function paint(name: string, runs: Run[], span: (i: number) => Element | null) {
  if (!('highlights' in CSS)) return; const ranges = runs.flatMap(([a, b]) => { const x = span(a)?.firstChild, y = span(b)?.firstChild; return x && y ? [new StaticRange({ startContainer: x, startOffset: 0, endContainer: y, endOffset: y.textContent!.length })] : []; });
  if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges)); else CSS.highlights.delete(name);
}
const NAMES = ['script-pick', 'script-found', 'script-move', 'script-now'];

export function Text({ gone, kept }: { gone: Cut[]; kept: Cut[] }) {
  const root = useRef<HTMLDivElement>(null), caret = useRef<HTMLElement>(null), words = script.words, fps = ed.project.fps, groups = useMemo(() => paragraphs(words), [words]), tidy = !!script.tidy, [menu, ask] = useState<Spot | null>(null), still = useRef(0), spoken = useRef(-1);
  const finds = useMemo(() => { const out: (Cut & { stays: boolean })[][] = groups.map(() => []), of = (i: number) => groups.findIndex(([a, b]) => i >= a && i < b); for (const [list, stays] of [[gone, false], [kept, true]] as const) for (const c of list) { const g = of(c.words ? c.words[0] : c.after); if (g >= 0) out[g].push({ ...c, stays }); if (c.words) for (let n = g + 1; n < groups.length && groups[n][0] <= c.words[1]; n++) out[n].push({ ...c, stays }); } return out; }, [groups, gone, kept]);

  // --- from words to places and back ---
  const live = useRef({ groups, words }); live.current = { groups, words };
  const span = (i: number): HTMLElement | null => { const g = live.current.groups.findIndex(([a, b]) => i >= a && i < b); return root.current?.querySelectorAll<HTMLElement>(':scope > [data-from]')[g]?.querySelector(`[data-w="${i - live.current.groups[g][0]}"]`) ?? null; };
  const rtl = (el: Element) => getComputedStyle(el).direction === 'rtl';
  /** The word closest to a point, and whether the point is past its middle. */
  const at = (x: number, y: number): Edge | null => {
    let near: HTMLElement | null = null, best = Infinity; const far = (a: number, b: number, v: number) => (v < a ? a - v : v > b ? v - b : 0);
    for (const p of root.current!.querySelectorAll<HTMLElement>(':scope > [data-from]')) { const r = p.getBoundingClientRect(), d = far(r.top, r.bottom, y); if (d < best) { best = d; near = p; } } if (!near) return null;
    let hit: HTMLElement | null = null, past = false; best = Infinity; const flip = rtl(near.querySelector('p')!);
    for (const w of near.querySelectorAll<HTMLElement>('[data-w]')) for (const r of w.getClientRects()) { const d = far(r.top, r.bottom, y) * 30 + far(r.left, r.right, x); if (d < best) { best = d; hit = w; past = x > (r.left + r.right) / 2 !== flip; } }
    return hit ? { i: Number(near.dataset.from) + Number(hit.dataset.w), past } : null;
  };
  const show = (i: number, block: ScrollLogicalPosition = 'nearest') => span(i)?.scrollIntoView({ block });
  const speak = () => paint('script-now', spoken.current >= 0 ? [[spoken.current, spoken.current]] : [], span);
  useLayoutEffect(() => { speak(); paint('script-pick', script.fixing ? [] : script.runs, span); paint('script-found', script.hits, span); paint('script-move', script.moving ? [script.moving] : [], span);
    const c = caret.current, { i, past } = script.spot, w = c && span(i); if (!c || !w) return; const box = root.current!.getBoundingClientRect(), r = [...w.getClientRects()].at(past ? -1 : 0)!; c.style.translate = `${(past !== rtl(w) ? r.right + 1 : r.left - 3) - box.left}px ${r.top - box.top}px`; c.style.height = `${r.height}px`;
  });
  useEffect(() => () => { if ('highlights' in CSS) for (const n of NAMES) CSS.highlights.delete(n); }, []);
  // The word that is spoken. It comes into view unless someone is reading somewhere else.
  useEffect(() => { let was = -2, el: Element | null = null; return ed.onFrame(() => {
    const i = script.now(); if (i === was && el?.isConnected) return; const first = was === -2; was = spoken.current = i; speak(); el = i >= 0 ? span(i) : null; if (!el || first || performance.now() - still.current < 4000 || (!ed.playing && root.current?.contains(document.activeElement))) return;
    const r = el.getBoundingClientRect(), box = root.current!.parentElement!.getBoundingClientRect(); if (r.top < box.top + 8 || r.bottom > box.bottom - 40) el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }); }, [words]);
  // A find or an arrow key can lead to a word that is out of sight.
  const head = script.head, chosen = script.runs.length > 0; useEffect(() => { if (chosen) show(head); }, [head, chosen]);

  const down = (ev: React.PointerEvent) => {
    if (ev.button || ev.pointerType === 'touch' || (ev.target as Element).closest('button, input, [role=button]')) return; const w = at(ev.clientX, ev.clientY); if (!w) return; ev.preventDefault(); root.current!.focus({ preventScroll: true });
    if (script.moving) { script.aim(w); return script.drop(); } if (tidy) return script.go(w.i);
    const run = script.runs.length === 1 ? script.runs[0] : null, held = !ev.shiftKey && !!run && w.i >= run[0] && w.i <= run[1], x0 = ev.clientX, y0 = ev.clientY; let far = false; if (!held) script.to(w.i, ev.shiftKey);
    const scroller = root.current!.parentElement!, move = (m: PointerEvent) => {
      if (!far && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return; const q = at(m.clientX, m.clientY), box = scroller.getBoundingClientRect(); if (!q) return; if (m.clientY > box.bottom - 24) scroller.scrollTop += 14; else if (m.clientY < box.top + 24) scroller.scrollTop -= 14;
      if (held) { if (!far) script.hold(); script.aim(q); } else if (q.i !== script.head) script.to(q.i, true); far = true;
    };
    const off = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', stop); removeEventListener('keydown', key, true); }, up = () => { off(); if (held) { if (far) script.drop(); else script.to(w.i); } }, stop = () => { off(); script.letGo(); }, key = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.stopPropagation(); stop(); } };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', stop); addEventListener('keydown', key, true);
  };
  const key = (ev: React.KeyboardEvent) => {
    if (ev.target !== ev.currentTarget || !words.length) return; const k = ev.key, mod = ev.ctrlKey || ev.metaKey, held = !!script.moving, { spot } = script, i = held ? spot.i : script.runs.length ? script.head : Math.max(0, script.now()), el = span(i), back = el && rtl(el) ? 1 : -1, g = groups.find(([a, b]) => i >= a && i < b) ?? groups[0], step = k === 'ArrowLeft' ? back : k === 'ArrowRight' ? -back : 0; let hit = true;
    const line = (way: 1 | -1): Edge => { const r = el?.getClientRects()[0], n = r && at((r.left + r.right) / 2, way > 0 ? r.bottom + r.height * 0.7 : r.top - r.height * 0.7); return !n || n.i === i ? { i: way > 0 ? g[1] : g[0] - 1, past: way < 0 } : n; };
    // Words that are held go between two others, so the first place of a paragraph is before its first word.
    const between = (to: number): Edge => (groups.some(([a]) => a === to) ? { i: to, past: false } : { i: to - 1, past: true });
    const go: Edge | null = step ? (held ? between(spot.i + Number(spot.past) + step) : { i: i + step, past: false }) : k === 'ArrowDown' ? line(1) : k === 'ArrowUp' ? line(-1) : k === 'Home' ? { i: mod ? 0 : g[0], past: false } : k === 'End' ? { i: (mod ? words.length : g[1]) - 1, past: true } : k === 'PageDown' ? { i: i + 80, past: true } : k === 'PageUp' ? { i: i - 80, past: false } : null;
    if (go && !ev.altKey) { if (held) { script.aim(go); show(script.spot.i); } else script.to(go.i, ev.shiftKey); } else if (mod && k.toLowerCase() === 'a') script.choose([[0, words.length - 1]]); else if (mod || ev.altKey) hit = false;
    else if (k === 'Delete' || k === 'Backspace') { if (!tidy) script.remove(); } else if (k === 'Enter' && held) script.drop(); else if ((k === 'Enter' || k === 'F2') && script.runs.length) script.fix(); else if (k === 'Escape' && (held || script.runs.length || tidy)) { if (held) script.letGo(); else if (tidy) script.stop(); else script.choose([]); } else hit = false;
    if (hit) { ev.preventDefault(); ev.stopPropagation(); }
  };
  useEffect(() => {
    // Chrome sends these to what has the focus, Firefox to the page, so they are caught there.
    const kinds = ['copy', 'cut', 'paste'] as const, on = (ev: ClipboardEvent) => {
      if (document.activeElement !== root.current || !(ev.type === 'paste' ? script.moving : script.runs.length)) return; ev.preventDefault(); ev.stopPropagation();
      if (ev.type === 'paste') return script.drop(); ev.clipboardData?.setData('text/plain', script.text); if (ev.type === 'cut' && !script.tidy) script.hold();
    };
    for (const k of kinds) document.addEventListener(k, on, true); return () => { for (const k of kinds) document.removeEventListener(k, on, true); };
  }, []);
  const context = (ev: React.MouseEvent) => { ev.preventDefault(); const w = at(ev.clientX, ev.clientY); if (!w || tidy) return; if (!script.runs.some(([a, b]) => w.i >= a && w.i <= b)) script.to(w.i); ask({ x: ev.clientX, y: ev.clientY }); };
  const one = script.runs.length === 1, seen = new Map<string, number>(), id = (w: Said) => { const k = `${w.media}:${w.i}`, n = seen.get(k) ?? 0; seen.set(k, n + 1); return `${k}:${n}`; };
  return <div ref={root} className={`words ${script.moving ? 'moving' : ''}`} role="textbox" aria-multiline="true" aria-readonly="true" aria-label="Script" tabIndex={0} onPointerDown={down} onPointerMove={ev => { const w = script.moving && !ev.buttons && at(ev.clientX, ev.clientY); if (w) script.aim(w); }} onKeyDown={key} onContextMenu={context} onWheel={() => { still.current = performance.now(); }}
    onDoubleClick={ev => { if (!tidy && (ev.target as Element).closest('[data-w]')) script.fix(); }} onClick={ev => { const f = (ev.target as Element).closest<HTMLElement>('[data-find]'); if (f) return script.flip(f.dataset.find!); if ((ev.nativeEvent as PointerEvent).pointerType !== 'touch' || (ev.target as Element).closest('button, input')) return; const w = at(ev.clientX, ev.clientY); if (!w) return; if (script.moving) { script.aim(w); script.drop(); } else if (tidy) script.go(w.i); else script.to(w.i); }}>
    {groups.map(([a, b], g) => <Paragraph key={id(words[a])} words={words.slice(a, b)} from={a} fps={fps} finds={finds[g]} fixing={script.fixing && script.fixing[0] >= a && script.fixing[0] < b ? [script.fixing[0] - a, Math.min(b, script.fixing[1] + 1) - 1 - a] : null} />)}
    {script.moving && <i ref={caret} className="caret" />}
    {one && !script.fixing && !tidy && <Grips span={span} at={at} />}
    {menu && <PopMenu at={menu} label="Words" onClose={() => { ask(null); root.current?.focus({ preventScroll: true }); }} items={[{ label: 'Delete', icon: 'trash', keys: 'Del', run: () => script.remove() }, { label: 'Correct', icon: 'pencil', keys: 'Enter', off: !one, run: () => script.fix() }, { label: 'Move', icon: 'swap', keys: 'Ctrl+X', off: !one, run: () => script.hold() }, null, { label: 'Copy the text', icon: 'copy', keys: 'Ctrl+C', run: () => void navigator.clipboard.writeText(script.text) }]} />}
  </div>;
}

/** On a touch screen the ends of a selection can be pulled. */
function Grips({ span, at }: { span: (i: number) => HTMLElement | null; at: (x: number, y: number) => Edge | null }) {
  const [a, b] = script.runs[0], ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = ref.current!, root = el.parentElement!.getBoundingClientRect(); [a, b].forEach((i, k) => { const r = [...(span(i)?.getClientRects() ?? [])].at(k ? -1 : 0), g = el.children[k] as HTMLElement; if (r) g.style.translate = `${(k ? r.right : r.left) - root.left}px ${r.bottom - root.top}px`; }); });
  const pull = (ev: React.PointerEvent, end: 0 | 1) => { ev.preventDefault(); ev.stopPropagation(); script.anchor = end ? a : b; const move = (m: PointerEvent) => { const w = at(m.clientX, m.clientY - 24); if (w && w.i !== script.head) script.to(w.i, true); }, up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); }; addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up); };
  return <div ref={ref} className="grips" aria-hidden="true"><i onPointerDown={ev => pull(ev, 0)} /><i onPointerDown={ev => pull(ev, 1)} /></div>;
}

interface Shown { words: Said[]; from: number; fps: number; finds: (Cut & { stays: boolean })[]; fixing: Run | null }
const alike = (a: Shown, b: Shown) => a.from === b.from && a.fps === b.fps && a.words.length === b.words.length && a.words[0].start === b.words[0].start && a.fixing?.join() === b.fixing?.join() && a.finds.length === b.finds.length && a.words.every((w, i) => w.text === b.words[i].text) && a.finds.every((f, i) => f.key === b.finds[i].key && f.stays === b.finds[i].stays && f.to - f.from === b.finds[i].to - b.finds[i].from && f.after === b.finds[i].after);
const Paragraph = memo(function Paragraph({ words, from, fps, finds, fixing }: Shown) {
  const out: ReactNode[] = [], word = (k: number) => <span key={k} data-w={k}>{words[k].text}</span>, gap = (k: number) => (words[k + 1] ? space(words[k].text, words[k + 1].text) : '');
  const inside = (c: Cut) => (c.words ? [Math.max(0, c.words[0] - from), Math.min(words.length - 1, c.words[1] - from)] : null), title = (c: { stays: boolean }) => (c.stays ? 'Stays. Click to take it out' : 'Goes. Click to keep it');
  for (let k = 0; k < words.length; k++) {
    const f = finds.find(c => inside(c)?.[0] === k);
    if (fixing?.[0] === k) { out.push(<Fix key={`fix${k}`} text={words.slice(k, fixing[1] + 1).reduce((s, w, n) => s + (n ? gap(k + n - 1) : '') + w.text, '')} />); k = fixing[1]; }
    else if (f) { const z = inside(f)![1], list: ReactNode[] = []; for (let n = k; n <= z; n++) list.push(word(n), n < z ? gap(n) : ''); out.push(<span key={f.key} role="button" tabIndex={0} className="find" data-find={f.key} aria-pressed={!f.stays} title={title(f)}>{list}</span>); k = z; }
    else out.push(word(k));
    for (const c of finds) if (!c.words && c.after - from === k) out.push(' ', <button key={c.key} type="button" className="find rest" data-find={c.key} aria-pressed={!c.stays} title={title(c)} aria-label={`Pause, ${(c.to - c.from).toFixed(1)} seconds too long`}>{(c.to - c.from).toFixed(1)} s</button>);
    out.push(gap(k));
  }
  return <div data-from={from}><button type="button" className="when" title="Go there" tabIndex={-1} onClick={() => script.go(from)}>{timecode(Math.round(words[0].start * fps), fps).slice(0, 5)}</button><p dir="auto" onKeyDown={ev => { const f = (ev.target as Element).closest<HTMLElement>('span[data-find]'); if (f && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); ev.stopPropagation(); script.flip(f.dataset.find!); } }}>{out}</p></div>;
}, alike);

/** Writes over words. Enter keeps it, Escape does not, Tab goes on to the next word. */
function Fix({ text }: { text: string }) {
  const ref = useRef<HTMLInputElement>(null), done = useRef(false), home = () => document.querySelector<HTMLElement>('.words')?.focus({ preventScroll: true });
  useEffect(() => { ref.current!.focus({ preventScroll: true }); ref.current!.select(); }, []);
  const end = (keep: boolean) => { if (done.current) return; done.current = true; if (keep) script.write(ref.current!.value); else { script.fixing = null; ed.emit(); } };
  return <input ref={ref} type="text" className="fix" aria-label="Correct the words" defaultValue={text} size={Math.max(3, text.length)} onBlur={() => end(true)} onPointerDown={ev => ev.stopPropagation()} onDoubleClick={ev => ev.stopPropagation()} onKeyDown={ev => {
    ev.stopPropagation(); if (ev.nativeEvent.isComposing) return; if (ev.key === 'Enter') { end(true); home(); } else if (ev.key === 'Escape') { end(false); home(); } else if (ev.key === 'Tab') { ev.preventDefault(); const at = script.fixing![0]; end(true); home(); const next = ev.shiftKey ? at - 1 : (script.runs[0]?.[1] ?? at - 1) + 1; if (next >= 0 && next < script.words.length) { script.to(next); script.fix(); } }
  }} />;
}
