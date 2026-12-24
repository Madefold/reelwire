import { useEffect, useRef, useState } from 'react';
import type { Finding } from '../../core/review.ts';
import { pickFiles } from '../actions.ts';
import { Section } from '../adjust.tsx';
import { clock, ed, useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { Length } from './Length.tsx';
import { jump, mend, things, useReview } from './look.ts';

/** What is easily missed before a video is shared, and a way to make it shorter. */
export function Review() {
  const e = useEd(), { list, busy } = useReview(), can = list.filter(f => f.fix), rows = useRef<HTMLUListElement>(null), pressed = useRef(false);
  const fix = (some: Finding[]) => { pressed.current = true; if (some.length === 1) jump(some[0].at[0].frame); mend(some.map(f => f.kind), some.length === 1 ? some[0].fix!.label : `Fix ${some.length} things`); };
  // The button is gone once its row is. People who use the keyboard go on with the next one.
  useEffect(() => { if (!pressed.current) return; pressed.current = false; if (document.activeElement === document.body) (rows.current?.querySelector<HTMLElement>('.btn') ?? document.querySelector<HTMLElement>('.side [role=tab][aria-selected=true]'))?.focus({ preventScroll: true }); }, [list]);
  if (!e.length) return <p className="note">Shows what is easily missed in a video, such as gaps, missing files and captions that go by too fast.</p>;
  return <>
    <Section title={list.length ? things(list.length) : undefined} extra={can.length > 1 && <button type="button" className="link" onClick={() => fix(can)}>Fix all</button>}>
      {list.length ? <ul className="finds" ref={rows}>{list.map(f => <li key={f.kind}>
        <p>{f.text}</p>
        {f.fix ? <button type="button" className="btn small" title={f.fix.label} aria-label={`Fix: ${f.fix.label}`} onClick={() => fix([f])}>Fix</button> : f.kind === 'lost' && <button type="button" className="btn small" title="Choose the file again" onClick={() => void pickFiles({ place: false })}>Find</button>}
        <Places f={f} />
      </li>)}</ul> : <p className="fine">{busy ? 'Checking' : <><Icon name="check" />Nothing to fix</>}</p>}
      <p className="sr" role="status">{busy ? '' : list.length ? things(list.length) : 'Nothing to fix'}</p>
    </Section>
    <Length key={e.project.id} />
  </>;
}

const FEW = 6;
/** The moments a finding is about. Pressing one goes there. */
function Places({ f }: { f: Finding }) {
  const { fps } = useEd().project, [all, showAll] = useState(false), some = all ? f.at : f.at.slice(0, FEW), rest = f.at.length - some.length;
  return <div className="places">{some.map((a, i) => { const t = clock(Math.floor(a.frame / fps)); return <button type="button" key={i} aria-label={`Go to ${t}`} onClick={() => { jump(a.frame); if (a.clip) ed.select([a.clip]); }}>{t}</button>; })}{rest > 0 && <button type="button" aria-label={`Show ${rest} more`} onClick={() => showAll(true)}>+{rest}</button>}</div>;
}
