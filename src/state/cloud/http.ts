/** Cloud sync: HTTP — api() with the admin read cache, server message translation, request(). */
import { t } from '../../i18n';
import { applyRoomLock, cs, ed, isSuspended, useCloud, vars } from './core';
import { signedOutByServer } from './auth';
import { recheckAccess } from './access';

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

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const epoch = vars.authEpoch;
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
  if (denial && !authAttempt && epoch === vars.authEpoch) signedOutByServer(denial);
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try { data = text ? JSON.parse(text) : {}; } catch { if (!res.ok) throw new ApiError(res.status, t('Server error')); }
  // an administrator gave this account a temporary password: the "choose your own" dialog takes over
  if (res.status === 403 && data.code === 'must_change_password') { const u = cs().user; if (u && !u.mustChangePassword) useCloud.setState({ user: { ...u, mustChangePassword: true } }); }
  // the server speaks English; known messages are shown in the person's language (the original stays in body.error)
  if (!res.ok) {
    const project = /^\/api\/projects\/([^/?]+)/.exec(path);
    if (epoch === vars.authEpoch && data.code === 'room_locked' && project && decodeURIComponent(project[1]) === ed().doc.id) { applyRoomLock(ed().doc.id, true); void recheckAccess(ed().doc.id); }
    throw new ApiError(res.status, serverText(String(data.error ?? res.statusText)), data);
  }
  if (epoch !== vars.authEpoch && !authAttempt) throw new ApiError(401, t('Your session is no longer valid. Sign in again.'));
  return data as T;
}
