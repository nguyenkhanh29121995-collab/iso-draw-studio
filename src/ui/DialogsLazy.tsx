/** v1.33 — the dialogs (export, templates, shortcuts, settings, find, palette, tour…) are their own
 *  download: fetched the first time one opens, or earlier when the browser is idle. */
import { lazy, Suspense, useEffect } from 'react';
import { useEditor } from '../state/store';
import { Loading } from './Loading';

const load = () => import('./Dialogs');
const Inner = lazy(() => load().then((m) => ({ default: m.Dialogs })));

export function Dialogs() {
  const open = useEditor((s) => !!s.dialog);
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const go = () => { void load().catch(() => undefined); };
    if (w.requestIdleCallback) { const id = w.requestIdleCallback(go, { timeout: 6000 }); return () => w.cancelIdleCallback?.(id); }
    const id = setTimeout(go, 2500); return () => clearTimeout(id);
  }, []);
  if (!open) return null;
  // v1.34: the first open waits for the download — show it is coming instead of nothing
  return <Suspense fallback={<div className="dlg-wait" role="status"><Loading /></div>}><Inner /></Suspense>;
}
