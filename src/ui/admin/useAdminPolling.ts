import { useEffect, useState } from 'react';
import { startAdminPolling } from './polling';

/** Keep the last good sample on a temporary network error. The loader must have a stable identity. */
export function useAdminPolling<T>(load: () => Promise<T>, enabled = true, interval: number | null = 15000) {
  const [data, setData] = useState<T | null>(null);
  const [at, setAt] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    return startAdminPolling(load, (value) => { setData(value); setAt(Date.now()); setError(''); }, (e) => setError(e instanceof Error ? e.message : String(e)), interval);
  }, [load, enabled, interval]);
  return { data, at, error };
}
