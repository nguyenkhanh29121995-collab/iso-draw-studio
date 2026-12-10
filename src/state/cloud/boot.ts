/** Cloud sync: start-up (initCloud), the live event stream, activity pings and server defaults. */
import { EMBED } from '../embed';
import { getLang, t } from '../../i18n';
import type { CloudUser, OAuthProvider, Status } from './types';
import { applyRoomLock, cs, ed, isSuspended, previousAccount, readBlock, useCloud, vars } from './core';
import { ApiError, BASE, api } from './http';
import { finishBlockedSignIn, resumeSuspendedSession, revalidateSession, signedOutByServer, verifyEmail } from './auth';
import { recheckAccess } from './access';
import { syncNow } from './sync';
import { pendingShareToken } from './shareLinks';

/* ------------------------------------------------------------------ session */

/** Called on boot: is there a server, and are we signed in? */
export async function initCloud() {
  try {
    const h = await fetch(BASE + '/api/health', { credentials: BASE ? 'include' : 'same-origin' });
    if (!h.ok || !(h.headers.get('content-type') ?? '').includes('json')) throw new Error('no api');
    const health = await h.json() as { ok?: boolean; db?: boolean };
    if (!health.ok || !health.db) throw new Error('database unavailable');
  } catch {
    const { useServerConfig } = await import('../config');
    const blocked = readBlock();
    if (blocked || useServerConfig.getState().session.accessMode !== 'public') signedOutByServer(blocked ?? 'policy');
    else useCloud.setState({ status: 'offline', sync: 'local' });
    // A tab opened while suspended and offline has not installed its SSE listener yet.
    // Retry bootstrap only in this recovery case, not for ordinary connected clients.
    if (isSuspended()) setTimeout(() => { if (isSuspended()) void initCloud(); }, 15_000);
    return;
  }
  const config = await import('../config');
  await config.loadServerConfig();
  const enforcePolicy = () => {
    const mode = config.useServerConfig.getState().session.accessMode;
    const state = cs();
    if (!state.blocked && mode === 'account' && (state.user?.guest || (!state.user && state.status !== 'checking'))) signedOutByServer('policy');
  };
  config.useServerConfig.subscribe(enforcePolicy);
  void import('../config').then(({ loadServerConfig }) => {
    void loadServerConfig().then((c) => { if (c && !cs().blocked) applyServerDefaults(c); });
    // Tabs that stay open pick up admin changes (announcement banner, feature switches) without
    // a reload: re-read the public config every minute while visible, and when the tab comes back.
    // Live: the server pushes a "config" event the moment an admin changes settings (announcement
    // banner, feature switches, overrides) and every open tab re-reads its config — no F5 needed.
    let last = Date.now(), lastHeartbeat = 0;
    if (typeof EventSource !== 'undefined') {
      // the stream knows who is signed in when it opens (personal "notify" events), so it is
      // re-opened after signing in or out — and first opened only once start-up knows the session,
      // so it is not opened anonymously and then cancelled a moment later
      let events: EventSource | null = null;
      const open = () => {
        try {
          events?.close();
          lastHeartbeat = 0;
          events = new EventSource(BASE + '/api/events', BASE ? { withCredentials: true } : undefined);
          let connected = false;
          events.addEventListener('heartbeat', () => {
            const reconnect = !connected || !lastHeartbeat || Date.now() - lastHeartbeat > 45000;
            lastHeartbeat = Date.now();
            if (reconnect) { last = Date.now(); void loadServerConfig(); void revalidateSession(); void recheckAccess(ed().doc.id); dispatchEvent(new Event('isodraw:notify')); }
            connected = true;
          });
          events.onerror = () => { lastHeartbeat = 0; };
          events.addEventListener('config', (ev) => {
            try {
              const d = JSON.parse((ev as MessageEvent<string>).data) as { kind?: string; ids?: string[] };
              const me = cs().user?.id;
              if (d.kind === 'users' && Array.isArray(d.ids) && (!me || !d.ids.includes(me))) return; // someone else's overrides
              // my own account changed (name, e-mail, admin role, groups): re-read who I am too
              if (d.kind === 'users') void revalidateSession();
              // my groups may have changed: team projects and group shares come and go with them
              if (d.kind === 'users' && cs().remote[ed().doc.id]) void recheckAccess(ed().doc.id);
            } catch { /* refresh anyway */ }
            last = Date.now(); void loadServerConfig();
          });
          // an admin signed this account (or this device) out, locked it, or it sat idle too long:
          // leave now instead of failing on the next save
          events.addEventListener('session', (ev) => {
            let data: { kind?: string; why?: string } = {};
            try { data = JSON.parse((ev as MessageEvent<string>).data); } catch { return; }
            if (data.kind === 'enabled') { if (isSuspended()) void resumeSuspendedSession(); return; }
            const why = data.why ?? 'admin';
            // A second lock can arrive during a pending enable; invalidate that attempt.
            if (why === 'suspended' && isSuspended() && vars.resumePending) vars.authEpoch++;
            if (why !== 'suspended') { events?.close(); events = null; }
            signedOutByServer(why);
          });
          // an admin moved, trashed or deleted projects, or revoked share links: check the open one
          events.addEventListener('projects', (ev) => {
            try {
              const d = JSON.parse((ev as MessageEvent<string>).data) as { ids?: string[]; shares?: boolean; roomLocked?: boolean };
              const id = ed().doc.id;
              if (Array.isArray(d.ids) && d.ids.includes(id) && typeof d.roomLocked === 'boolean') {
                if (d.roomLocked) applyRoomLock(id, true);
                // Signed-out public link viewers can never gain edit rights from this event.
                if (!d.roomLocked && !cs().remote[id] && cs().status === 'signedOut') applyRoomLock(id, false, 'view');
              }
              if ((Array.isArray(d.ids) && d.ids.includes(id)) || (d.shares && cs().remote[id]?.role !== 'owner')) void recheckAccess(id);
              dispatchEvent(new Event('isodraw:projects-changed'));
            } catch { /* ignore */ }
          });
          events.addEventListener('notify', () => dispatchEvent(new Event('isodraw:notify')));
        } catch { /* old browser / blocked: the fallback below still refreshes */ }
      };
      const settled = (st: Status) => st === 'signedIn' || st === 'signedOut';
      if (settled(cs().status) && (!cs().blocked || isSuspended())) open();
      useCloud.subscribe((s, prev) => {
        if (s.blocked && s.blocked !== 'suspended') { events?.close(); events = null; return; }
        if (!settled(s.status)) return;
        if (!events || (!s.blocked && (s.user?.id !== prev.user?.id || prev.blocked))) { open(); last = Date.now(); void loadServerConfig(); }
      });
    }
    // Fallback for proxies that buffer event streams: re-read every minute while visible, and when
    // the tab comes back to the front.
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      const healthy = Date.now() - lastHeartbeat < 45000;
      if (isSuspended() && !healthy) void resumeSuspendedSession();
      if (Date.now() - last < (healthy ? 300_000 : 60_000)) return;
      last = Date.now(); void loadServerConfig(); if (!healthy) { void revalidateSession(); void recheckAccess(ed().doc.id); }
    };
    setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    addEventListener('focus', () => { refresh(); if (Date.now() - lastHeartbeat >= 45000) { void revalidateSession(); void recheckAccess(ed().doc.id); } });
  }).catch(() => undefined);
  void api<{ providers: OAuthProvider[] }>('GET', '/api/auth/providers').then((r) => useCloud.setState({ providers: r.providers })).catch(() => undefined);
  void api<{ enabled: boolean }>('GET', '/api/ai/status').then((r) => useCloud.setState({ ai: r.enabled })).catch(() => undefined);
  const q = new URLSearchParams(location.search);
  if (q.has('verify')) {
    const token = q.get('verify') ?? '';
    void verifyEmail(token).catch((e: Error) => ed().notify(e.message));
    q.delete('verify'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q.toString() : '') + location.hash);
  }
  // /?signin opens the sign-in dialog — also while maintenance has locked every button (admins)
  if (q.has('signin')) {
    ed().set({ dialog: 'account' });
    q.delete('signin'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q.toString() : '') + location.hash);
  }
  if (q.has('reset')) {
    useCloud.setState({ resetToken: q.get('reset') ?? undefined });
    ed().set({ dialog: 'account' });
    q.delete('reset'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q.toString() : '') + location.hash);
  }
  if (q.has('oauth')) {
    if (q.get('oauth') === 'failed') ed().notify(t('Sign-in was cancelled or failed — try again'));
    else if (q.get('oauth') === 'signup-disabled') ed().notify(t('New accounts are turned off on this server — ask an administrator to invite you'));
    else if (q.get('oauth') === 'domain') ed().notify(t('Sign-ups are limited to approved email domains on this server'));
    else if (q.get('oauth') === 'disabled') ed().notify(t('Sign-in with Google/GitHub/Microsoft is disabled by the administrator'));
    else if (q.get('oauth') === 'sso-failed') ed().notify(t('Company sign-in failed — try again, or ask an administrator to check the SSO settings'));
    else if (q.get('oauth') === 'sso-unreachable') ed().notify(t('The company sign-in server cannot be reached right now — try again in a moment'));
    else if (q.get('oauth') === 'sso-noemail') ed().notify(t('Your company account has no email address — ask the directory administrator to add one'));
    else if (q.get('oauth') === 'sso-disabled') ed().notify(t('Company sign-in is turned off on this server'));
    q.delete('oauth'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q.toString() : '') + location.hash);
  }
  if (q.has('twofa')) {
    useCloud.setState({ twoFactorTicket: q.get('twofa') ?? undefined });
    ed().set({ dialog: 'account' });
    q.delete('twofa'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q.toString() : '') + location.hash);
  }
  signedOutNote();
  try {
    if (sessionStorage.getItem('isodraw.signedInNote') === 'claimed') setTimeout(() => ed().notify(t('Signed in — your guest projects are now in your account')), 700);
    sessionStorage.removeItem('isodraw.signedInNote');
  } catch { /* ignore */ }
  startActivityPings();
  try {
    const { user } = await api<{ user: CloudUser }>('GET', '/api/auth/me');
    if (readBlock() === 'suspended' && previousAccount() === user.id) {
      if (!isSuspended()) signedOutByServer('suspended');
      await resumeSuspendedSession(); return;
    }
    if (await finishBlockedSignIn(user)) return;
    useCloud.setState({ status: 'signedIn', user });
    const restored = cs().remote[ed().doc.id];
    if (restored?.roomLocked) applyRoomLock(ed().doc.id, true);
    if (restored) await recheckAccess(ed().doc.id);
    void import('../prefs').then((m) => m.startPrefsSync(false));
    return;
  }
  catch (e) {
    if (cs().blocked || readBlock()) { signedOutByServer(cs().blocked ?? readBlock() ?? 'revoked'); return; }
    if (!(e instanceof ApiError) || e.status !== 401) { signedOutByServer('unavailable'); return; }
  }
  if (config.useServerConfig.getState().session.accessMode === 'account') { signedOutByServer('policy'); return; }
  // the embedded viewer only reads a view link: it never creates an account
  if (EMBED) { useCloud.setState({ status: 'signedOut', user: undefined, sync: 'local' }); return; }
  // No account? Start a guest session automatically so every edit still lands in the
  // server database (survives docker restarts and browser-cache clears on this device).
  try {
    const { user } = await api<{ user: CloudUser }>('POST', '/api/auth/guest');
    useCloud.setState({ status: 'signedIn', user, lastError: undefined });
    // a visitor who came for a shared link gets that project; do not upload the sample diagrams first
    if (!pendingShareToken()) void syncNow();
    void import('../prefs').then((m) => m.startPrefsSync(false));
  } catch {
    if (config.useServerConfig.getState().session.accessMode !== 'public' || cs().blocked) signedOutByServer(cs().blocked ?? 'policy');
    else useCloud.setState({ status: 'signedOut', user: undefined, sync: 'local' });
  }
}


const SIGNED_OUT_NOTE = 'isodraw.signedOutWhy';

/** After the reload: say why the person is signed out. */
function signedOutNote() {
  let why: string | null = null;
  try { why = sessionStorage.getItem(SIGNED_OUT_NOTE); sessionStorage.removeItem(SIGNED_OUT_NOTE); } catch { /* ignore */ }
  if (!why) return;
  const text = why === 'locked' ? t('Your account was locked by an administrator')
    : why === 'idle' ? t('You were signed out after a period of inactivity')
      : t('An administrator signed you out');
  setTimeout(() => ed().notify(text), 600);
}

/** Idle sign-out is on: tell the server about real use (mouse, keys, touch) at most once a minute,
 *  so reading a long diagram without saving does not end the session. */
let activityStarted = false;
function startActivityPings() {
  if (activityStarted || typeof window === 'undefined') return;
  activityStarted = true;
  let lastSent = 0;
  let idle = () => 0;
  void import('../config').then((m) => { idle = () => m.useServerConfig.getState().session.idleMinutes; });
  const ping = () => {
    if (cs().status !== 'signedIn' || idle() <= 0) return;
    if (Date.now() - lastSent < 60_000) return;
    lastSent = Date.now();
    void api('POST', '/api/auth/activity', {}).catch(() => undefined);
  };
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(type, ping, { passive: true, capture: true });
}


/** Apply the admin-chosen default language/theme for users who never picked one.
 *  Nothing is persisted into the user's own settings, so a later personal choice
 *  always wins over the server default. */
function applyServerDefaults(c: import('../config').ServerConfig) {
  try {
    const raw = localStorage.getItem('isodraw.settings');
    const chosen = raw ? JSON.parse(raw) as Record<string, unknown> & { language?: string; theme?: 'paper' | 'dark' | 'contrast' } : {};
    const soft: Partial<import('../store').Settings> = {};
    if (!chosen.theme && c.defaults.theme !== 'auto') soft.theme = c.defaults.theme;
    if (!('artStyle' in chosen) && c.defaults.artStyle !== 'auto') soft.artStyle = c.defaults.artStyle;
    if (!('grid' in chosen) && c.defaults.grid !== 'auto') soft.grid = c.defaults.grid === 'on';
    if (!('snap' in chosen) && c.defaults.snap !== 'auto') soft.snap = c.defaults.snap === 'on';
    if (Object.keys(soft).length) ed().set({ settings: { ...ed().settings, ...soft } });
    // The language is read at startup (switching re-renders via reload), so the
    // server default is remembered under its own key and applied on the next boot.
    if (c.defaults.language !== 'auto') localStorage.setItem('isodraw.lang.server', c.defaults.language);
    else localStorage.removeItem('isodraw.lang.server');
    if (!cs().blocked && !chosen.language && c.defaults.language !== 'auto' && getLang() !== c.defaults.language
        && !sessionStorage.getItem('isodraw.langDefaulted')) {
      sessionStorage.setItem('isodraw.langDefaulted', '1');
      location.reload();
    }
  } catch { /* defaults are best-effort */ }
}
