/** Cloud sync: sign-in / sign-up / password / 2FA, server sign-outs and resuming a suspended session. */
import { EMBED } from '../embed';
import { t } from '../../i18n';
import { setCurrentSession } from '../../collab/registry';
import { clearLocalData } from '../persistence';
import { history as commands, useEditor } from '../store';
import type { AccessView, CloudUser, OAuthProvider } from './types';
import { BLOCK_KEY, LAST_ACCOUNT_KEY, REMOTE_KEY, applyRoomLock, clearBlock, cs, ed, isSuspended, previousAccount, readBlock, setRemote, useCloud, vars } from './core';
import { ApiError, BASE, adminCache, api } from './http';
import { applyLockedPages } from './access';
import { scheduleSync, syncNow } from './sync';
import { rejoinPendingShare } from './shareLinks';

let suspendedAccount: string | undefined;
let beforeSuspensionReadOnly = false;

export async function signIn(email: string, password: string): Promise<'ok' | 'need-2fa'> {
  const r = await api<{ user?: CloudUser; twoFactor?: boolean; ticket?: string }>('POST', '/api/auth/login', { email, password });
  if (r.twoFactor && r.ticket) { useCloud.setState({ twoFactorTicket: r.ticket }); return 'need-2fa'; }
  await afterSignIn(r.user!);
  return 'ok';
}
/** Sign in with the company directory (LDAP / Active Directory): its user name and password. */
export async function signInLdap(username: string, password: string): Promise<'ok' | 'need-2fa'> {
  const r = await api<{ user?: CloudUser; twoFactor?: boolean; ticket?: string }>('POST', '/api/auth/ldap', { username, password });
  if (r.twoFactor && r.ticket) { useCloud.setState({ twoFactorTicket: r.ticket }); return 'need-2fa'; }
  await afterSignIn(r.user!);
  return 'ok';
}
/** Second sign-in step: the 6-digit code from the authenticator app. */
export async function signIn2fa(code: string) {
  const ticket = cs().twoFactorTicket;
  if (!ticket) throw new Error(t('This sign-in step expired — enter your password again'));
  const { user } = await api<{ user: CloudUser }>('POST', '/api/auth/login/2fa', { ticket, code });
  useCloud.setState({ twoFactorTicket: undefined });
  await afterSignIn(user);
}
async function afterSignIn(user: CloudUser) {
  if (await finishBlockedSignIn(user)) return;
  const previous = cs().user;
  if (previous && previous.id !== user.id) {
    // From a guest session the server has just moved the guest's projects to this account: send
    // what is not saved yet (now as the account), then start from the database.
    if (previous.guest) {
      useCloud.setState({ user, status: 'signedIn' });
      await syncNow().catch(() => undefined);
      if (cs().sync === 'error' || cs().sync === 'conflict') {
        // keep the browser copy rather than lose unsaved work; sync retries later
        ed().notify(t('Signed in — your guest projects are now in your account'));
        return;
      }
    }
    // switching accounts: clear this browser's cached projects and start from the database
    try { sessionStorage.setItem('isodraw.signedInNote', previous.guest ? 'claimed' : 'switched'); } catch { /* ignore */ }
    await clearLocalData().catch(() => undefined);
    location.reload();
    return;
  }
  useCloud.setState({ status: 'signedIn', user, lastError: undefined });
  ed().notify(`Signed in as ${user.name}`);
  void import('../prefs').then((m) => m.startPrefsSync(true));
  void rejoinPendingShare().then(() => syncNow());
}
/** Two-factor setup from the Account dialog. */
export async function twoFactorSetup() { return await api<{ secret: string; otpauth: string }>('POST', '/api/auth/2fa/setup'); }
export async function twoFactorEnable(code: string) {
  const { user } = await api<{ user: CloudUser }>('POST', '/api/auth/2fa/enable', { code });
  useCloud.setState({ user: { ...cs().user!, ...user } });
}
export async function twoFactorDisable(code: string) {
  const { user } = await api<{ user: CloudUser }>('POST', '/api/auth/2fa/disable', { code });
  useCloud.setState({ user: { ...cs().user!, ...user } });
}
export async function register(name: string, email: string, password: string) {
  const previous = cs().user;
  const { user } = await api<{ user: CloudUser }>('POST', '/api/auth/register', { name, email, password });
  if (await finishBlockedSignIn(user)) return;
  if (previous && !previous.guest && previous.id !== user.id) { await clearLocalData().catch(() => undefined); location.reload(); return; }
  const wasGuest = previous?.guest;
  useCloud.setState({ status: 'signedIn', user, lastError: undefined });
  ed().notify(wasGuest ? `Welcome, ${user.name}! Your guest projects now belong to this account.` : `Welcome, ${user.name}! Your projects now sync to the server.`);
  void import('../prefs').then((m) => m.startPrefsSync(true));
  void rejoinPendingShare().then(() => syncNow());
}
export async function forgotPassword(email: string): Promise<'smtp' | 'console'> {
  const r = await api<{ delivery: 'smtp' | 'console' }>('POST', '/api/auth/forgot', { email });
  return r.delivery;
}
export async function resetPassword(token: string, password: string) {
  const { user } = await api<{ user: CloudUser }>('POST', '/api/auth/reset', { token, password });
  if (await finishBlockedSignIn(user)) return;
  useCloud.setState({ status: 'signedIn', user, resetToken: undefined, lastError: undefined });
  ed().notify(`Password updated — signed in as ${user.name}`);
  void rejoinPendingShare().then(() => syncNow());
}
export async function changePasswordForced(current: string, next: string) {
  const r = await api<{ ok: true; user?: CloudUser }>('POST', '/api/auth/password', { current, next });
  const u = cs().user;
  if (u) useCloud.setState({ user: { ...u, ...(r.user ?? {}), mustChangePassword: false }, sync: 'idle', lastError: undefined });
  scheduleSync(300); // what was drawn meanwhile goes up now
}
export async function changePassword(current: string, next: string) {
  await api('POST', '/api/auth/password', { current, next });
  ed().notify(t('Password changed'));
}

/** Full-page OAuth redirect; the server sends the browser back signed in. */
export function signInWith(provider: OAuthProvider) {
  location.href = (BASE || '') + '/api/auth/oauth/' + provider;
}
export async function resendVerification(): Promise<'smtp' | 'console' | 'already'> {
  const r = await api<{ already?: boolean; delivery?: 'smtp' | 'console' }>('POST', '/api/auth/verify/resend', {});
  return r.already ? 'already' : (r.delivery ?? 'smtp');
}
export async function verifyEmail(token: string) {
  const { user } = await api<{ user: CloudUser }>('POST', '/api/auth/verify', { token });
  useCloud.setState({ user, lastError: undefined });
  ed().notify(t('Email verified — sharing is unlocked'));
}

/** Stop editing in this tab synchronously. No reload, no guest fallback. */
export function signedOutByServer(why: string) {
  if (cs().blocked === why || (cs().blocked && cs().blocked !== 'suspended')) return;
  if (why === 'suspended') { suspendedAccount = cs().user?.id ?? previousAccount() ?? suspendedAccount; beforeSuspensionReadOnly = ed().readOnly && !ed().readOnlyReason; }
  if (cs().user?.id) try { sessionStorage.setItem(LAST_ACCOUNT_KEY, cs().user!.id); } catch { /* private mode */ }
  vars.authEpoch++;
  try { sessionStorage.setItem(BLOCK_KEY, why); } catch { /* storage unavailable */ }
  clearTimeout(vars.timer); vars.pending = false;
  useCloud.setState({ blocked: why, status: 'signedOut', user: undefined, access: undefined, sync: 'local', conflict: undefined, lastError: undefined });
  setCurrentSession(null);
  adminCache.clear();
  if (commands.inTransaction) ed().cancel();
  useEditor.setState({ readOnly: true, readOnlyReason: t('Access denied — sign in again'), present: false, dialog: null, editingId: undefined, commentUi: null, selection: new Set() });
}
let sessionValidation: Promise<void> | undefined;
export function revalidateSession() {
  if (isSuspended()) return resumeSuspendedSession();
  if (cs().status !== 'signedIn' || cs().blocked) return;
  if (sessionValidation) return sessionValidation;
  const epoch = vars.authEpoch;
  sessionValidation = api<{ user: CloudUser }>('GET', '/api/auth/me').then(({ user }) => {
    if (epoch === vars.authEpoch && !cs().blocked) useCloud.setState({ user });
  }).catch((e) => {
    if (epoch === vars.authEpoch && e instanceof ApiError && e.status === 401) signedOutByServer('revoked');
  }).finally(() => { sessionValidation = undefined; });
  return sessionValidation;
}
/** Re-enable only a still-valid cookie of the original account, never a revoked session. */
export function resumeSuspendedSession() {
  if (!isSuspended()) return;
  if (vars.resumePending) return vars.resumePending;
  const epoch = vars.authEpoch;
  const sameSuspension = () => epoch === vars.authEpoch && isSuspended();
  vars.resumePending = (async () => {
    try {
      const { user } = await api<{ user: CloudUser }>('GET', '/api/auth/me');
      if (!sameSuspension()) return;
      const expected = suspendedAccount ?? previousAccount();
      if (expected && expected !== user.id) { signedOutByServer('revoked'); return; }
      const config = await import('../config');
      if (!await config.loadServerConfig() || !sameSuspension()) return;
      if (user.guest && config.useServerConfig.getState().session.accessMode === 'account') { signedOutByServer('policy'); return; }
      const id = ed().doc.id, meta = cs().remote[id];
      let viewOnly = EMBED || !!ed().inspecting || beforeSuspensionReadOnly;
      if (meta && !user.mustChangePassword) {
        try {
          const a = await api<AccessView>('GET', `/api/projects/${encodeURIComponent(id)}/access`);
          if (!sameSuspension()) return;
          setRemote(id, { ...meta, role: a.role, roomLocked: a.roomLocked === true });
          applyRoomLock(id, a.roomLocked === true, a.role);
          applyLockedPages(id, a.lockedPages);
          useCloud.setState({ access: { ...a, id } });
          viewOnly = a.roomLocked === true || EMBED || !!ed().inspecting || a.role === 'view';
        } catch (e) {
          if (!sameSuspension()) return;
          if (!(e instanceof ApiError) || ![403, 404, 410].includes(e.status)) return;
          // The project may have been transferred while locked. Never resume editing it.
          setRemote(id, { ...meta, role: 'view' }); viewOnly = true;
        }
      }
      if (!sameSuspension()) return;
      if (user.mustChangePassword) viewOnly = true;
      vars.authEpoch++; clearBlock();
      useEditor.setState({ readOnly: viewOnly, readOnlyReason: undefined, dialog: null });
      useCloud.setState({ status: 'signedIn', user, blocked: undefined, sync: 'idle', lastError: undefined });
      void import('../prefs').then((m) => m.startPrefsSync(false, true));
      if (!ed().readOnly && !user.mustChangePassword) scheduleSync(500);
      ed().notify(t('Account enabled — access restored'));
    } catch { /* stay blocked until a verified session and the next event/reconnect */ }
  })().finally(() => { vars.resumePending = undefined; });
  return vars.resumePending;
}
/** A successful explicit login starts a clean workspace; never mix old account caches with a new account. */
export async function finishBlockedSignIn(user: CloudUser) {
  if (!cs().blocked && !readBlock()) return false;
  // Keep drafts only if this is the verified original account; never send them as another user.
  if (previousAccount() !== user.id) {
    await clearLocalData().catch(() => undefined);
    try { localStorage.removeItem(REMOTE_KEY); } catch { /* ignore */ }
  }
  vars.authEpoch++; clearBlock(); location.reload(); return true;
}

export async function signOut() {
  await api('POST', '/api/auth/logout').catch(() => undefined);
  // Shared-computer hygiene: drop local caches (the account's projects live on
  // the server) and reload — the next visitor starts with a fresh guest session.
  await clearLocalData().catch(() => undefined);
  try { localStorage.removeItem(REMOTE_KEY); } catch { /* ignore */ }
  location.reload();
}


/** Can the server reach this OpenID Connect provider? (reads its discovery document) */
/** Start company sign-in (OpenID Connect): the browser goes to the provider and comes back signed in. */
export function signInWithSso() { location.href = BASE + '/api/auth/oidc/start'; }
export function signInWithSaml() { location.href = BASE + '/api/auth/saml/start'; }
