import { createRoot } from 'react-dom/client';
import { HOSTED, agent } from './agent/link.ts';
import { App } from './App.tsx';
import { ed } from './editor.ts';
import { FONT_FILES } from './fonts.ts';
import { Guard, Unsupported, missingParts } from './Guard.tsx';
import { recorder } from './record/recorder.ts';
import './style.css';
import './small.css';

for (const f of FONT_FILES) { const face = new FontFace(f.family, `url(${f.url})`, { weight: f.weight, style: f.style, unicodeRange: f.range, display: 'swap' }); document.fonts.add(face); if (f.family === 'Instrument Sans' && f.part === 'latin') void face.load(); }
const root = createRoot(document.getElementById('root')!), parts = missingParts();
const open = () => { root.render(<Guard><App /></Guard>); void isolate(); void ed.start().then(() => recorder.rescue()); agent.start(); };
// See public/isolate.js. The new headers apply from the next load, so reload once, before anything has been done here.
async function isolate() {
  if (!HOSTED || crossOriginIsolated || !('serviceWorker' in navigator) || sessionStorage.getItem('reelwire.isolated')) return false;
  try {
    const ready = new Promise<boolean>(ok => { navigator.serviceWorker.addEventListener('controllerchange', () => ok(true), { once: true }); setTimeout(() => ok(!!navigator.serviceWorker.controller), 3000); });
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}isolate.js`); const ok = await ready; sessionStorage.setItem('reelwire.isolated', '1');
    if (ok && !ed.length && !ed.importing && !ed.dialog) { location.reload(); return true; }
  } catch { /* captions still work, with one thread */ }
  return false;
}
if (parts.length) root.render(<Unsupported parts={parts} onTry={open} />); else open();
