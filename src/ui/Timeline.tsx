import { useServerConfig } from '../state/config';
import { t } from '../i18n';
import { lazy, Suspense, useEffect } from 'react';
import { isPageFullyLocked } from '../core/layerLock';
import { currentPage, useEditor } from '../state/store';

/** v1.23: the editor is a separate download, fetched the first time someone opens the timeline */
const TimelineEditor = lazy(() => import('./TimelineEditor').then((m) => ({ default: m.TimelineEditor })));

export function Timeline() {
  const feat = useServerConfig((s) => s.features);
  const page = useEditor(currentPage);
  const present = useEditor((s) => s.present);
  const readOnly = useEditor((s) => s.readOnly);
  const open = useEditor((s) => s.timelineOpen);
  const set = useEditor((s) => s.set);
  const dock = useEditor((s) => s.settings.simDock ?? 'bottom');
  const spec = page.timeline;
  // fetched when the browser is idle, so opening the timeline stays instant
  useEffect(() => {
    if (!feat.timeline) return;
    const go = () => { void import('./TimelineEditor').catch(() => undefined); };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) { const id = w.requestIdleCallback(go, { timeout: 8000 }); return () => w.cancelIdleCallback?.(id); }
    const id = setTimeout(go, 3000); return () => clearTimeout(id);
  }, [feat.timeline]);
  if (present && !spec?.tracks.some((track) => track.keys.length)) return null;
  // v1.28 (C6): Timeline, Tour and "+ Stop" no longer float over every canvas — they are in
  // Present ▾ and ⋯ → Present. While presenting, a page with keyframes keeps its Timeline button.
  if (!present && !(open && feat.timeline)) return null;
  return <div className={`timeline ${present ? 'timeline-present' : 'dock-' + dock}`}>
    {present && feat.timeline && <button type="button" className="btn" aria-expanded={open} onClick={() => set({ timelineOpen: !open })}>{t('Timeline')}</button>}
    {open && feat.timeline && <Suspense fallback={null}><TimelineEditor key={`${page.id}:${present}`} spec={spec} editable={!present && !readOnly && !isPageFullyLocked(page)} /></Suspense>}
  </div>;
}

