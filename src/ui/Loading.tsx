/** v1.34 — one loading look for every list and screen that waits on the server: a small spinner in the
 *  app's accent with its words, and, where rows are coming, a few grey placeholder rows the size of
 *  the real ones (so the layout does not jump when they arrive). */
import { t } from '../i18n';

export function Spinner({ size = 16 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />;
}

export function Loading({ label, rows = 0, inline = false, className = '' }: { label?: string; rows?: number; inline?: boolean; className?: string }) {
  return <div className={'loading' + (inline ? ' inline' : '') + (className ? ' ' + className : '')} role="status" aria-live="polite">
    <span className="loading-h"><Spinner /> <span>{label ?? t('Loading…')}</span></span>
    {rows > 0 && <div className="skel-rows" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skel-row"><span className="skel" style={{ width: 38 + ((i * 23) % 40) + '%' }} /><span className="skel short" /></div>)}
    </div>}
  </div>;
}
