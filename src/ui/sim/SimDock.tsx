/** Mounts the simulation panel under the canvas, and loads it the first time it is opened. */
import { lazy, Suspense, useEffect, useRef } from 'react';
import { useServerConfig } from '../../state/config';
import { simStop } from '../../state/sim';
import '../MotionTabs'; // one tab open at a time (registers the rule early)
import { useEditor } from '../../state/store';

const SimPanel = lazy(() => import('./SimPanel').then((m) => ({ default: m.SimPanel })));

export function SimDock() {
  const open = useEditor((s) => s.simOpen);
  const present = useEditor((s) => s.present);
  const recording = useEditor((s) => !!s.sim.recording);
  const feat = useServerConfig((s) => s.features);
  const dock = useEditor((s) => s.settings.simDock ?? 'bottom');
  const shown = open && !present && !recording && feat.simulation;
  const dockEl = useRef<HTMLDivElement>(null);
  // v1.31: the dock's real height (the form folds away while a preview runs), so the legend and the
  // guide card sit right above the panel instead of above its largest possible size
  useEffect(() => {
    const el = dockEl.current, stage = el?.closest<HTMLElement>('.stage');
    if (!el || !stage || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => stage.style.setProperty('--sim-dock-h', `${Math.round(el.getBoundingClientRect().height)}px`));
    ro.observe(el);
    return () => { ro.disconnect(); stage.style.removeProperty('--sim-dock-h'); };
  }, [shown, dock]);
  // v1.34: switched off by an administrator while it ran — stop it (a running clock would keep drawing)
  useEffect(() => { if (feat.simulation === false && useEditor.getState().sim.on) simStop(); }, [feat.simulation]);
  if (!shown) return null;
  return <div className={'sim-dock dock-' + dock} ref={dockEl}><Suspense fallback={null}><SimPanel /></Suspense></div>;
}
