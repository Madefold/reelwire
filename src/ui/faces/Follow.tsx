import { Progress } from '../controls.tsx';
import { ed, useEd } from '../editor.ts';
import { Icon } from '../icons.tsx';
import { followFaces } from './faces.ts';

const running = () => [...ed.jobs.values()].find(j => j.kind === 'faces' && j.state === 'running');
/** Keeps whoever talks in view. `quiet` says nothing when there is nobody. */
export function follow(ids: string[], quiet = false) { if (!running()) followFaces(ids).promise.then(r => ed.toast(`${r}.`), (e: Error) => { if (!quiet && e.message !== 'Cancelled') ed.toast(`${e.message}.`, e.message !== 'No face was found'); }); }

export function Follow({ ids }: { ids: string[] }) {
  useEd(); const job = running(); if (job) return <Progress job={job} doing="Looking for faces" />;
  return <button type="button" className="btn wide" title="Fills the frame and moves the picture so that whoever talks stays in it" onClick={() => follow(ids)}><Icon name="face" />Follow the face</button>;
}
