export const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
/** Shortcuts are written as on Windows and Linux, and shown the way the computer's own menus write them. */
export const nice = (keys: string) => (MAC ? keys.replace(/Ctrl ?\+ ?/g, '⌘').replace(/Shift ?\+ ?/g, '⇧').replace(/Alt ?\+ ?/g, '⌥').replace(/\bAlt\b/g, '⌥').replace(/\bDel(ete)?\b/g, '⌫') : keys);

/** True while someone moves around with Tab and the arrow keys instead of a mouse. */
export let byKeyboard = false;
window.addEventListener('keydown', e => { if (e.key === 'Tab') byKeyboard = true; }, true);
window.addEventListener('pointerdown', () => { byKeyboard = false; }, true);
