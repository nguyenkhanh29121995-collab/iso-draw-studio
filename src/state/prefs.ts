/** Per-account workspace preferences, stored in the server database.
 *
 *  The app keeps its UI state in a handful of localStorage keys (open tabs and
 *  panels, collapsed sections, panel widths, timeline size, personal settings).
 *  This module mirrors exactly those keys to /api/me/prefs so the same
 *  workspace comes back on any browser the user signs in from:
 *
 *  - on sign-in / boot: the server copy wins; if it differs from this browser,
 *    it is written to localStorage and the page reloads once (the stores read
 *    those keys at start-up).
 *  - while working: a write to one of those keys schedules one upload ~1.5 s
 *    later (debounced, so dragging a panel sends a single request), with a
 *    retry if the network is down; nothing runs while the user is idle. */
import { api, BASE, useCloud } from './cloud';

export const PREF_KEYS = [
  'isodraw.ui', 'isodraw.sections', 'isodraw.panels', 'isodraw.timeline.layout',
  'isodraw.settings', 'isodraw.admin.collapsed', 'isodraw.layers.height',
] as const;

type Prefs = Partial<Record<(typeof PREF_KEYS)[number], unknown>> & { __at?: number };

/** When this browser last changed one of the synced keys. The newer side wins on start-up, so a
 *  change made just before F5 (not uploaded yet) is not overwritten by the older server copy. */
const AT = 'isodraw.prefs.at';
const localAt = () => { try { return Number(localStorage.getItem(AT)) || 0; } catch { return 0; } };

const read = (): Prefs => {
  const out: Prefs = {};
  for (const k of PREF_KEYS) {
    try { const raw = localStorage.getItem(k); if (raw != null) out[k] = JSON.parse(raw); } catch { /* skip unreadable */ }
  }
  return out;
};
/** Canonical JSON (keys sorted at every level). PostgreSQL's jsonb hands objects back with its own
 *  key order, so a plain JSON.stringify comparison saw "different" prefs on every start-up and
 *  reloaded the page once after each F5 — the flash on refresh. */
const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v;
const stable = (v: unknown) => JSON.stringify(canon(v ?? null));
const differsFrom = (server: Prefs, local: Prefs) => PREF_KEYS.some((k) => k in server && stable(server[k]) !== stable(local[k]));

let timer: ReturnType<typeof setTimeout> | undefined;
let applying = false;
let schedule: (delay?: number) => void = () => undefined;
const isPref = (key: string | null) => !!key && (PREF_KEYS as readonly string[]).includes(key);
// While a restore is pending the page is about to reload: ignore writes to the synced keys.
// Otherwise a write to a synced key is what triggers the (debounced) upload.
// (no Storage: a test environment already torn down when a lazy import finishes — nothing to watch)
const origSetItem = typeof Storage === 'undefined' ? (() => undefined) as Storage['setItem'] : Storage.prototype.setItem;
if (typeof Storage !== 'undefined') Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
  if (this === localStorage && isPref(key)) {
    if (applying) return;
    const before = localStorage.getItem(key);
    const r = origSetItem.call(this, key, value);
    if (before !== value) { try { origSetItem.call(localStorage, AT, String(Date.now())); } catch { /* full */ } }
    schedule();
    return r;
  }
  return origSetItem.call(this, key, value);
};
let lastSent = '';
let started = false;
let listening = false;

/** @param freshSignIn true right after the user signed in on this page. */
export async function startPrefsSync(freshSignIn: boolean, resume = false) {
  if (resume && listening) { schedule(); return; }
  if (started && !freshSignIn && !resume) return;
  started = true;
  let server: Prefs | null = null;
  if (!resume) { try { server = (await api<{ prefs: Prefs | null }>('GET', '/api/me/prefs')).prefs; } catch { return; /* offline / old server */ } }

  if (useCloud.getState().blocked) return;
  const local = read();
  const serverAt = Number(server?.__at) || 0, mine = localAt();
  if (server && Object.keys(server).length && differsFrom(server, local) && mine > serverAt && serverAt > 0) {
    // this browser changed something after the server copy was written (e.g. F5 right after
    // collapsing a section): keep it and upload it, instead of restoring the older copy
    server = null;
  }
  if (server && Object.keys(server).length) {
    const differs = differsFrom(server, local);
    const write = () => {
      for (const k of PREF_KEYS) if (k in server!) { try { origSetItem.call(localStorage, k, JSON.stringify(server![k])); } catch { /* full */ } }
      try { origSetItem.call(localStorage, AT, String(serverAt)); } catch { /* full */ }
    };
    if (differs && !sessionStorage.getItem('isodraw.prefs.applied')) {
      write();
      // Freeze these keys until the reload: pending UI-state writers must not
      // overwrite what we just restored.
      applying = true;
      sessionStorage.setItem('isodraw.prefs.applied', '1');
      sessionStorage.setItem('isodraw.prefs.override', '1');
      location.reload();
      return;
    }
    if (differs) write(); // reload already happened once in this tab: keep the server copy, never upload stale local state over it
    sessionStorage.removeItem('isodraw.prefs.applied');
    lastSent = stable(read());
  } else {
    // first time on the server: upload what this browser has
    lastSent = resume ? stable(read()) : '';
  }

  clearTimeout(timer);
  const push = async () => {
    if (useCloud.getState().status !== 'signedIn' || useCloud.getState().blocked) return;
    const snap = read();
    const text = stable(snap);
    if (text === lastSent) return;
    try { await api('PUT', '/api/me/prefs', { prefs: { ...snap, __at: localAt() || Date.now() } }); lastSent = text; } catch { schedule(10000); /* offline: try again later */ }
  };
  schedule = (delay = 1500) => { clearTimeout(timer); timer = setTimeout(() => { void push(); }, delay); };
  if (listening) { void push(); return; }
  listening = true;
  // another tab of this browser changed a synced key
  window.addEventListener('storage', (e: StorageEvent) => { if (isPref(e.key)) schedule(); });
  addEventListener('pagehide', () => {
    if (useCloud.getState().status !== 'signedIn' || useCloud.getState().blocked) return;
    const text = stable(read());
    if (text === lastSent) return;
    // best effort on close: keepalive survives page unload
    void fetch(BASE + '/api/me/prefs', { method: 'PUT', keepalive: true, credentials: BASE ? 'include' : 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw' }, body: JSON.stringify({ prefs: { ...read(), __at: localAt() || Date.now() } }) }).catch(() => undefined);
  });
  void push();
}
