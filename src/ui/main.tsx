import { createRoot } from 'react-dom/client';
import { agent } from './agent/link.ts';
import { App } from './App.tsx';
import { deviceSave, ed } from './editor.ts';
import { FONT_FILES } from './fonts.ts';
import { Guard, Unsupported, missingParts } from './Guard.tsx';
import { recorder } from './record/recorder.ts';
import * as offline from './shell/offline.ts';
import './style.css';
import './small.css';

for (const f of FONT_FILES) { const face = new FontFace(f.family, `url(${f.url})`, { weight: f.weight, style: f.style, unicodeRange: f.range, display: 'swap' }); document.fonts.add(face); if (f.family === 'Instrument Sans' && f.part === 'latin') void face.load(); }
const root = createRoot(document.getElementById('root')!), parts = await missingParts();
const open = () => { root.render(<Guard><App /></Guard>); void offline.start(); void ed.start().then(() => { offline.opened(); return recorder.rescue(); }); if (!deviceSave()) agent.start(); };
if (parts.length) root.render(<Unsupported parts={parts} onTry={open} />); else open();
