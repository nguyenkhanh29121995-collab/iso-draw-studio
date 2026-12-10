/** While a flow's route is being drawn on the canvas (v1.31): a bar over the canvas that says what
 *  to do, how far the route has got, and how to finish. Enter keeps the route, Backspace takes off
 *  the last connector, Escape leaves without changing anything. Delete and Backspace never reach
 *  the canvas meanwhile — the route is the selection, and they would delete its connectors. */
import { useEffect } from 'react';
import { resolveRoute, routeEdgesOf } from '../../core/simPackets';
import { t } from '../../i18n';
import { cancelRoute, finishRoute, undoRoutePick, useRouteDraft } from '../../state/sim';
import { currentPage, useEditor } from '../../state/store';
import { useEscapeLayer } from '../escape';
import { Icon } from '../Icon';

const editable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));

export function SimRouteHint() {
  const draft = useRouteDraft((s) => s.draft);
  const page = useEditor(currentPage);
  useEscapeLayer(!!draft, cancelRoute, 30);
  useEffect(() => {
    if (!draft) return;
    const onKey = (e: KeyboardEvent) => {
      if (editable(e.target) || e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); finishRoute(); }
      else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); e.stopImmediatePropagation(); undoRoutePick(); }
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [!!draft]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!draft) return null;
  const r = draft.route.length ? resolveRoute(draft.route, routeEdgesOf(page.edges)) : undefined;
  const names = r?.nodes.map((id) => page.nodes.find((n) => n.id === id)?.text.title || t('Unnamed'));
  return <div className="sim-route-hint" role="status" aria-live="polite">
    <Icon name="connector" size={15} />
    <span className="sim-route-hint-t">
      <span>{draft.route.length ? <><b>{t('Route: {n} connector(s)', { n: draft.route.length })}</b>{names && <> · {names.join(' → ')}</>}</>
        : <b>{t('Click the connectors on the canvas, in order.')}</b>}</span>
      <span className="muted small">{t('Enter keeps it · Backspace takes off the last · Esc cancels')}</span>
    </span>
    <button type="button" className="btn xs" disabled={!draft.route.length} onClick={undoRoutePick}>{t('Undo last')}</button>
    <button type="button" className="btn xs" onClick={cancelRoute}>{t('Cancel')}</button>
    <button type="button" className="btn xs primary" disabled={!draft.route.length} onClick={finishRoute}><Icon name="check" size={12} /> {t('Done')}</button>
  </div>;
}
