/** v1.36 — the chrome shared by the two tabs of the motion panel (Simulation and Timeline, see
 *  MotionTabs): where it is docked, how it is dragged and resized, the move grip, and the dock menu
 *  with the close button. Both tabs build on this, so switching tabs can never lose a control the
 *  other tab has (before, the Simulation tab had no close button and its empty state no dock menu). */
import { useEditor } from '../state/store';
import { t } from '../i18n';
import { Icon } from './Icon';
import { useFloatDrag } from './useFloatDrag';
import { DockMenu, PANEL_DOCKS } from './DockMenu';
import { useWide } from './sim/useWide';

export type MotionTab = 'sim' | 'timeline';
type Dock = 'bottom' | 'top' | 'left' | 'right';

/** One dock, one float position and one width for both tabs. `minWidth` is per tab: the timeline
 *  needs a little more room than the simulation strip. */
export function useMotionPanel(minWidth: { bottom: number; side: number }) {
  const wide = useWide();
  const dock = useEditor((s) => s.settings.simDock ?? 'bottom') as Dock;
  const side = dock === 'left' || dock === 'right';
  const drag = useFloatDrag(side ? 'simPanel.side' : 'simPanel', wide, { minWidth: side ? minWidth.side : minWidth.bottom, movable: dock === 'bottom' });
  const setDock = (d: Dock) => useEditor.getState().setSettings({ simDock: d });
  return { wide, dock, side, drag, setDock };
}

type Panel = ReturnType<typeof useMotionPanel>;
const NOUN: Record<MotionTab, { left: string; right: string; move: string; moveTip: string; close: string }> = {
  sim: { left: 'Resize the simulation panel from its left edge', right: 'Resize the simulation panel from its right edge',
    move: 'Move the simulation panel', moveTip: 'Drag to move the panel · arrow keys move it · double-click or Home puts it back', close: 'Close simulation' },
  timeline: { left: 'Resize the timeline from its left edge', right: 'Resize the timeline from its right edge',
    move: 'Move the timeline', moveTip: 'Drag to move the timeline · arrow keys move it · double-click or Home puts it back', close: 'Close timeline' },
};

/** The width handles on the panel's free edges (desktop only). */
export function MotionEdges({ panel, tab }: { panel: Panel; tab: MotionTab }) {
  const { wide, dock, drag } = panel;
  if (!wide) return null;
  const tip = t('Drag to change the width · ← → · double-click: default width');
  return <>
    {dock !== 'left' && <button type="button" className="float-edge l" {...drag.edge('left')} aria-label={t(NOUN[tab].left)} title={tip} />}
    {dock !== 'right' && <button type="button" className="float-edge r" {...drag.edge('right')} aria-label={t(NOUN[tab].right)} title={tip} />}
  </>;
}

/** The move handle, only where the panel can move (docked at the bottom, desktop). */
export function MotionGrip({ panel, tab }: { panel: Panel; tab: MotionTab }) {
  const { wide, dock, drag } = panel;
  if (!wide || dock !== 'bottom') return null;
  return <button type="button" className="ib sim-grip" {...drag.handle} title={t(NOUN[tab].moveTip)} aria-label={t(NOUN[tab].move)}><Icon name="grip" size={16} /></button>;
}

/** The dock menu and the × that closes the open tab. The classes let a tab place them its own way
 *  (the timeline pins them to its top-right corner; the simulation keeps them in its header row). */
export function MotionPanelActions({ panel, tab, dockClass = '', closeClass = '' }: { panel: Panel; tab: MotionTab; dockClass?: string; closeClass?: string }) {
  const close = () => useEditor.getState().set(tab === 'sim' ? { simOpen: false } : { timelineOpen: false });
  return <>
    {panel.wide && <DockMenu className={dockClass} value={panel.dock} choices={PANEL_DOCKS()} onChange={panel.setDock} label={t('Dock the panel')} />}
    <button type="button" className={'ib motion-close ' + closeClass} aria-label={t(NOUN[tab].close)} title={t(NOUN[tab].close)} onClick={close}><Icon name="close" size={15} /></button>
  </>;
}
