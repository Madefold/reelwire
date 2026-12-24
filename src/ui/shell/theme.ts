import { ed } from '../editor.ts';

const KEY = 'reelwire.theme', device = matchMedia('(prefers-color-scheme: dark)'), BARS = { light: '#f8f8f6', dark: '#222223' };
type Theme = keyof typeof BARS;

/** What the person chose here. Nothing, as long as Reelwire looks the way the device does. */
const chosen = (): Theme | null => { const t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : null; };
const own = (): Theme => (device.matches ? 'dark' : 'light');
export const theme = (): Theme => chosen() ?? own();
/** index.html does the first half of this before anything is drawn. */
function paint() { document.documentElement.dataset.theme = chosen() ?? ''; for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')) m.content = BARS[theme()]; ed.emit(); }
/** Light becomes dark and the other way round. Whoever goes back to what the device uses follows the device again. */
export function flip() { const to = theme() === 'dark' ? 'light' : 'dark'; if (to === own()) localStorage.removeItem(KEY); else localStorage.setItem(KEY, to); paint(); }
device.addEventListener('change', paint); window.addEventListener('storage', e => { if (e.key === KEY) paint(); }); if (chosen()) paint();
