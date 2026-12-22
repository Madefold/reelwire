import { createRoot } from 'react-dom/client';
import { HOSTED, agent } from './agent.ts';
import { App } from './App.tsx';
import { FONT_FILES, ed } from './editor.ts';
import './style.css';

for (const f of FONT_FILES) { const face = new FontFace(f.family, `url(${f.url})`, { weight: f.weight, style: f.style, display: 'swap' }); document.fonts.add(face); if (f.family === 'Instrument Sans') void face.load(); }
createRoot(document.getElementById('root')!).render(<App />);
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
void isolate(); void ed.start(); agent.start();
