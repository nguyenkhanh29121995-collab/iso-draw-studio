import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../../i18n';

/** Defer expensive children (and their data effects) until the user approaches the card.
 * Once mounted, preserve their state while scrolling or editing. */
export function DeferredPanel({ children, label }: { children: ReactNode; label: string }) {
  const [ready, setReady] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ready) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setReady(true); return; }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setReady(true); io.disconnect(); }
    }, { rootMargin: '180px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ready]);
  return <div ref={ref} className="admin-deferred" data-admin-key={label}>{ready ? children : <div className="admin-lazy-placeholder"><b>{label}</b><button type="button" className="btn sm" onClick={() => setReady(true)}>{t('Load more')}</button></div>}</div>;
}

/** Incremental rendering for local catalogs, independent of the permission selection state. */
export function ProgressiveItems<T>({ items, render, batch = 30 }: { items: readonly T[]; render: (item: T) => ReactNode; batch?: number }) {
  const [limit, setLimit] = useState(batch);
  return <>{items.slice(0, limit).map(render)}{limit < items.length && <div className="admin-load-more"><span className="muted small">{Math.min(limit, items.length)} / {items.length}</span><button type="button" className="btn sm" onClick={() => setLimit(n => n + batch)}>{t('Load more')}</button></div>}</>;
}

/** A search changes only the local viewport, never the Admin page scroll position. */
export function useSearchResults(query: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (ref.current) ref.current.scrollTop = 0; }, [query]);
  return ref;
}
