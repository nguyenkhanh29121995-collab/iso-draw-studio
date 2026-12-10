/**
 * Cloud sync with the Iso Draw Studio server (server/): accounts, projects in PostgreSQL, version history,
 * share links. The app stays local-first: IndexedDB is always written; the server copy is synced on top
 * with optimistic concurrency (baseVersion). Without a server the app simply runs offline.
 */
import { EMBED } from './embed';
import { create } from 'zustand';
import { getLang, t } from '../i18n';
import { migrate } from '../core/schema';
import { createDocument, uid } from '../core/model';
import { mergeDocuments } from '../core/merge';
import type { DiagramDocument } from '../core/types';
import { activeSession, collabActive, connectCloud, preloadState, setCurrentSession } from '../collab/registry';
import { ensureUploaded, hydrateDoc, setBlobBackends, stripDoc } from '../collab/blobs';
import { clearLocalData, docRevision, loadProject, restoreHistory, saveProject, withPictures } from './persistence';
import { replaceDisallowed } from '../core/shapeAccess';
import { keepLockedPages } from '../core/pageAccess';
import { history as commands, useEditor } from './store';

export type StaffRole = 'admin' | 'auditor' | 'support';
export type UserRole = 'user' | StaffRole;
export interface CloudUser { id: string; email: string; name: string; guest?: boolean; verified?: boolean; admin?: boolean; manager?: boolean; twoFactor?: boolean;
  /** v1.22: admin (everything), auditor (reads the Admin panel), support (helps people) */
  staff?: StaffRole | null;
  /** an administrator set a temporary password: the person chooses their own before anything else */
  mustChangePassword?: boolean }
export type OAuthProvider = 'google' | 'facebook' | 'github';
/** v1.24: "manage" = edit + add / remove people and groups, links, page locks (not delete) */
export type Role = 'owner' | 'manage' | 'edit' | 'view';
export type Grant = 'view' | 'edit' | 'manage';
export const canManage = (role: Role | undefined) => role === 'owner' || role === 'manage';
export interface RemoteMeta { version: number; role: Role; roomLocked?: boolean; ownerId?: string; localUpdatedAt?: number; contentKey?: string }
export interface CloudProject { id: string; name: string; pages: number; version: number; updatedAt: number; ownerId: string; ownerName: string; role: Role; deletedAt: number | null;
  /** v1.24: how it reaches me — my own, a team project of one of my groups, shared with me */
  scope?: 'mine' | 'team' | 'shared'; groupId?: string | null; groupName?: string | null }
export interface VersionInfo { id: string; version: number; label: string | null; authorName: string | null; createdAt: number }
export interface ShareInfo { id: string; token: string; role: 'view' | 'edit'; expiresAt: number | null; createdAt: number; url: string }
export interface MemberInfo { userId: string; name: string; email: string; role: Grant }
/** v1.24: a page only some people may edit */
export interface PageLockInfo { pageId: string; userIds: string[]; groupIds: string[]; canEdit: boolean; editors: string[] }
/** what the Share dialog may offer this person (the server checks all of it again) */
export interface SharePolicy {
  people: boolean; groups: boolean; maxGrant: Grant; manage: boolean; links: boolean; editLinks: boolean; invites: boolean;
  pageLocks: boolean; team: boolean; scope: 'anyone' | 'groups'; teamCreators: 'members' | 'managers'; teamDefaultRole: 'view' | 'edit'; editorsAdd: boolean;
}
export interface AccessView {
  role: Role; roomLocked?: boolean; policy: SharePolicy;
  owner: { userId: string; name: string; email: string } | null;
  team: { groupId: string; name: string; role: 'view' | 'edit'; members: number; managers: string[] } | null;
  members: MemberInfo[];
  groups: { groupId: string; name: string; role: Grant; members: number }[];
  locks: PageLockInfo[]; lockedPages: string[];
}
export interface MyGroup { id: string; name: string; manager: boolean; canMakeTeam: boolean }

type Status = 'checking' | 'offline' | 'signedOut' | 'signedIn';
interface CloudState {
  status: Status;
  user?: CloudUser;
  /** A revoked session is not equivalent to an anonymous visitor. */
  blocked?: string;
  /** OAuth providers the server has credentials for */
  providers: OAuthProvider[];
  /** token from a /?reset=… link, waiting for the new password */
  resetToken?: string;
  /** first sign-in factor passed; waiting for the authenticator code */
  twoFactorTicket?: string;
  /** server has an AI key configured */
  ai?: boolean;
  sync: 'idle' | 'syncing' | 'synced' | 'error' | 'conflict' | 'local';
  lastError?: string;
  /** remote version/role per document id (persisted in localStorage) */
  remote: Record<string, RemoteMeta>;
  conflict?: { serverVersion: number };
  /** a shared edit link opened while signed out: re-opened after sign-in to join as editor */
  pendingShare?: string;
  /** v1.24: who has access to the open project, its page locks (for the tabs and the Share dialog) */
  access?: AccessView & { id: string };
  /** the page "Who can edit this page" is open for */
  lockTarget?: string;
}

const REMOTE_KEY = 'isodraw.remote';
const BLOCK_KEY = 'isodraw.sessionBlocked';
const LAST_ACCOUNT_KEY = 'isodraw.lastSessionAccount';
const previousAccount = () => { try { return sessionStorage.getItem(LAST_ACCOUNT_KEY); } catch { return null; } };
const readBlock = (): string | undefined => { try { return sessionStorage.getItem(BLOCK_KEY) || undefined; } catch { return undefined; } };
let authEpoch = 0;
let suspendedAccount: string | undefined;
let beforeSuspensionReadOnly = false;
const isSuspended = () => cs().blocked === 'suspended';
function clearBlock() { try { sessionStorage.removeItem(BLOCK_KEY); } catch { /* storage unavailable */ } }
export function accessBlocked() { return !!cs().blocked; }
const loadRemote = (): Record<string, RemoteMeta> => { try { return JSON.parse(localStorage.getItem(REMOTE_KEY) ?? '{}'); } catch { return {}; } };
export const useCloud = create<CloudState>(() => ({ status: 'checking', sync: 'idle', remote: loadRemote(), providers: [] }));
const cs = () => useCloud.getState();
useCloud.subscribe((s, p) => { if (s.status === 'signedIn' && s.user?.id && s.user.id !== p.user?.id) try { sessionStorage.setItem(LAST_ACCOUNT_KEY, s.user.id); } catch { /* private mode */ } });
const setRemote = (id: string, meta: RemoteMeta | null) => {
  const remote = { ...cs().remote }; if (meta) remote[id] = meta; else delete remote[id];
  useCloud.setState({ remote });
  try { localStorage.setItem(REMOTE_KEY, JSON.stringify(remote)); } catch { /* quota */ }
};
export const ed = () => useEditor.getState();
/** Freeze immediately; unlock only after verified role (or an anonymous viewer stays view-only). */
export function applyRoomLock(id: string, locked: boolean, verifiedRole?: Role) {
  if (ed().doc.id !== id) return;
  if (!locked && !verifiedRole) return;
  const meta = cs().remote[id];
  if (meta && (meta.roomLocked !== locked || (locked ? meta.role !== 'view' : meta.role !== verifiedRole)))
    setRemote(id, { ...meta, roomLocked: locked, role: locked ? 'view' : verifiedRole! });
  if (locked) {
    accessRevision++;
    clearTimeout(timer); pending = false;
    if (commands.inTransaction) ed().cancel();
    if (!ed().roomLocked) useEditor.setState({ roomLocked: true, readOnly: true, present: false, dialog: ed().dialog === 'admin' && (cs().user?.admin || cs().user?.staff) ? 'admin' : null, editingId: undefined, commentUi: null, selection: new Set(), tool: 'select' });
    else if (!ed().readOnly) useEditor.setState({ readOnly: true });
  } else {
    useEditor.setState({ roomLocked: false, readOnly: !!cs().blocked || !!ed().readOnlyReason || EMBED || !!ed().inspecting || verifiedRole === 'view' });
  }
}
// A document adoption, maintenance transition, or stale sync response cannot reopen a locked room.
useEditor.subscribe((s) => { if (s.roomLocked && !s.readOnly) useEditor.setState({ readOnly: true }); });

/** content identity of the STORED form (pictures by key): the server's copy and the editor's copy
 *  of the same document compare equal although only the editor has the pictures filled in */
const revision = docRevision;
/** Three-way merge on the stored forms (the server never sends picture data), pictures filled in after. */
const merge3 = (base: DiagramDocument, mine: DiagramDocument, theirs: DiagramDocument) => {
  const m = mergeDocuments(stripDoc(base), stripDoc(mine), stripDoc(theirs));
  return m ? hydrateDoc(m) : null;
};
/** What goes to the server: pictures by key once the server has them (else inline, it stores them). */
async function forServer(doc: DiagramDocument) { return (await ensureUploaded(doc)) ? stripDoc(doc) : doc; }

/* ------------------------------------------------------------------ HTTP */

export const BASE = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_URL?.replace(/\/$/, '') ?? '';
export class ApiError extends Error { constructor(readonly status: number, message: string, readonly body: Record<string, unknown> = {}) { super(message); } }

/** Admin panel reads are kept while the panel is open: collapsing a person, a group or a section and
 *  opening it again shows what was loaded instead of asking the server again. Any change made from
 *  the panel (POST / PUT / DELETE under /api/admin) drops the whole cache, so the next read is fresh;
 *  so does opening the panel. Live numbers (System status) are never cached. */
export const adminCache = new Map<string, { at: number; data: Promise<unknown> }>();
const ADMIN_TTL = 5 * 60_000;
const ADMIN_LIVE = /^\/api\/admin\/(stats|health|instances|rooms|signins|storage(?:\/summary|\/tables)?|integrations)(\?|$)/;
const isAdminLive = (path: string) => ADMIN_LIVE.test(path) || (path.startsWith('/api/admin/audit?') && new URLSearchParams(path.split('?')[1]).get('action') === 'client.');

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  if (path.startsWith('/api/admin/')) {
    if (method === 'GET' && !isAdminLive(path)) {
      const hit = adminCache.get(path);
      // every caller gets its own copy: forms edit what they were given
      if (hit && Date.now() - hit.at < ADMIN_TTL) return structuredClone(await hit.data) as T;
      const data = request<T>(method, path, body);
      adminCache.set(path, { at: Date.now(), data });
      data.catch(() => { if (adminCache.get(path)?.data === data) adminCache.delete(path); });
      return structuredClone(await data);
    }
    if (method !== 'GET') {
      adminCache.clear();
      try { return await request<T>(method, path, body); } finally { adminCache.clear(); }
    }
  }
  return request<T>(method, path, body);
}

/** A server message in the person's language; one with a number ("at least 12 characters") is
 *  looked up with {n} in its place. */
/** Server messages are English; translate them, numbers included: "3 of 4 …" is looked up as
 *  "{n} of 4 …" (one number) or "{a} of {b} …" (every number, in order). */
export function serverText(msg: string): string {
  const direct = t(msg);
  if (direct !== msg) return direct;
  const nums = msg.match(/\d+/g);
  if (!nums) return msg;
  // an unknown template comes back with the number put back in, i.e. unchanged
  const one = t(msg.replace(nums[0], '{n}'), { n: nums[0] });
  if (one !== msg) return one;
  const names = 'abcdef';
  if (nums.length > names.length) return msg;
  let i = 0;
  const key = msg.replace(/\d+/g, () => '{' + names[i++] + '}');
  return t(key, Object.fromEntries(nums.map((n, j) => [names[j], n])));
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const epoch = authEpoch;
  if (cs().blocked && !(isSuspended() && method === 'GET' && /^\/api\/projects\/[^/]+\/access$/.test(path)) && !/^\/api\/(auth\/|config$|health$|branding\/)/.test(path)) throw new ApiError(401, t('Access denied — sign in again'));
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method, credentials: BASE ? 'include' : 'same-origin',
      ...(method === 'GET' && isAdminLive(path) ? { cache: 'no-store' as const } : {}),
      headers: { 'X-Requested-With': 'isodraw', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch { throw new ApiError(0, t('Cannot reach the server')); }
  // the session ran out while idle (Admin → Security): leave like any other server sign-out
  const denial = res.headers.get('X-Isodraw-Signed-Out');
  // A stale cookie may accompany a successful explicit sign-in; do not reject the new session.
  const authAttempt = /^\/api\/auth\/(login|ldap|register|reset|logout|forgot|verify)(?:\/|$)/.test(path);
  if (denial && !authAttempt && epoch === authEpoch) signedOutByServer(denial);
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try { data = text ? JSON.parse(text) : {}; } catch { if (!res.ok) throw new ApiError(res.status, t('Server error')); }
  // an administrator gave this account a temporary password: the "choose your own" dialog takes over
  if (res.status === 403 && data.code === 'must_change_password') { const u = cs().user; if (u && !u.mustChangePassword) useCloud.setState({ user: { ...u, mustChangePassword: true } }); }
  // the server speaks English; known messages are shown in the person's language (the original stays in body.error)
  if (!res.ok) {
    const project = /^\/api\/projects\/([^/?]+)/.exec(path);
    if (epoch === authEpoch && data.code === 'room_locked' && project && decodeURIComponent(project[1]) === ed().doc.id) { applyRoomLock(ed().doc.id, true); void recheckAccess(ed().doc.id); }
    throw new ApiError(res.status, serverText(String(data.error ?? res.statusText)), data);
  }
  if (epoch !== authEpoch && !authAttempt) throw new ApiError(401, t('Your session is no longer valid. Sign in again.'));
  return data as T;
}

/* ------------------------------------------------------------------ pictures */
/** Pictures live in the server's blob store (v1.15): read by key (public, cached for good), uploaded
 *  once by whoever adds them. Without a server these do nothing and pictures stay in this browser. */
setBlobBackends({
  async fetchRemote(key) {
    if (cs().status === 'offline' || cs().status === 'checking') return null;
    const res = await fetch(BASE + '/api/blobs/' + key, { credentials: BASE ? 'include' : 'same-origin' }).catch(() => null);
    if (!res?.ok) return null;
    const text = await res.text();
    return text.startsWith('data:image/') ? text : null;
  },
  async missingRemote(keys) {
    if (cs().status !== 'signedIn') throw new Error('not signed in');
    return (await api<{ missing: string[] }>('POST', '/api/blobs/missing', { keys })).missing;
  },
  async uploadRemote(key, dataUrl) { await api('PUT', '/api/blobs/' + key, { dataUrl }); }
});

/* ------------------------------------------------------------------ session */

/** Called on boot: is there a server, and are we signed in? */
export async function initCloud() {
  try {
    const h = await fetch(BASE + '/api/health', { credentials: BASE ? 'include' : 'same-origin' });
    if (!h.ok || !(h.headers.get('content-type') ?? '').includes('json')) throw new Error('no api');
    const health = await h.json() as { ok?: boolean; db?: boolean };
    if (!health.ok || !health.db) throw new Error('database unavailable');
  } catch {
    const { useServerConfig } = await import('./config');
    const blocked = readBlock();
    if (blocked || useServerConfig.getState().session.accessMode !== 'public') signedOutByServer(blocked ?? 'policy');
    else useCloud.setState({ status: 'offline', sync: 'local' });
    // A tab opened while suspended and offline has not installed its SSE listener yet.
    // Retry bootstrap only in this recovery case, not for ordinary connected clients.
    if (isSuspended()) setTimeout(() => { if (isSuspended()) void initCloud(); }, 15_000);
    return;
  }
  const config = await import('./config');
  await config.loadServerConfig();
  const enforcePolicy = () => {
    const mode = config.useServerConfig.getState().session.accessMode;
    const state = cs();
    if (!state.blocked && mode === 'account' && (state.user?.guest || (!state.user && state.status !== 'checking'))) signedOutByServer('policy');
  };
  config.useServerConfig.subscribe(enforcePolicy);
  void import('./config').then(({ loadServerConfig }) => {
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
            if (why === 'suspended' && isSuspended() && resumePending) authEpoch++;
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
    void import('./prefs').then((m) => m.startPrefsSync(false));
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
    void import('./prefs').then((m) => m.startPrefsSync(false));
  } catch {
    if (config.useServerConfig.getState().session.accessMode !== 'public' || cs().blocked) signedOutByServer(cs().blocked ?? 'policy');
    else useCloud.setState({ status: 'signedOut', user: undefined, sync: 'local' });
  }
}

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
  ed().notify(t('Signed in as {name}', { name: user.name }));
  void import('./prefs').then((m) => m.startPrefsSync(true));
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
  void import('./prefs').then((m) => m.startPrefsSync(true));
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
  ed().notify(t('Password updated — signed in as {name}', { name: user.name }));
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
export interface AdminStats { users: number; guests: number; projects: number; trashed: number; bytes: number; sessions: number; projectBytes?: number; blobBytes?: number; versionBytes?: number }
export interface AdminUser { id: string; email: string; name: string; guest?: boolean; admin?: boolean; envAdmin?: boolean; role?: UserRole; staff?: StaffRole | null; twoFactor?: boolean; disabled: boolean; createdAt: number; projects: number; bytes: number; groups?: string[];
  lastSeenAt?: number | null; mustChangePassword?: boolean }
/** who is looking at the Admin panel: a staff role, or a group manager */
export type AdminScope = StaffRole | 'manager';
export async function adminUsers() { return (await api<{ users: AdminUser[] }>('GET', '/api/admin/users')).users; }
export type UserStatus = 'all' | 'accounts' | 'active' | 'locked' | 'guests' | 'no2fa' | 'inactive' | 'never' | 'staff' | 'mustChange';
export type UserSort = 'created' | 'name' | 'lastSeen' | 'storage' | 'projects';
export interface UserQuery { q?: string; status?: UserStatus; group?: string; sort?: UserSort; dir?: 'asc' | 'desc'; limit?: number; offset?: number }
/** a file from the server (CSV, JSON export) as a Blob, with the server's message on failure */
export async function fileFrom(path: string): Promise<Blob> {
  const res = await fetch(BASE + path, { credentials: BASE ? 'include' : 'same-origin', headers: { 'X-Requested-With': 'isodraw' } });
  if (!res.ok) { const j = await res.json().catch(() => null) as { error?: string } | null; throw new Error(j?.error ? serverText(j.error) : `Download failed (${res.status})`); }
  return await res.blob();
}
/* groups */
export interface AdminGroupSummary { id: string; name: string; members: number; createdAt: number; locked?: boolean }
export interface AdminGroupMember { userId: string; isManager: boolean; name?: string; email?: string }
export interface AdminGroupDetail { group: { id: string; name: string; createdAt: number; locked?: boolean }; overrides: UserOverrides; members: AdminGroupMember[] }
/* organisation templates & libraries */
export interface AdminOrgAsset { id: string; kind: 'template' | 'library'; name: string; description: string; updatedAt: number; createdAt: number; bytes: number; items: number; groupIds: string[] }
/* audit */
export interface AuditEntry { id: number; at: number; actorEmail: string | null; action: string; target: string | null; detail?: unknown; ip?: string | null }
export interface AdminEnv { admins: string[]; smtpConfigured: boolean; aiConfigured: boolean; oauthConfigured: string[]; metricsToken: boolean; publicUrl: string | null; ssoRedirect?: string | null; oauthEnv?: string[];
  yourIp?: string; secretsKey?: boolean; adminIpsOff?: boolean; backupDir?: string }
export interface AdminSettings {
  branding: { appName: string; announcement: string; announcementTone: 'info' | 'warn'; announcementLink: string; announcementDismissible?: boolean;
    /** v1.22: data: URLs of the pictures, #rrggbb, https links, a short note under the sign-in title */
    logo: string; favicon: string; color: string; termsUrl: string; privacyUrl: string; signInNote: string };
  /** The feature TREE: each group has a master `enabled` switch plus one
   *  switch per capability; effective = group.enabled && child. */
  features: {
    account: { enabled: boolean; signup: boolean; guests: boolean; oauth: boolean; passwordReset: boolean; passwordChange: boolean; emailVerification: boolean };
    collaboration: { enabled: boolean; shareLinks: boolean; shareEditLinks: boolean; invites: boolean; presence: boolean; coEditing: boolean; comments: boolean; activityFeed: boolean;
      /** v1.24 sharing inside the organisation */
      shareUsers: boolean; shareUserEdit: boolean; shareGroups: boolean; projectManagers: boolean; groupProjects: boolean; pageLocks: boolean; editorsShare: boolean };
    history: { enabled: boolean; versions: boolean; autoSnapshots: boolean; trash: boolean };
    editing: { enabled: boolean; templates: boolean; customShapes: boolean; scratchpad: boolean; autoLayout: boolean; dataBindings: boolean; liveData: boolean };
    presentation: { enabled: boolean; present: boolean; tour: boolean; timeline: boolean; connectorFlow: boolean; shapeEffects: boolean; videoExport: boolean };
    ai: { enabled: boolean; diagramGeneration: boolean; schemaAssistant: boolean; mcp?: boolean };
    importExport: { enabled: boolean; importFiles: boolean; exportImages: boolean; exportHtml: boolean; exportDrawio: boolean; exportJson: boolean; gitSync: boolean };
    inspector: { enabled: boolean; styleTab: boolean; textTab: boolean; arrangeTab: boolean; dataTab: boolean; actionsTab: boolean; animateTab: boolean; componentsTab: boolean; issuesTab: boolean };
    interface: { enabled: boolean; mode3d: boolean; minimap: boolean; rulers: boolean; commandPalette: boolean; userGuide: boolean };
  };
  /** Built-in shape library: master switch + what is off for everyone ('g:<group>' / 's:<type>'). */
  shapes: { enabled: boolean; off: string[] };
  /** Built-in templates: master switch + what is off for everyone ('c:<category>' / 't:<id>'). */
  templates?: { enabled: boolean; off: string[] };
  /** v1.24: who may be added to projects, who makes team projects, the role new team projects give */
  sharing: { scope: 'anyone' | 'groups'; teamCreators: 'members' | 'managers'; teamDefaultRole: 'view' | 'edit' };
  limits: { maxProjectsPerUser: number; versionsKeep: number; versionsThin?: boolean; shareLinkMaxDays: number; maxPagesPerProject: number; autoSnapshotMinutes: number; trashRetentionDays: number; maxStorageMBPerUser: number; sessionDays: number; maxShareLinksPerProject: number; guestRetentionDays: number; auditRetentionDays: number;
    inactiveDays: number; storageWarnPercent: number };
  /** v1.22: SIEM forwarding (authHeader comes back as a mask) and SCIM provisioning */
  integrations: {
    siem: { enabled: boolean; kind: 'syslog' | 'http'; host: string; port: number; protocol: 'udp' | 'tcp' | 'tls'; url: string; authHeader: string; categories: string[] };
    scim: { enabled: boolean; onDelete: 'lock' | 'delete'; defaultGroupId: string };
  };
  security: { requireVerifiedEmailForShare: boolean; allowedEmailDomains: string; authRateLimitPer15m: number; require2faForAdmins: boolean; allowEmbedding: boolean; embedOrigins: string; gitHosts: string;
    idleMinutes: number; accessMode: 'public' | 'guest' | 'account'; adminIps: string; password: PasswordPolicy };
  saml: SamlSettings;
  backup: { enabled: boolean; target: 'folder' | 's3'; folder: string;
    s3: { endpoint: string; region: string; bucket: string; prefix: string; accessKey: string; secretKey: string; pathStyle: boolean };
    everyHours: number; atHour: number; keep: number };
  alerts: { enabled: boolean; emails: string; webhook: string; dbSlowMs: number; errorsPer10m: number; backupFailed: boolean; cooldownMinutes: number };
  /** AI requests: per person per hour, per person per month (0 = no cap), model ('' = the server's .env) */
  ai: { perHour: number; perMonth: number; model: string };
  maintenance: { enabled: boolean; message: string; startsAt: number; endsAt: number };
  /** Google / GitHub / Facebook keys (a mask comes back for a stored secret); empty = the .env keys */
  oauth: Record<'google' | 'github' | 'facebook', { enabled: boolean; clientId: string; clientSecret: string }>;
  /** LDAP / Active Directory sign-in (bindPassword comes back as a mask) */
  ldap: LdapSettings;
  /** company sign-in; clientSecret comes back as a mask and is kept unless replaced */
  sso: { enabled: boolean; name: string; issuer: string; clientId: string; clientSecret: string; scopes: string; groupsClaim: string;
    groupMap: { claim: string; groupId: string }[]; syncGroups: boolean; autoCreate: boolean; enforce: boolean };
  defaults: { language: 'auto' | 'en' | 'vi'; theme: 'auto' | 'paper' | 'dark' | 'contrast'; artStyle: 'auto' | 'paper' | 'anime'; grid: 'auto' | 'on' | 'off'; snap: 'auto' | 'on' | 'off' };
}
export interface LdapSettings { enabled: boolean; name: string; url: string; startTls: boolean; verifyTls: boolean; bindDn: string; bindPassword: string;
  baseDn: string; userFilter: string; usernameLabel: string; emailAttr: string; nameAttr: string; emailDomain: string;
  groupsAttr: string; groupBaseDn: string; groupFilter: string; groupMap: { claim: string; groupId: string }[]; syncGroups: boolean; autoCreate: boolean; enforce: boolean;
  deprovision: boolean; syncHours: number }
export interface PasswordPolicy { minLength: number; mixedCase: boolean; digit: boolean; symbol: boolean }
export interface SamlSettings { enabled: boolean; name: string; entryPoint: string; idpIssuer: string; idpCert: string; spEntityId: string;
  emailAttr: string; nameAttr: string; groupsAttr: string; groupMap: { claim: string; groupId: string }[]; syncGroups: boolean; autoCreate: boolean; enforce: boolean }
/* ---- v1.21 background jobs (Admin → Backup / Sign-in / Alerts) */
export interface SecretsReport { enabled: boolean; unreadable: string[]; plain: string[] }
export interface BackupRun { at: number; ok: boolean; name?: string; size?: number; ms: number; where: string; verified?: boolean; counts?: { users: number; projects: number; versions: number }; removed?: number; error?: string; manual: boolean }
export interface LdapSyncRun { at: number; ok: boolean; checked: number; locked: { email: string; why: 'gone' | 'disabled' }[]; skipped?: string; error?: string; manual: boolean; dryRun: boolean }
export interface AlertStateRow { key: string; firing: boolean; since: number; lastSent: number; detail: string }
export interface LdapCheck { ok: boolean; steps: { step: 'connect' | 'bind' | 'search' | 'login'; ok: boolean; ms: number; detail?: string }[]; user?: { dn: string; username: string; email: string | null; name: string; groups: string[] }; error?: string }
/** Per-user overrides: feature off-list (false = disabled for this user) + personal limits. */
export interface UserOverrides { features: Record<string, boolean>; shapes?: Record<string, boolean>; templates?: Record<string, boolean>; limits: { maxProjects?: number | null; maxStorageMB?: number | null; aiPerMonth?: number | null }; note?: string }
export interface UserOverridesInfo { overrides: UserOverrides; effective: Record<string, boolean>; global: Record<string, boolean>;
  /** global shape switches + the layer from the user's groups (to preview what this user ends up with) */
  shapes?: { enabled: boolean; off: string[]; layers: Record<string, boolean>[] };
  templates?: { enabled: boolean; off: string[]; layers: Record<string, boolean>[] }; usage: { projects: number; bytes: number }; groups?: { id: string; name: string; isManager: boolean }[] }
export async function adminEditUser(id: string, patch: { name?: string; email?: string; password?: string }) { await api('PUT', `/api/admin/users/${id}`, patch); }

/* ---------------------------------------------------------------- admin operations (v1.20) */
export const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString(); return s ? '?' + s : '';
};
/* projects */
export interface AdminProject { id: string; name: string; ownerId: string; ownerName: string; ownerEmail: string; pages: number; version: number; createdAt: number; updatedAt: number; deletedAt: number | null; bytes: number; members: number; shares: number;
  /** v1.24: the group a team project belongs to, and how many groups it is shared with */
  groupId?: string | null; groupName?: string | null; groups?: number }
export async function adminTransferAllProjects(fromId: string, toUserId: string) { return await api<{ ok: true; projects: number }>('POST', `/api/admin/users/${fromId}/transfer-projects`, { toUserId }); }
/* share links */
export interface AdminShare { id: string; projectId: string; token: string; role: 'view' | 'edit'; createdBy: string; expiresAt: number | null; createdAt: number; projectName: string; ownerId: string; ownerName: string; creatorName: string | null; creatorEmail: string | null; projectDeleted: boolean; url: string; expired: boolean }
export interface ImportResult { email: string; status: 'created' | 'invited' | 'exists' | 'error'; error?: string; link?: string; group?: string }
export type BulkAction = 'lock' | 'unlock' | 'signOut' | 'addToGroup' | 'removeFromGroup';
/* sessions */
export interface AdminSession { id: string; createdAt?: number; lastSeenAt: number | null; expiresAt: number; ip: string | null; userAgent: string | null; current: boolean }
/* view as user */
export interface AdminEffective {
  user: CloudUser; disabled: boolean; groups: { id: string; name: string; isManager: boolean }[];
  features: Record<string, boolean>;
  shapes: { enabled: boolean; off: string[]; layers: Record<string, boolean>[] };
  templates: { enabled: boolean; off: string[]; layers: Record<string, boolean>[] };
  limits: { maxProjects: number; maxStorageMB: number; aiPerMonth: number; aiPerHour: number };
  usage: { projects: number; bytes: number; aiThisMonth: number }; sessions: number;
}
/* AI */
export interface AiUsageSummary { userId: string | null; email: string | null; name: string | null; requests: number; inputTokens: number; outputTokens: number }
export interface AiUsageRow { id?: number; userId: string | null; email: string | null; at: number; kind: string; model: string; inputTokens: number; outputTokens: number; ok: boolean }
/* settings history */
export interface SettingsHistoryEntry { id: number; at: number; byId: string | null; byEmail: string | null; data?: AdminSettings }
/* system */
export interface AdminHealth {
  version: string; node: string; uptimeSec: number; memory: { rss: number; heapUsed: number; heapTotal: number };
  db: { ok: boolean; ms: number }; cache: { ok: boolean; ms: number; kind: string };
  collab: { rooms: number; editors: number } | null; presence: { rooms: number; connections: number } | null;
  stats: AdminStats; activity: { activeUsers: { d1: number; d7: number; d30: number }; signups: { day: string; n: number }[]; projectsCreated: { day: string; n: number }[]; topStorage: { userId: string; email: string; name: string; bytes: number; projects: number }[] };
  clientErrors: { day: string; n: number }[]; mail: string; ai: boolean;
}

/* ---------------------------------------------------------------- v1.22 */
export interface InstanceInfo { id: string; host: string; pid: number; version: string; node: string; startedAt: number; at: number; rss: number; heapUsed: number; heapTotal?: number; cpuPercent?: number;
  requests: number; errors5xx: number; presence: { rooms: number; connections: number } | null; rooms: number; editors: number }
export interface LiveRoom { projectId: string; name: string; version: number; tabs: number; unsaved: boolean; changedSince: number | null; logRows: number;
  people: { userId: string; name: string; email: string; tabs: number; canEdit: boolean }[]; instance: { id: string; host: string } }
export interface TableSize { name: string; bytes: number; rows: number }
export interface SigninGroup { key: string; n: number; last: number }
export async function adminProjectContent(id: string) {
  return await api<{ id: string; name: string; data: DiagramDocument; version: number; updatedAt: number; deletedAt: number | null; owner: { id: string; name: string; email: string } | null }>('GET', `/api/admin/projects/${encodeURIComponent(id)}/content`);
}
export const myDataExport = () => fileFrom('/api/me/export');
export type Audience = 'all' | 'group' | 'staff' | 'active';
export interface BroadcastInput { subject?: string; message?: string; audience: Audience; groupId?: string; activeDays?: number; email?: boolean; inApp?: boolean; link?: string; dryRun?: boolean }
export type TokenScope = 'read' | 'admin' | 'scim';
export interface ApiToken { id: string; name: string; prefix: string; scope: TokenScope; createdBy: { name: string; email: string } | null; createdAt: number; expiresAt: number | null; lastUsedAt: number | null; lastIp: string | null; revokedAt: number | null; expired: boolean }
export interface Webhook { id: string; name: string; url: string; events: string[]; enabled: boolean; createdAt: number; lastAt: number | null; lastStatus: number | null; lastError: string | null; failures: number }
export interface SiemStatus { sent: number; failed: number; dropped: number; lastOkAt: number | null; lastError: string | null; lastErrorAt: number | null }
export async function leaveInspection() {
  const back = ed().inspecting?.backTo;
  if (back) {
    try { const r = await loadProject(back); ed().setDoc(r.doc); restoreHistory(r.history, r.doc); return; } catch { /* gone: a blank one */ }
  }
  ed().setDoc(createDocument(t('Untitled diagram')));
}

/** the editor made a file (PNG, PDF, draw.io …) of a project on the server: it goes into the audit log */
export function reportExport(file: string) {
  const id = ed().doc.id;
  if (cs().status !== 'signedIn' || cs().user?.guest || !cs().remote[id]) return;
  const format = /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase() ?? 'file';
  void request('POST', `/api/projects/${encodeURIComponent(id)}/export-log`, { format, file: file.slice(0, 160) }).catch(() => undefined);
}

export async function aiDiagram(prompt: string): Promise<string> {
  const r = await api<{ mermaid: string }>('POST', '/api/ai/diagram', { prompt });
  return r.mermaid;
}
/** Database pages: the schema revised by the assistant (the whole DBML comes back). */
export async function aiDbml(prompt: string, dbml: string): Promise<string> {
  const r = await api<{ dbml: string }>('POST', '/api/ai/dbml', { prompt, dbml });
  return r.dbml;
}
export async function inviteByEmail(email: string, role: 'view' | 'edit', message?: string): Promise<'smtp' | 'console'> {
  const r = await api<{ delivery: 'smtp' | 'console' }>('POST', '/api/projects/' + ed().doc.id + '/invite', { email, role, message });
  return r.delivery;
}
const SIGNED_OUT_NOTE = 'isodraw.signedOutWhy';
/** Stop editing in this tab synchronously. No reload, no guest fallback. */
export function signedOutByServer(why: string) {
  if (cs().blocked === why || (cs().blocked && cs().blocked !== 'suspended')) return;
  if (why === 'suspended') { suspendedAccount = cs().user?.id ?? previousAccount() ?? suspendedAccount; beforeSuspensionReadOnly = ed().readOnly && !ed().readOnlyReason; }
  if (cs().user?.id) try { sessionStorage.setItem(LAST_ACCOUNT_KEY, cs().user!.id); } catch { /* private mode */ }
  authEpoch++;
  try { sessionStorage.setItem(BLOCK_KEY, why); } catch { /* storage unavailable */ }
  clearTimeout(timer); pending = false;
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
  const epoch = authEpoch;
  sessionValidation = api<{ user: CloudUser }>('GET', '/api/auth/me').then(({ user }) => {
    if (epoch === authEpoch && !cs().blocked) useCloud.setState({ user });
  }).catch((e) => {
    if (epoch === authEpoch && e instanceof ApiError && e.status === 401) signedOutByServer('revoked');
  }).finally(() => { sessionValidation = undefined; });
  return sessionValidation;
}
/** Re-enable only a still-valid cookie of the original account, never a revoked session. */
let resumePending: Promise<void> | undefined;
function resumeSuspendedSession() {
  if (!isSuspended()) return;
  if (resumePending) return resumePending;
  const epoch = authEpoch;
  const sameSuspension = () => epoch === authEpoch && isSuspended();
  resumePending = (async () => {
    try {
      const { user } = await api<{ user: CloudUser }>('GET', '/api/auth/me');
      if (!sameSuspension()) return;
      const expected = suspendedAccount ?? previousAccount();
      if (expected && expected !== user.id) { signedOutByServer('revoked'); return; }
      const config = await import('./config');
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
      authEpoch++; clearBlock();
      useEditor.setState({ readOnly: viewOnly, readOnlyReason: undefined, dialog: null });
      useCloud.setState({ status: 'signedIn', user, blocked: undefined, sync: 'idle', lastError: undefined });
      void import('./prefs').then((m) => m.startPrefsSync(false, true));
      if (!ed().readOnly && !user.mustChangePassword) scheduleSync(500);
      ed().notify(t('Account enabled — access restored'));
    } catch { /* stay blocked until a verified session and the next event/reconnect */ }
  })().finally(() => { resumePending = undefined; });
  return resumePending;
}
/** A successful explicit login starts a clean workspace; never mix old account caches with a new account. */
async function finishBlockedSignIn(user: CloudUser) {
  if (!cs().blocked && !readBlock()) return false;
  // Keep drafts only if this is the verified original account; never send them as another user.
  if (previousAccount() !== user.id) {
    await clearLocalData().catch(() => undefined);
    try { localStorage.removeItem(REMOTE_KEY); } catch { /* ignore */ }
  }
  authEpoch++; clearBlock(); location.reload(); return true;
}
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
/** Is the open project still mine to open, and with which role and page locks? (the owner or a
 *  manager may have changed who has access, an admin may have trashed it or given it away) */
export async function recheckAccess(id: string) {
  if (!cs().remote[id] || cs().blocked) return;
  try { await refreshAccess(id); }
  catch (e) {
    const s = (e as ApiError).status;
    if ((s === 401 || s === 403 || s === 404 || s === 410) && ed().doc.id === id) {
      useEditor.setState({ readOnly: true, lockedPages: new Set() });
      useCloud.setState({ sync: 'error', access: undefined, lastError: t('You no longer have access to this project — open another one from the Projects list') });
      ed().notify(t('You no longer have access to this project — open another one from the Projects list'));
    }
  }
}
/** Pages of the open project this person may not change (from the project, the live socket or the access view). */
export function applyLockedPages(id: string, pages: string[] | undefined) {
  if (ed().doc.id !== id || !pages) return;
  const cur = ed().lockedPages;
  if (cur.size === pages.length && pages.every((p) => cur.has(p))) return;
  useEditor.setState({ lockedPages: new Set(pages) });
}
/** Role, page locks and who has access, for the open project (after opening it, and when access changes). */
let accessRevision = 0;
export async function refreshAccess(id = ed().doc.id): Promise<AccessView | null> {
  if (cs().status !== 'signedIn' || !cs().remote[id]) return null;
  const rev = ++accessRevision;
  const a = await api<AccessView>('GET', `/api/projects/${encodeURIComponent(id)}/access`);
  if (ed().doc.id !== id || rev !== accessRevision || cs().blocked) return null;
  const m = cs().remote[id];
  const changed = m && m.role !== a.role;
  applyRoomLock(id, a.roomLocked === true, a.role);
  if (changed) {
    if (!EMBED && !ed().inspecting) {
      ed().notify(a.role === 'view' ? t('You can now only view this project') : t('Your access to this project changed: {role}', { role: roleName(a.role) }));
    }
  }
  applyLockedPages(id, a.lockedPages);
  useCloud.setState({ access: { ...a, id } });
  return a;
}
/** Open "Who can edit this page" (owners and managers) */
export function openPageEditors(pageId: string) { useCloud.setState({ lockTarget: pageId }); ed().set({ dialog: 'pageEditors' }); }
/** May this person choose who edits pages of the open project? */
export const canLockPages = () => cs().status === 'signedIn' && !!cs().remote[ed().doc.id] && canManage(cs().remote[ed().doc.id]?.role) && (cs().access?.id !== ed().doc.id || cs().access?.policy.pageLocks !== false);
export const roleName = (r: Role | Grant) => r === 'owner' ? t('Owner') : r === 'manage' ? t('Can manage') : r === 'edit' ? t('Can edit') : t('Can view');

/** Idle sign-out is on: tell the server about real use (mouse, keys, touch) at most once a minute,
 *  so reading a long diagram without saving does not end the session. */
let activityStarted = false;
function startActivityPings() {
  if (activityStarted || typeof window === 'undefined') return;
  activityStarted = true;
  let lastSent = 0;
  let idle = () => 0;
  void import('./config').then((m) => { idle = () => m.useServerConfig.getState().session.idleMinutes; });
  const ping = () => {
    if (cs().status !== 'signedIn' || idle() <= 0) return;
    if (Date.now() - lastSent < 60_000) return;
    lastSent = Date.now();
    void api('POST', '/api/auth/activity', {}).catch(() => undefined);
  };
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(type, ping, { passive: true, capture: true });
}

export async function signOut() {
  await api('POST', '/api/auth/logout').catch(() => undefined);
  // Shared-computer hygiene: drop local caches (the account's projects live on
  // the server) and reload — the next visitor starts with a fresh guest session.
  await clearLocalData().catch(() => undefined);
  try { localStorage.removeItem(REMOTE_KEY); } catch { /* ignore */ }
  location.reload();
}

/* ------------------------------------------------------------------ sync */

let timer: ReturnType<typeof setTimeout> | undefined;
let inflight: Promise<void> | null = null;
let pending = false;
let adopting = false;
const synced = new Map<string, DiagramDocument>();

export async function receiveRemote(project: string, version: number) {
  // live (Yjs): the change already arrived as an update — only the version bookkeeping moves on
  if (collabActive(project)) {
    const m = cs().remote[project];
    if (m && version > m.version) setRemote(project, { ...m, version });
    return;
  }
  const start = ed(), meta = cs().remote[project];
  if (!meta || version <= meta.version || start.doc.id !== project || inflight || start.present || commands.inTransaction) return;
  if (cs().sync === 'conflict') return;
  const same = synced.get(project);
  // A restored document without a verified matching version must never be overwritten automatically.
  if (!same && meta.contentKey !== revision(start.doc)) return;
  const result = await api<{ data: DiagramDocument; version: number; role: Role; name: string }>('GET', '/api/projects/' + project);
  if (inflight || commands.inTransaction || ed().present || ed().doc.id !== project || result.version <= (cs().remote[project]?.version ?? 0)) return;
  const doc = hydrateDoc(migrate(result.data).doc);
  doc.id = project;
  doc.name = result.name;
  // Live edits usually got here first: the saved copy is what we already show. Then only the
  // bookkeeping moves forward — no document swap, so nothing re-renders.
  const key = revision(doc);
  if (key === revision(ed().doc)) {
    synced.set(project, ed().doc);
    setRemote(project, { ...meta, version: result.version, role: result.role, localUpdatedAt: doc.updatedAt, contentKey: key });
    useCloud.setState({ sync: 'synced' });
    return;
  }
  const merged = same && same !== ed().doc ? merge3(same, ed().doc, doc) : doc;
  if (!merged) { useCloud.setState({ sync: 'conflict', conflict: { serverVersion: result.version } }); return; }
  const pageId = merged.pages.some((page) => page.id === ed().pageId) ? ed().pageId : merged.pages[0].id;
  const page = merged.pages.find((page) => page.id === pageId)!;
  const ids = new Set([...page.nodes, ...page.edges].map((item) => item.id));
  adopting = true;
  try {
    synced.set(project, doc);
    setRemote(project, { ...meta, version: result.version, role: result.role, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
    // Undo/redo now applies inverse patches onto the live document, so the
    // stack SURVIVES remote updates — undoing reverts only this user's edits.
    useEditor.setState({ doc: merged, pageId, selection: new Set([...ed().selection].filter((id) => ids.has(id))), canUndo: commands.canUndo, canRedo: commands.canRedo, undoLabel: commands.undoLabel, redoLabel: commands.redoLabel, readOnly: result.role === 'view' });
    useCloud.setState({ sync: 'synced' });
  } finally { adopting = false; }
  if (merged !== doc) scheduleSync(300);
}

/* ------------------------------------------------- live co-editing (Yjs) */
/** The Yjs session (collab/provider.ts) reports through here; cloud.ts keeps the server bookkeeping. */
connectCloud({
  meta: (id) => cs().remote[id],
  base: (id) => synced.get(id) ?? null,
  revision,
  confirmed(id, doc) {
    const m = cs().remote[id];
    if (m) setRemote(id, { ...m, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
    synced.set(id, doc);
  },
  status(state, serverVersion) {
    if (state === 'conflict') { useCloud.setState({ sync: 'conflict', conflict: { serverVersion: serverVersion ?? 0 } }); return; }
    if (cs().sync === 'conflict' && state !== 'synced') return;
    useCloud.setState(state === 'offline'
      ? { sync: 'local', lastError: t('Offline — your changes are kept here and sync when the connection is back') }
      : { sync: state, lastError: undefined, ...(state === 'synced' ? { conflict: undefined } : {}) });
  },
  notify: (text) => ed().notify(t(text))
});

/** Push the open document now (create on first sync, then compare-and-set updates). */
export async function syncNow(label?: string): Promise<void> {
  if (cs().status !== 'signedIn' || cs().blocked || ed().roomLocked) return;
  if (inflight) { pending = true; return inflight; }
  inflight = (async () => {
    if (commands.inTransaction) { scheduleSync(); return; }
    if (ed().present) return;
    const doc = ed().doc, meta = cs().remote[doc.id];
    if (meta?.role === 'view') return;
    // live co-editing carries this project: make sure the server has everything, no document upload
    if (meta && collabActive(doc.id)) { await activeSession(doc.id)?.flush(); return; }
    const last = synced.get(doc.id);
    if (!label && !cs().conflict && meta && (last ? last === doc : meta.contentKey === revision(doc))) return;
    useCloud.setState({ sync: 'syncing' });
    try {
      if (!meta) {
        try {
          const r = await api<{ id: string; version: number }>('POST', '/api/projects', { id: doc.id, name: doc.name, data: await forServer(doc) });
          setRemote(doc.id, { version: r.version, role: 'owner', ownerId: cs().user?.id, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
          synced.set(doc.id, doc);
        } catch (e) {
          // id taken by someone else's project: keep ours under a new id
          if (e instanceof ApiError && e.status === 409 && !e.body.ownerIsYou) {
            const copy = { ...doc, id: uid('d-') };
            if (ed().doc !== doc) return; // another project was opened meanwhile (e.g. a shared link)
            useEditor.setState({ doc: copy });
            const r = await api<{ version: number }>('POST', '/api/projects', { id: copy.id, name: copy.name, data: await forServer(copy) });
            setRemote(copy.id, { version: r.version, role: 'owner', ownerId: cs().user?.id, localUpdatedAt: copy.updatedAt, contentKey: revision(copy) });
            synced.set(copy.id, copy);
          } else if (e instanceof ApiError && e.status === 409) {
            const p = await api<{ version: number; role: Role }>('GET', '/api/projects/' + doc.id);
            setRemote(doc.id, { version: p.version, role: p.role }); pending = true;
          } else throw e;
        }
      } else {
        const r = await api<{ version: number }>('PUT', '/api/projects/' + doc.id, { name: doc.name, data: await forServer(doc), baseVersion: meta.version, label, activity: commands.undoLabel });
        setRemote(doc.id, { ...meta, version: r.version, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
        synced.set(doc.id, doc);
      }
      useCloud.setState({ sync: 'synced', lastError: undefined, conflict: undefined });
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 409 && typeof err.body.currentVersion === 'number') {
        const base = synced.get(doc.id);
        const latest = await api<{ data: DiagramDocument; version: number; role: Role; name: string }>('GET', '/api/projects/' + doc.id).catch(() => null);
        const remote = latest ? hydrateDoc(migrate(latest.data).doc) : null;
        if (remote && latest) { remote.id = doc.id; remote.name = latest.name; }
        if (remote && latest && ed().doc.id === doc.id && revision(remote) === revision(ed().doc)) {
          // the server already holds exactly our document (our last push landed as the tab closed)
          synced.set(doc.id, ed().doc);
          setRemote(doc.id, { ...meta, version: latest.version, role: latest.role, localUpdatedAt: remote.updatedAt, contentKey: revision(remote) });
          useCloud.setState({ sync: 'synced', conflict: undefined });
          return;
        }
        const merged = base && remote && ed().doc.id === doc.id ? merge3(base, ed().doc, remote) : null;
        if (merged && latest && remote) {
          synced.set(doc.id, remote);
          setRemote(doc.id, { ...meta, version: latest.version, localUpdatedAt: remote.updatedAt, contentKey: revision(remote) });
          adopting = true;
          try { commands.clear(); useEditor.setState({ doc: merged, canUndo: false, canRedo: false, undoLabel: undefined, redoLabel: undefined }); }
          finally { adopting = false; }
          useCloud.setState({ sync: 'synced', conflict: undefined });
          pending = true;
        } else useCloud.setState({ sync: 'conflict', conflict: { serverVersion: err.body.currentVersion as number } });
      }
      else if (err.status === 422 && err.body?.code === 'shapes_disabled' && Array.isArray(err.body.shapes) && ed().doc.id === doc.id) {
        // the admin switched these shapes off for us: swap the new blocks for a plain shape and save again
        const bad = new Set((err.body.shapes as unknown[]).filter((x): x is string => typeof x === 'string'));
        let changed = 0;
        const fixed = { ...ed().doc, pages: ed().doc.pages.map((p) => { const r = replaceDisallowed(p.nodes, (ty) => !bad.has(ty)); changed += r.changed; return r.changed ? { ...p, nodes: r.nodes } : p; }) };
        if (changed) {
          useEditor.setState({ doc: fixed });
          ed().notify(t('{n} block(s) used shapes turned off by the administrator and became a plain shape', { n: changed }));
          useCloud.setState({ sync: 'syncing' }); pending = true;
        } else useCloud.setState({ sync: 'error', lastError: t('Some shapes in this diagram are turned off by the administrator') });
      }
      else if (err.status === 404 && meta && ed().doc.id === doc.id) {
        // The server has no such project for this account any more: another account signed in on this
        // browser (the guest session changed), the database was restored, or it was deleted for good.
        // Nothing is lost: forget the old link and save the diagram again as this account's own project.
        setRemote(doc.id, null); synced.delete(doc.id);
        ed().notify(t('This project was not on the server for this account — it was saved again as your own project'));
        useCloud.setState({ sync: 'syncing', lastError: undefined }); pending = true;
      }
      else if (err.status === 410 && ed().doc.id === doc.id) {
        useEditor.setState({ readOnly: true });
        useCloud.setState({ sync: 'error', lastError: t('This project is in the trash — restore it from Trash to edit it again') });
      }
      else if (err.status === 503 && err.body?.code === 'maintenance') useCloud.setState({ sync: 'error', lastError: t('Maintenance in progress — your changes are kept here and saved when it ends') });
      else if (err.status === 401) { if (!cs().blocked) signedOutByServer('revoked'); }
      // a temporary password: nothing is wrong with the project — it syncs once the person picked their own
      else if (err.status === 403 && err.body?.code === 'must_change_password') useCloud.setState({ sync: 'error', lastError: t('Choose your own password first — your changes are kept here') });
      // v1.24: a page got locked while this person was editing it: the server's copy of those pages wins
      else if (err.status === 403 && Array.isArray(err.body?.pages) && ed().doc.id === doc.id) {
        const pages = (err.body.pages as unknown[]).filter((x): x is string => typeof x === 'string');
        const latest = await api<{ data: DiagramDocument; version: number; role: Role; name: string; lockedPages?: string[] }>('GET', '/api/projects/' + doc.id).catch(() => null);
        if (latest && ed().doc.id === doc.id) {
          const remote = hydrateDoc(migrate(latest.data).doc); remote.id = doc.id; remote.name = latest.name;
          const locked = new Set([...pages, ...(latest.lockedPages ?? [])]);
          applyLockedPages(doc.id, [...locked]);
          const merged = keepLockedPages(remote, ed().doc, locked);
          synced.set(doc.id, remote);
          setRemote(doc.id, { ...meta!, version: latest.version, role: latest.role, localUpdatedAt: remote.updatedAt, contentKey: revision(remote) });
          adopting = true;
          try { useEditor.setState({ doc: merged }); } finally { adopting = false; }
          ed().notify(t('This page is locked — only the people the owner chose can edit it'));
          useCloud.setState({ sync: 'syncing' }); pending = true;
        } else useCloud.setState({ sync: 'error', lastError: err.message });
      }
      else if (err.status === 403 && err.body?.code === 'room_locked') { /* request() has already frozen the room and requested fresh access */ }
      else if (err.status === 403) { const m = cs().remote[doc.id]; if (m) setRemote(doc.id, { ...m, role: 'view' }); useEditor.setState({ readOnly: true }); useCloud.setState({ sync: 'error', lastError: err.message }); }
      else useCloud.setState({ sync: 'error', lastError: err.message });
    }
  })();
  try { await inflight; } finally { inflight = null; if (pending) { pending = false; scheduleSync(300); } }
}
export function scheduleSync(delay = 1500) { clearTimeout(timer); if (cs().blocked || ed().roomLocked) return; timer = setTimeout(() => void syncNow(), delay); }

/** Watch the editor document and push changes (debounced). */
export function startCloudSync() {
  let last = ed().doc;
  return useEditor.subscribe((s) => {
    if (s.doc === last) return;
    const switched = s.doc.id !== last.id;
    last = s.doc;
    if (adopting || s.present || s.readOnly || cs().status !== 'signedIn') return;
    if (switched) return; // opening another project is not an edit
    scheduleSync();
  });
}

/** Resolve a conflict: take the server copy, or overwrite it with ours. */
export async function resolveConflict(choice: 'theirs' | 'mine') {
  const id = ed().doc.id;
  // first live contact after an offline stretch: Yjs applies the choice and shares it at once
  const live = activeSession(id);
  if (live?.inConflict) {
    live.resolve(choice);
    useCloud.setState({ sync: 'syncing', conflict: undefined });
    ed().notify(choice === 'mine' ? t('Your version was saved; the other one is in Version history') : t('Loaded the latest version from the server'));
    return;
  }
  const p = await api<{ data: DiagramDocument; version: number; role: Role }>('GET', '/api/projects/' + id);
  if (choice === 'theirs') {
    const doc = { ...(await withPictures(migrate(p.data).doc)), id };
    setRemote(id, { version: p.version, role: p.role, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
    synced.set(id, doc);
    adopting = true;
    try { ed().setDoc(doc); useEditor.setState({ readOnly: p.role === 'view' }); }
    finally { adopting = false; }
    await saveProject(ed().doc).catch(() => undefined);
    useCloud.setState({ sync: 'synced', conflict: undefined });
    ed().notify(t('Loaded the latest version from the server'));
  } else {
    setRemote(id, { version: p.version, role: p.role });
    useCloud.setState({ conflict: undefined });
    await syncNow('Overwrote a concurrent change');
    ed().notify(t('Your version was saved; the other one is in Version history'));
  }
}

/* ------------------------------------------------------------------ projects */

export const listCloud = (trash = false) => api<{ projects: CloudProject[] }>('GET', '/api/projects' + (trash ? '?trash=1' : '')).then((r) => r.projects);

export async function openCloudProject(id: string) {
  if (ed().doc.id === id && collabActive(id)) return; // already open, and live
  // live projects: one download of the Yjs state, which the live session then continues from
  // (the JSON route is the fallback: live editing off, or an older server)
  const live = await fetchState(id);
  const p = live ?? await api<{ data: DiagramDocument; version: number; role: Role; name: string; lockedPages?: string[]; roomLocked?: boolean }>('GET', '/api/projects/' + id);
  const doc = await withPictures(migrate(p.data).doc);
  doc.id = id; doc.name = p.name;
  if (await saveProject(ed().doc) !== 'saved') throw new Error('Current project is only in the recovery copy. Restore IndexedDB before switching projects.');
  setRemote(id, { version: p.version, role: p.role, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
  synced.set(id, doc);
  if (live) preloadState(id, live.state, live.gen);
  ed().setDoc(doc);
  applyRoomLock(id, p.roomLocked === true, p.role);
  applyLockedPages(id, p.lockedPages);
  useCloud.setState({ sync: 'synced', access: undefined });
  await saveProject(doc).catch(() => undefined);
  if (p.role === 'view') ed().notify(t('View-only: ask the owner for an edit link to make changes'));
  void refreshAccess(id).catch(() => undefined);
}

/** GET /api/projects/:id/state → the document (read from the Yjs state) plus the state itself.
 *  Null when live editing is off for this person / project, or anything goes wrong (callers fall back
 *  to the JSON route). Yjs is loaded here — opening a live project needs it a moment later anyway. */
async function fetchState(id: string): Promise<{ data: DiagramDocument; state: Uint8Array; gen: string; version: number; role: Role; name: string; lockedPages?: string[]; roomLocked?: boolean } | null> {
  try {
    const res = await fetch(BASE + '/api/projects/' + id + '/state', { credentials: BASE ? 'include' : 'same-origin', headers: { 'X-Requested-With': 'isodraw' } });
    const gen = res.headers.get('X-Isodraw-Gen'), version = Number(res.headers.get('X-Isodraw-Version')), role = res.headers.get('X-Isodraw-Role') as Role | null;
    if (!res.ok || !gen || !Number.isFinite(version) || (role !== 'owner' && role !== 'manage' && role !== 'edit' && role !== 'view')) return null;
    let lockedPages: string[] | undefined;
    try { const raw = res.headers.get('X-Isodraw-Locked'); if (raw) lockedPages = JSON.parse(decodeURIComponent(raw)) as string[]; } catch { /* older server */ }
    const state = new Uint8Array(await res.arrayBuffer());
    const { docFromState } = await import('../collab/provider');
    const data = docFromState(state) as DiagramDocument;
    if (!data || !Array.isArray(data.pages) || !data.pages.length) return null;
    return { data, state, gen, version, role, lockedPages, roomLocked: res.headers.get('X-Isodraw-Room-Locked') === 'true', name: decodeURIComponent(res.headers.get('X-Isodraw-Name') ?? '') || data.name };
  } catch { return null; }
}
export async function trashCloud(id: string) { await api('DELETE', '/api/projects/' + id); }
export async function restoreCloud(id: string) { await api('POST', `/api/projects/${id}/restore`); }
export async function purgeCloud(id: string) { await api('DELETE', `/api/projects/${id}/purge`); setRemote(id, null); }

/* ------------------------------------------------------------------ versions */

export const listVersions = (id = ed().doc.id) => api<{ versions: VersionInfo[] }>('GET', `/api/projects/${id}/versions`).then((r) => r.versions);
/** one page of the version list, newest first; `next` is the offset of the following page (null at the end) */
export const listVersionsPage = (offset = 0, limit = 30, id = ed().doc.id) =>
  api<{ versions: VersionInfo[]; next?: number | null }>('GET', `/api/projects/${id}/versions?limit=${limit}&offset=${offset}`).then((r) => ({ versions: r.versions, next: r.next ?? null }));
export async function saveVersion(label: string) { await syncNow(); await api('POST', `/api/projects/${ed().doc.id}/versions`, { label }); }
export async function previewVersion(vid: string) { return api<{ data: DiagramDocument }>('GET', `/api/projects/${ed().doc.id}/versions/${vid}`); }
export async function restoreVersion(vid: string) {
  const id = ed().doc.id;
  await syncNow();
  const r = await api<{ version: number; data: DiagramDocument }>('POST', `/api/projects/${id}/versions/${vid}/restore`);
  const meta = cs().remote[id];
  if (collabActive(id)) {
    // the server put the old version into the live room: it arrives here (and for everyone) as an update
    if (meta && r.version > meta.version) setRemote(id, { ...meta, version: r.version });
    ed().notify(t('Version restored'));
    return;
  }
  const doc = await withPictures(migrate(r.data).doc); doc.id = id;
  setRemote(id, { ...(meta ?? { role: 'owner' }), version: r.version, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
  ed().setDoc(doc, true);
  ed().notify(t('Version restored'));
}

/* ------------------------------------------------------------------ sharing */

export const listShares = () => api<{ shares: ShareInfo[]; members: MemberInfo[] }>('GET', `/api/projects/${ed().doc.id}/shares`);
export async function createShare(role: 'view' | 'edit', expiresInDays?: number) { await syncNow(); return api<ShareInfo>('POST', `/api/projects/${ed().doc.id}/shares`, { role, expiresInDays }); }
export const revokeShare = (sid: string) => api('DELETE', `/api/projects/${ed().doc.id}/shares/${sid}`);
export const removeMember = (uid: string) => api('DELETE', `/api/projects/${ed().doc.id}/members/${uid}`);
/** Give one existing account view / edit / manage access (again for the same person = change the role). */
export const shareWithUser = (email: string, role: Role | Grant) =>
  api<{ ok: true; member: MemberInfo }>('POST', `/api/projects/${ed().doc.id}/members`, { email, role: role === 'owner' ? 'manage' : role });
export const shareWithUserId = (userId: string, role: Grant) =>
  api<{ ok: true; member: MemberInfo }>('POST', `/api/projects/${ed().doc.id}/members`, { userId, role });
/** v1.24: leave a project shared with me */
export async function leaveProject() {
  const id = ed().doc.id, me = cs().user?.id;
  if (!me) return;
  await api('DELETE', `/api/projects/${encodeURIComponent(id)}/members/${me}`);
  setRemote(id, null); synced.delete(id);
  useEditor.setState({ readOnly: true, lockedPages: new Set() });
  useCloud.setState({ access: undefined });
}
/** v1.24: a whole group (members who join later too) */
export const shareWithGroup = (groupId: string, role: Grant) =>
  api<{ ok: true; group: { groupId: string; name: string; role: Grant; members: number } }>('POST', `/api/projects/${ed().doc.id}/groups`, { groupId, role });
export const removeGroupShare = (groupId: string) => api('DELETE', `/api/projects/${ed().doc.id}/groups/${groupId}`);
/** v1.24: move the open project into a group (team project), out of it, or change the role its members get */
export async function setProjectTeam(groupId: string | null, role?: 'view' | 'edit') {
  await syncNow();
  const a = await api<AccessView>('PUT', `/api/projects/${encodeURIComponent(ed().doc.id)}/team`, { groupId, role });
  useCloud.setState({ access: { ...a, id: ed().doc.id } });
  return a;
}
/** v1.24: lock a page to these people and groups (owners and managers always edit it) */
export const lockPage = (pageId: string, userIds: string[], groupIds: string[]) =>
  api('PUT', `/api/projects/${encodeURIComponent(ed().doc.id)}/locks/${encodeURIComponent(pageId)}`, { userIds, groupIds });
export const unlockPage = (pageId: string) => api('DELETE', `/api/projects/${encodeURIComponent(ed().doc.id)}/locks/${encodeURIComponent(pageId)}`);
export const myGroups = () => api<{ teams: boolean; teamCreators: 'members' | 'managers'; teamDefaultRole: 'view' | 'edit'; groups: MyGroup[] }>('GET', '/api/me/groups');
export const shareTargets = (q: string) =>
  api<{ people: { userId: string; name: string; email: string }[]; groups: { groupId: string; name: string; members?: number }[]; scope: 'anyone' | 'groups' }>('GET', '/api/share-targets?q=' + encodeURIComponent(q));
/** v1.24: a new, empty project that belongs to a group from the start; opened right away */
export async function createTeamProject(groupId: string, name: string, role?: 'view' | 'edit') {
  const doc = createDocument(name.trim() || t('Untitled diagram'));
  await api('POST', '/api/projects', { id: doc.id, name: doc.name, data: await forServer(doc), groupId, groupRole: role });
  await openCloudProject(doc.id);
}

/** `?share=<token>` in the URL: open the shared project (view links work signed out).
 *  The token stays in the address bar while that project is open, so F5 — or the reload that
 *  applies account preferences right after start-up — comes back to the shared diagram instead of
 *  the start page with the sample diagrams (a view-only copy is never stored locally). It is
 *  removed as soon as another project is opened. */
const PENDING_SHARE = 'isodraw.share.pending', OPEN_SHARE = 'isodraw.share.open';
export const pendingShareToken = () => {
  try { return new URL(location.href).searchParams.get('share') || sessionStorage.getItem(PENDING_SHARE) || ''; } catch { return ''; }
};
const stripShareParam = () => {
  const url = new URL(location.href);
  if (url.searchParams.has('share')) { url.searchParams.delete('share'); history.replaceState(null, '', url.toString()); }
};
let watchShare: (() => void) | undefined;
/** Keep `?share=` in the URL while the shared project is the open one. */
const keepShareInUrl = (token: string, projectId: string) => {
  try { sessionStorage.removeItem(PENDING_SHARE); sessionStorage.setItem(OPEN_SHARE, JSON.stringify({ token, id: projectId })); } catch { /* private mode */ }
  const url = new URL(location.href);
  if (url.searchParams.get('share') !== token) { url.searchParams.set('share', token); history.replaceState(null, '', url.toString()); }
  watchShare?.();
  watchShare = useEditor.subscribe((s) => {
    if (s.doc.id === projectId) return;
    watchShare?.(); watchShare = undefined;
    stripShareParam();
    try { sessionStorage.removeItem(OPEN_SHARE); } catch { /* ignore */ }
  });
};
export async function openShareFromUrl(): Promise<boolean> {
  const token = pendingShareToken();
  if (!token) return false;
  try { sessionStorage.setItem(PENDING_SHARE, token); } catch { /* private mode */ }
  const giveUp = () => { try { sessionStorage.removeItem(PENDING_SHARE); } catch { /* ignore */ } stripShareParam(); };
  if (cs().status === 'offline') { giveUp(); ed().notify(t('This share link needs the Iso Draw Studio server')); return false; }
  // F5 on a shared project we can edit: the local copy (restored at start-up) is the newest one —
  // keep it, cloud sync takes it from here
  try {
    const open = JSON.parse(sessionStorage.getItem(OPEN_SHARE) ?? 'null') as { token: string; id: string } | null;
    if (open?.token === token && ed().doc.id === open.id && !ed().readOnly && cs().remote[open.id]) { keepShareInUrl(token, open.id); return true; }
  } catch { /* fall through and fetch */ }
  try {
    type Shared = { id: string; name: string; data?: DiagramDocument; version: number; role: Role; linkRole: Role; signedIn: boolean; roomLocked?: boolean };
    const path = '/api/share/' + encodeURIComponent(token);
    // signed in: the share link without the JSON copy, then the live state (one download)
    let p = await api<Shared>('GET', path + (cs().status === 'signedIn' && !EMBED ? '?lite=1' : ''));
    let live: Awaited<ReturnType<typeof fetchState>> = null;
    if (!p.data && !(ed().doc.id === p.id && collabActive(p.id))) {
      live = p.signedIn ? await fetchState(p.id) : null;
      p = live ? { ...p, data: live.data, version: live.version } : await api<Shared>('GET', path);
    }
    if (ed().doc.id === p.id && collabActive(p.id)) {
      // already open live (signed in from a view link, say): keep the live document, update the role
      const m = cs().remote[p.id];
      if (p.signedIn) setRemote(p.id, { ...(m ?? { version: p.version }), version: Math.max(m?.version ?? 0, p.version), role: p.role });
      applyRoomLock(p.id, p.roomLocked === true, p.signedIn ? p.role : 'view');
      keepShareInUrl(token, p.id);
      return true;
    }
    const doc = await withPictures(migrate(p.data).doc); doc.id = p.id; doc.name = p.name;
    if (live) preloadState(p.id, live.state, live.gen);
    // The tab or browser closed before our last edits reached the server: the local copy still has
    // them, so it wins over the server copy (cloud sync then pushes it, or asks on a real conflict).
    if (!EMBED && p.signedIn && p.role !== 'view' && await keepLocalEdits(p.id, doc, p.version, p.role)) {
      useEditor.setState({ readOnly: false });
      keepShareInUrl(token, p.id);
      return true;
    }
    if (p.signedIn) {
      setRemote(p.id, { version: p.version, role: p.role, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
      synced.set(p.id, doc);
    }
    ed().setDoc(doc);
    applyRoomLock(p.id, p.roomLocked === true, p.signedIn ? p.role : 'view');
    if (live) applyLockedPages(p.id, live.lockedPages);
    keepShareInUrl(token, p.id);
    if (EMBED) return true;
    if (p.signedIn) void refreshAccess(p.id).catch(() => undefined);
    ed().notify(p.role === 'view' ? (p.linkRole === 'edit' && !p.signedIn ? t('Sign in to edit this shared diagram') : t('Opened a shared diagram (view only)')) : t('Opened “{name}” — changes sync for everyone', { name: p.name }));
    if (p.linkRole === 'edit' && !p.signedIn) useCloud.setState({ pendingShare: token });
    return true;
  } catch (e) {
    // a broken / revoked / expired link will not get better by retrying; a network hiccup might
    if (e instanceof ApiError && e.status >= 400 && e.status < 500) giveUp();
    ed().notify(t('Could not open the shared link: {why}', { why: (e as Error).message }));
    return false;
  }
}

/** A shared project reopened after an abrupt close: when this browser still holds edits of it that
 *  never reached the server, keep them. If nobody saved meanwhile they simply sync up; if someone
 *  did, the usual "keep mine / take theirs" conflict choice appears instead of silently losing them. */
async function keepLocalEdits(id: string, server: DiagramDocument, version: number, role: Role): Promise<boolean> {
  const meta = cs().remote[id];
  if (!meta?.contentKey) return false;
  let local: DiagramDocument | undefined = ed().doc.id === id ? ed().doc : undefined;
  let history: Awaited<ReturnType<typeof loadProject>>['history'];
  if (!local) { try { const row = await loadProject(id); local = row.doc; history = row.history; } catch { return false; } }
  const key = revision(local);
  if (key === meta.contentKey || key === revision(server)) return false; // nothing unsynced here
  if (ed().doc.id !== id) {
    ed().setDoc(local);
    if (history) {
      restoreHistory(history, local);
      useEditor.setState({ canUndo: commands.canUndo, canRedo: commands.canRedo, undoLabel: commands.undoLabel, redoLabel: commands.redoLabel });
    }
  }
  if (meta.version === version) {
    // the server still has exactly what we last synced: that is the base of our local edits
    synced.set(id, server);
    setRemote(id, { ...meta, version, role });
  } else setRemote(id, { ...meta, role }); // older base: the push gets a 409 and merges / asks
  ed().notify(t('Restored the changes you had not saved yet'));
  scheduleSync(300);
  return true;
}

/** "?project=<id>&comment=<id>" (links in notification emails): open that project and thread. */
export async function openProjectFromUrl() {
  const q = new URLSearchParams(location.search), id = q.get('project'), comment = q.get('comment');
  if (!id) return;
  q.delete('project'); q.delete('comment');
  history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q.toString() : '') + location.hash);
  if (cs().status !== 'signedIn') { ed().notify(t('Sign in to open that project')); return; }
  try {
    if (ed().doc.id !== id) await openCloudProject(id);
    if (comment) {
      const page = ed().doc.pages.find((p) => (p.comments ?? []).some((c) => c.id === comment));
      if (page) ed().setPage(page.id);
      setTimeout(() => { useEditor.setState({ leftTab: 'comments', leftOpen: true }); void import('./actions').then((A) => A.focusComment(comment)); }, 300);
    }
  } catch (e) { ed().notify((e as Error).message); }
}

/** After signing in from a shared edit link, re-open it to join as an editor. */
export async function rejoinPendingShare() {
  const t = cs().pendingShare; if (!t) return;
  useCloud.setState({ pendingShare: undefined });
  const url = new URL(location.href); url.searchParams.set('share', t); history.replaceState(null, '', url.toString());
  await openShareFromUrl();
}

/** Status line for the top bar. */
export function syncLabel(s: CloudState, docId: string): string {
  if (s.status === 'offline') return 'Local only';
  if (s.status !== 'signedIn') return 'Local · sign in to sync';
  const m = s.remote[docId];
  if (m?.role === 'view') return 'View only';
  return { idle: 'Cloud', syncing: 'Syncing…', synced: 'Synced', error: 'Sync failed', conflict: 'Conflict', local: 'Local' }[s.sync];
}
export const isViewOnly = () => !!ed().readOnly || cs().remote[ed().doc.id]?.role === 'view';

/** Apply the admin-chosen default language/theme for users who never picked one.
 *  Nothing is persisted into the user's own settings, so a later personal choice
 *  always wins over the server default. */
function applyServerDefaults(c: import('./config').ServerConfig) {
  try {
    const raw = localStorage.getItem('isodraw.settings');
    const chosen = raw ? JSON.parse(raw) as Record<string, unknown> & { language?: string; theme?: 'paper' | 'dark' | 'contrast' } : {};
    const soft: Partial<import('./store').Settings> = {};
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
/** Can the server reach this OpenID Connect provider? (reads its discovery document) */
/** Start company sign-in (OpenID Connect): the browser goes to the provider and comes back signed in. */
export function signInWithSso() { location.href = BASE + '/api/auth/oidc/start'; }
export function signInWithSaml() { location.href = BASE + '/api/auth/saml/start'; }
