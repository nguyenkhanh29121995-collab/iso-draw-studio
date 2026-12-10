import { useEffect, useState } from 'react';

/** Wider than a phone: cards over the canvas float (and can be moved); on phones they are sheets. */
export function useWide() {
  const q = '(min-width: 761px)';
  const [wide, setWide] = useState(() => typeof matchMedia === 'undefined' || matchMedia(q).matches);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const m = matchMedia(q), on = () => setWide(m.matches);
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return wide;
}
