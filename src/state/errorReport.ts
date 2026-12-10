/** Send uncaught browser errors to the server (Admin → Audit log → "Browser errors"), so admins learn
 *  what breaks for people without asking for screenshots. Best effort and quiet: at most 10 reports
 *  per page load, the same error once, nothing when there is no server. */
import { BASE } from './cloud';

declare const __APP_VERSION__: string | undefined;
const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';

let sent = 0;
const seen = new Set<string>();
/** errors caused by the browser or extensions, not by the app: not worth an admin's time */
const NOISE = /ResizeObserver loop|Script error\.?$|extension:\/\/|Non-Error promise rejection captured|AbortError|The user aborted a request|Load failed|Failed to fetch|NetworkError/i;

export function reportError(kind: 'error' | 'rejection' | 'react', err: unknown, extra: { source?: string; line?: number; col?: number } = {}) {
  try {
    const e = err instanceof Error ? err : null;
    const message = (e ? `${e.name}: ${e.message}` : typeof err === 'string' ? err : JSON.stringify(err) ?? String(err)).slice(0, 500);
    if (!message || NOISE.test(message) || NOISE.test(extra.source ?? '')) return;
    const key = message + '|' + (extra.source ?? '') + '|' + (extra.line ?? '');
    if (seen.has(key) || sent >= 10) return;
    seen.add(key); sent++;
    void fetch(BASE + '/api/client-errors', {
      method: 'POST', keepalive: true, credentials: BASE ? 'include' : 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw' },
      body: JSON.stringify({ kind, message, stack: e?.stack?.slice(0, 3000), ...extra, url: location.pathname + location.search, version, ua: navigator.userAgent.slice(0, 200) }),
    }).catch(() => undefined);
  } catch { /* reporting must never throw */ }
}

export function installErrorReporting() {
  addEventListener('error', (ev) => {
    // resource load errors (img/script) bubble here without an Error object: skip them
    if (!(ev instanceof ErrorEvent)) return;
    reportError('error', ev.error ?? ev.message, { source: ev.filename, line: ev.lineno, col: ev.colno });
  });
  addEventListener('unhandledrejection', (ev) => reportError('rejection', ev.reason));
}
