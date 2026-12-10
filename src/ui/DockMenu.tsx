/** v1.34 — dock layout: a small menu on a panel's header that says where the panel sits. */
import { useRef, useState } from 'react';
import { t } from '../i18n';
import { Icon } from './Icon';
import { PopMenu } from './PopMenu';
import { useEditor } from '../state/store';

export interface DockChoice<T extends string> { value: T; label: string }

export function DockMenu<T extends string>({ value, choices, onChange, label, className = '' }: { value: T; choices: DockChoice<T>[]; onChange: (v: T) => void; label: string; className?: string }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <button ref={btn} type="button" className={'ib dock-btn ' + className} aria-haspopup="menu" aria-expanded={open} title={label} aria-label={label}
      onClick={() => setOpen(!open)}><Icon name="layout" size={16} /></button>
    {open && btn.current && <PopMenu anchor={btn.current} label={label} onClose={() => setOpen(false)}
      items={[{ header: t('Dock') }, ...choices.map((c) => ({ label: c.label, checked: c.value === value, radio: true, run: () => onChange(c.value) }))]} />}
  </>;
}

/** The four places the simulation panel and the timeline can sit. */
export const PANEL_DOCKS = () => [
  { value: 'bottom' as const, label: t('Bottom (movable)') },
  { value: 'top' as const, label: t('Top') },
  { value: 'left' as const, label: t('Left') },
  { value: 'right' as const, label: t('Right') },
];

/** The side panels' dock menu (desktop): put this panel on the left or the right; the other one
 *  takes the opposite side. */
export function SideDock({ panel }: { panel: 'left' | 'right' }) {
  const swapped = useEditor((s) => s.settings.panelSides === 'swapped');
  const at: 'left' | 'right' = (panel === 'left') !== swapped ? 'left' : 'right';
  return <DockMenu className="side-dock" value={at} label={t(panel === 'left' ? 'Dock the shapes panel' : 'Dock the format panel')}
    choices={[{ value: 'left', label: t('Left') }, { value: 'right', label: t('Right') }]}
    onChange={(to) => { const want = (panel === 'left') !== (to === 'left'); useEditor.getState().setSettings({ panelSides: want ? 'swapped' : 'default' }); }} />;
}
