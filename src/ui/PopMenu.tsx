/** v1.28: a small menu anchored to a button (status-bar view options, inspector tab overflow,
 *  Present ▾, admin row actions …). Portal on <body>, keyboard navigable, closes on Escape,
 *  on a click outside and when the window is resized. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { useEscapeLayer } from './escape';
import { Icon } from './Icon';

export interface PopItem {
  label?: string; icon?: string; kbd?: string; run?: () => void;
  /** a check mark (menuitemcheckbox) or a radio choice (menuitemradio) */
  checked?: boolean; radio?: boolean;
  sep?: boolean; header?: string; disabled?: boolean; danger?: boolean; hint?: string;
}

export function PopMenu({ anchor, items, onClose, placement = 'below', align = 'end', label, className }: {
  anchor: HTMLElement; items: PopItem[]; onClose: () => void; placement?: 'below' | 'above'; align?: 'start' | 'end'; label?: string; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const place = () => {
    const el = box.current; if (!el) return;
    const r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    let left = align === 'end' ? r.right - w : r.left;
    let top = placement === 'below' ? r.bottom + 4 : r.top - h - 4;
    // flip when there is no room on the preferred side
    if (placement === 'below' && top + h > innerHeight - 6 && r.top - h - 4 > 6) top = r.top - h - 4;
    if (placement === 'above' && top < 6 && r.bottom + 4 + h < innerHeight - 6) top = r.bottom + 4;
    left = Math.max(6, Math.min(innerWidth - w - 6, left)); top = Math.max(6, Math.min(innerHeight - h - 6, top));
    setPos({ left: Math.round(left), top: Math.round(top) });
  };
  useLayoutEffect(place, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const away = (e: PointerEvent) => { const el = e.target as Node; if (!box.current?.contains(el) && !anchor.contains(el)) onClose(); };
    document.addEventListener('pointerdown', away, true); window.addEventListener('resize', onClose);
    box.current?.querySelector<HTMLElement>('.mi:not(:disabled)')?.focus({ preventScroll: true });
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('resize', onClose); };
  }, [anchor, onClose]);
  useEscapeLayer(true, () => { onClose(); anchor.focus(); }, 40);
  const move = (e: React.KeyboardEvent) => {
    const list = [...(box.current?.querySelectorAll<HTMLElement>('.mi:not(:disabled)') ?? [])]; if (!list.length) return;
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list[(at + (e.key === 'ArrowDown' ? 1 : list.length - 1) + (at < 0 && e.key === 'ArrowUp' ? 1 : 0)) % list.length].focus(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); (e.key === 'Home' ? list[0] : list[list.length - 1]).focus(); }
    else if (e.key === 'Tab') onClose();
  };
  return createPortal(<div ref={box} className={'ctx menu pop-menu' + (className ? ' ' + className : '')} role="menu" aria-label={label} onKeyDown={move}
    style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? 'visible' : 'hidden' }}>
    {items.map((it, i) => it.sep ? <hr key={i} />
      : it.header ? <div key={i} className="mh">{it.header}</div>
      : <button key={i} type="button" className={'mi' + (it.danger ? ' danger' : '')} disabled={it.disabled} title={it.hint}
        role={it.checked === undefined ? 'menuitem' : it.radio ? 'menuitemradio' : 'menuitemcheckbox'} aria-checked={it.checked}
        aria-keyshortcuts={it.kbd ? ariaKeys(it.kbd) : undefined}
        onClick={() => { onClose(); it.run?.(); }}>
        {it.icon ? <Icon name={it.icon} size={15} /> : <span className="ic-sp" />}
        <span className="lb">{it.label}</span>
        {/* shown, and announced as the item's shortcut rather than as part of its name (v1.32.1) */}
        {it.kbd && <kbd aria-hidden="true">{it.kbd}</kbd>}
        {it.checked !== undefined && <span className="mi-check" aria-hidden="true">{it.checked ? <Icon name="check" size={14} /> : null}</span>}
      </button>)}
    {!items.length && <div className="mh">{t('Nothing here')}</div>}
  </div>, document.body);
}

/** "Ctrl+Shift+S" → "Control+Shift+S", the form aria-keyshortcuts expects. */
export const ariaKeys = (k: string) => k.replace(/\bCtrl\b/g, 'Control').replace(/⌘/g, 'Meta').replace(/←/g, 'ArrowLeft').replace(/→/g, 'ArrowRight');
