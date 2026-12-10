import { useEscapeLayer } from './escape';
/** Database pages: the "pick an auto-arrange algorithm" popover (keys 1–4), opened from the DBML
 *  panel's Auto-arrange button and from the small bar at the bottom of the canvas. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { currentPage, useEditor } from '../state/store';
import type { ArrangeKind } from '../core/dbml/arrange';
import { Icon } from './Icon';

const glyph = (body: ReactNode) => <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>;
const sq = (x: number, y: number, s = 4) => <rect x={x} y={y} width={s} height={s} rx={1} />;
export const ARRANGE_INFO: { kind: ArrangeKind; name: string; desc: string; icon: ReactNode }[] = [
  { kind: 'lr', name: 'Left to right', desc: 'Tables flow left to right along their foreign keys: a referenced table comes before the tables that point at it. Good for long chains of relationships.',
    icon: glyph(<>{sq(2, 8)}{sq(14, 3)}{sq(14, 13)}<path d="M6 10h4m0 0V5h4m-4 5v5h4" /></>) },
  { kind: 'pipeline', name: 'Pipeline', desc: 'Tables flow left to right along their data lineage. Each table group becomes a stage: one column, its tables stacked.',
    icon: glyph(<>{sq(2, 3)}{sq(2, 13)}{sq(8, 8)}{sq(14, 3)}{sq(14, 13)}<path d="M6 5l2 4M6 15l2-4M12 10l2-4M12 10l2 4" /></>) },
  { kind: 'snowflake', name: 'Snowflake', desc: 'The most connected tables sit in the middle, the tables around them in rings. Good for dense schemas such as data warehouses.',
    icon: glyph(<>{sq(8, 8)}{sq(8, 1, 3)}{sq(8, 16, 3)}{sq(1, 8, 3)}{sq(16, 8, 3)}{sq(2, 2, 3)}{sq(15, 15, 3)}<path d="M10 4v4M10 12v4M4 10h4M12 10h4M5 5l3 3M12 12l3 3" /></>) },
  { kind: 'compact', name: 'Compact', desc: 'Tables packed into a tight rectangle, related ones kept close. Good for small schemas with few relationships.',
    icon: glyph(<>{sq(2, 2, 4)}{sq(8, 2, 4)}{sq(14, 2, 4)}{sq(2, 8, 4)}{sq(8, 8, 4)}{sq(14, 8, 4)}{sq(2, 14, 4)}{sq(8, 14, 4)}{sq(14, 14, 4)}</>) },
];
const kindOfPage = (v: unknown): ArrangeKind => (ARRANGE_INFO.some((a) => a.kind === v) ? (v as ArrangeKind) : 'lr');
export const useArrangeKind = () => useEditor((s) => kindOfPage(currentPage(s).dbArrange));

/** Run the arrangement on the current page (the DBML panel first saves what is being typed). */
export function runArrange(kind: ArrangeKind) {
  const pageId = useEditor.getState().pageId;
  dispatchEvent(new Event('isodraw:dbml-flush'));
  void import('../state/dbml').then((D) => D.arrangeDbPage(pageId, kind));
}

export function ArrangeMenu({ anchor, place, onClose, onPick }: { anchor: DOMRect; place: 'up' | 'down'; onClose(): void; onPick?(kind: ArrangeKind): void }) {
  const current = useArrangeKind();
  const ref = useRef<HTMLDivElement>(null);
  const [xy, setXy] = useState<{ left: number; top: number } | null>(null);
  const pick = (k: ArrangeKind) => { onClose(); (onPick ?? runArrange)(k); };
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    const left = Math.max(8, Math.min(innerWidth - w - 8, place === 'up' ? anchor.left + anchor.width / 2 - w / 2 : anchor.left));
    const top = place === 'up' ? Math.max(8, anchor.top - h - 8) : Math.min(innerHeight - h - 8, anchor.bottom + 6);
    setXy({ left, top });
    el.querySelector<HTMLButtonElement>(`[data-kind="${current}"]`)?.focus({ preventScroll: true });
  }, [anchor, place]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= ARRANGE_INFO.length) { e.preventDefault(); e.stopPropagation(); pick(ARRANGE_INFO[n - 1].kind); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('.arr-item') ?? [])];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      }
    };
    // a click on the button that opened it is that button's toggle, not an outside click
    const onDown = (e: PointerEvent) => { const el = e.target as Element; if (!ref.current?.contains(el) && !el.closest?.('[data-arr-trigger]')) onClose(); };
    addEventListener('keydown', onKey, true);
    const tm = setTimeout(() => addEventListener('pointerdown', onDown, true), 0);
    return () => { removeEventListener('keydown', onKey, true); clearTimeout(tm); removeEventListener('pointerdown', onDown, true); };
  }); // eslint-disable-line react-hooks/exhaustive-deps
  useEscapeLayer(true, () => { onClose(); (document.activeElement as HTMLElement | null)?.blur(); }, 40);
  return createPortal(
    <div ref={ref} className="arr-pop" role="menu" aria-label={t('Choose an auto-arrange algorithm')} style={xy ? { left: xy.left, top: xy.top } : { visibility: 'hidden', left: 0, top: 0 }}>
      <div className="arr-title">{t('Choose an auto-arrange algorithm')}</div>
      {ARRANGE_INFO.map((a, i) => (
        <button key={a.kind} type="button" role="menuitemradio" aria-checked={current === a.kind} data-kind={a.kind} className={'arr-item' + (current === a.kind ? ' on' : '')} onClick={() => pick(a.kind)}>
          <span className="arr-ic">{a.icon}</span>
          <span className="arr-main"><b>{t(a.name)}{current === a.kind && <Icon name="check" size={13} />}</b><small>{t(a.desc)}</small></span>
          <kbd>{i + 1}</kbd>
        </button>
      ))}
    </div>,
    document.body,
  );
}

/** Bottom of the canvas on a database page: the arrange button (current algorithm) and fit. */
export function DbStageBar() {
  const kind = useArrangeKind();
  const readOnly = useEditor((s) => s.readOnly);
  const [open, setOpen] = useState<DOMRect | null>(null);
  const info = ARRANGE_INFO.find((a) => a.kind === kind)!;
  if (readOnly) return null;
  return (
    <div className="db-stage-bar" role="toolbar" aria-label={t('Database tools')}>
      <button type="button" data-arr-trigger="" className={'btn sm arr-open' + (open ? ' open' : '')} aria-haspopup="menu" aria-expanded={!!open} title={t('Auto-arrange') + ' — ' + t('pick an algorithm (1–4)')}
        onClick={(e) => setOpen(open ? null : e.currentTarget.getBoundingClientRect())}>
        <span className="arr-ic sm">{info.icon}</span> {t('Arrange')}: <b>{t(info.name)}</b> <Icon name="chevronUp" size={13} />
      </button>
      <button type="button" className="ib" title={t('Arrange again with {name}', { name: t(info.name) })} aria-label={t('Arrange again')} onClick={() => runArrange(kind)}><Icon name="replay" size={15} /></button>
      {open && <ArrangeMenu anchor={open} place="up" onClose={() => setOpen(null)} />}
    </div>
  );
}
