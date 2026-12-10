/** The dialog frame and its close action, shared by every dialog. Kept apart from Dialogs.tsx
 *  (v1.33) so the dialogs themselves can be loaded the first time one opens. */
import { useEffect, useRef, type ReactNode } from 'react';
import { t } from '../i18n';
import { useEditor } from '../state/store';
import { Icon } from './Icon';

const st = () => useEditor.getState();
export const close = () => st().set({ dialog: null });

/** `fixed`: the dialog keeps one height while its content grows or shrinks (lists that gain rows),
 *  so it does not jump up the screen; the body scrolls instead. */
export function Modal({ title, children, wide, foot, fixed }: { title: string; children: ReactNode; wide?: boolean; foot?: ReactNode; fixed?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = ref.current; el?.querySelector<HTMLElement>('input,textarea,button:not(.x)')?.focus(); }, []);
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={ref} className={'dlg' + (wide ? ' wide' : '') + (fixed ? ' dlg-fixed' : '')} role="dialog" aria-modal="true" aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) { const target = e.target as HTMLElement; if (target.matches('input, textarea, select, [role=combobox]') || target.isContentEditable) { e.preventDefault(); e.stopPropagation(); target.blur(); } else { e.preventDefault(); e.stopPropagation(); close(); } } }}>
        <header><b>{title}</b><button type="button" className="ib x" aria-label={t('Close')} onClick={close}><Icon name="close" size={18} /></button></header>
        <div className="dlg-b">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </div>
  );
}

