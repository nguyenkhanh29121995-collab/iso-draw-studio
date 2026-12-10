/** v1.35 — the simulation and the timeline are one panel under the canvas with two tabs. They share
 *  one place, one width and one dock (`settings.simDock`, the float position "simPanel"), so switching
 *  tabs never moves the panel, and only one of them is open at a time — the old "both open, the
 *  timeline stacked above the simulation" layout is gone. */
import { useServerConfig } from '../state/config';
import { useEditor } from '../state/store';
import { t } from '../i18n';
import { Icon } from './Icon';
import { DockMenu, PANEL_DOCKS } from './DockMenu';
import { useWide } from './sim/useWide';

/** Opening one tab closes the other — however it was opened (menu, shortcut, a script). */
useEditor.subscribe((s, prev) => {
  if (s.simOpen && s.timelineOpen) {
    if (!prev.simOpen) s.set({ timelineOpen: false });
    else s.set({ simOpen: false });
  }
});

export function MotionTabs() {
  const feat = useServerConfig((s) => s.features);
  const sim = useEditor((s) => s.simOpen);
  const tl = useEditor((s) => s.timelineOpen);
  // with only one of the two features allowed, there is nothing to switch to
  if (feat.simulation === false || feat.timeline === false) return null;
  const go = (which: 'sim' | 'timeline') => useEditor.getState().set(which === 'sim' ? { simOpen: true, timelineOpen: false } : { timelineOpen: true, simOpen: false });
  return <div className="motion-tabs" role="tablist" aria-label={t('Simulation and timeline')}>
    <button type="button" role="tab" aria-selected={sim} className={sim ? 'on' : ''} onClick={() => go('sim')}><Icon name="pulse" size={13} /> {t('Simulation')}</button>
    <button type="button" role="tab" aria-selected={tl} className={tl ? 'on' : ''} onClick={() => go('timeline')}><Icon name="film" size={13} /> {t('Timeline')}</button>
  </div>;
}

/** v1.36.1 — the panel's top-right corner, the same in both tabs and when the page has no simulation
 *  yet: where it is docked, and close. (The simulation tab used to have no close button, and the dock
 *  button only once a simulation existed, so they came and went when switching tabs.) */
export function MotionCorner({ which }: { which: 'sim' | 'timeline' }) {
  const wide = useWide();
  const dock = useEditor((s) => s.settings.simDock ?? 'bottom');
  const close = which === 'sim' ? t('Close the simulation') : t('Close timeline');
  return <div className="motion-corner">
    {wide && <DockMenu value={dock} choices={PANEL_DOCKS()} onChange={(d) => useEditor.getState().setSettings({ simDock: d })} label={t('Dock the panel')} />}
    <button type="button" className="ib" aria-label={close} title={close}
      onClick={() => useEditor.getState().set(which === 'sim' ? { simOpen: false } : { timelineOpen: false })}><Icon name="close" size={15} /></button>
  </div>;
}
