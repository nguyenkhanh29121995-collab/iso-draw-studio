/** Serial polling: refresh on return to the visible tab, avoid overlapping requests,
 * and ignore responses after the consumer has been disposed. */
export function startAdminPolling<T>(load: () => Promise<T>, onData: (value: T) => void, onError: (error: unknown) => void, interval: number | null = 15000) {
  let active = true, pending = false;
  const refresh = async () => {
    if (!active || pending || document.visibilityState === 'hidden') return;
    pending = true;
    try { const value = await load(); if (active) onData(value); }
    catch (error) { if (active) onError(error); }
    finally { pending = false; }
  };
  const visible = () => { if (document.visibilityState !== 'hidden') void refresh(); };
  document.addEventListener('visibilitychange', visible);
  const timer = interval === null ? undefined : setInterval(() => void refresh(), interval);
  void refresh();
  return () => { active = false; if (timer !== undefined) clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
}
