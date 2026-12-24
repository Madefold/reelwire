import { useSyncExternalStore } from 'react';

const phone = matchMedia('(max-width: 600px)');
/** True on a screen as narrow as a phone. Everything else about small screens is in small.css. */
export const usePhone = () => useSyncExternalStore(f => { phone.addEventListener('change', f); return () => phone.removeEventListener('change', f); }, () => phone.matches);
