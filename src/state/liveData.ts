import { useEffect } from 'react';
import { useEditor } from './store';

type Editor = ReturnType<typeof useEditor.getState>;

export function liveKey(docId: string, url: string) { return JSON.stringify([docId, url]); }
export function liveSnapshot(state: Editor) {
  const source = state.doc.liveSource;
  return source?.enabled && state.liveData?.key === liveKey(state.doc.id, source.url) ? state.liveData?.snapshot : undefined;
}

export function validLiveUrl(value: string) {
  try {
    const url = new URL(value);
    return !url.username && !url.password && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)));
  } catch { return false; }
}

export function useLiveData() {
  const source = useEditor((s) => s.doc.liveSource);
  const id = useEditor((s) => s.doc.id);
  useEffect(() => {
    if (!source?.enabled || !validLiveUrl(source.url)) return;
    const key = liveKey(id, source.url);
    let disposed = false;
    let next: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    const prior = useEditor.getState().liveData;
    useEditor.setState({ liveData: prior?.key === key ? { ...prior, state: 'loading' } : { key, state: 'loading' } });
    const refresh = async () => {
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(source.url, { credentials: 'omit', cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const snapshot: unknown = await response.json();
        if (!snapshot || typeof snapshot !== 'object') throw new Error('Expected a JSON object or array');
        if (!disposed) useEditor.setState({ liveData: { key, snapshot, state: 'ready', updatedAt: Date.now() } });
      } catch (error) {
        if (!disposed) useEditor.setState((state) => ({
          liveData: { ...state.liveData, key, state: 'error', error: error instanceof Error ? error.message : 'Fetch failed' }
        }));
      } finally {
        clearTimeout(timeout);
        if (!disposed) next = setTimeout(refresh, Math.max(5, Number(source.seconds) || 15) * 1000);
      }
    };
    void refresh();
    return () => { disposed = true; clearTimeout(next); controller?.abort(); };
  }, [id, source]);
}
