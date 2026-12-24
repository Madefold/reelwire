import { Component, type ReactNode } from 'react';

/** What the editor needs that this browser does not have, in plain words. */
export async function missingParts(): Promise<string[]> {
  const g = globalThis as Record<string, unknown>, out: string[] = [];
  if (!isSecureContext) out.push('a secure address: open it over https or on localhost');
  if (!g.VideoDecoder || !g.VideoEncoder || !g.AudioDecoder) out.push('reading and writing video (WebCodecs)');
  if (typeof navigator.storage?.getDirectory !== 'function') out.push('a place to keep your files');
  else if (!(await navigator.storage.getDirectory().then(() => true, () => false))) out.push('a place to keep your files. Private windows do not have one, so open Reelwire in a normal window');
  if (!g.OffscreenCanvas) out.push('drawing in the background');
  else if (!document.createElement('canvas').getContext('webgl2')) out.push('graphics acceleration: it is switched off in the browser settings, or the graphics card is not supported');
  return out;
}

export function Unsupported({ parts, onTry }: { parts: string[]; onTry: () => void }) {
  return (
    <main className="plain-page">
      <h1>Reelwire cannot run here</h1>
      <p>It is missing:</p><ul>{parts.map(p => <li key={p}>{p}</li>)}</ul>
      <p>The newest Chrome, Edge or Firefox on a computer has everything it needs.</p>
      <button type="button" className="btn" onClick={onTry}>Try anyway</button>
    </main>
  );
}

/** One broken panel must not leave an empty page. The project is saved after every change, so a reload brings it back. */
export class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  override render() {
    const { error } = this.state; if (!error) return this.props.children;
    return (
      <main className="plain-page" role="alert">
        <h1>Something went wrong</h1>
        <p>Your project is saved. Reload the page to go on where you were.</p>
        <button type="button" className="btn primary" onClick={() => location.reload()}>Reload</button>
        <details><summary>What happened</summary><pre>{error.stack ?? error.message}</pre></details>
      </main>
    );
  }
}
