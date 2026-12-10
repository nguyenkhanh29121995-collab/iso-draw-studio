import type { AdminMonitor } from '../adminMonitor.js';
/** Admin & group-manager API (/api/admin/…): stats, users, per-user overrides, groups, audit log,
 *  backup / restore and the app settings. Split out of app.ts; the helpers it needs come in through
 *  AdminDeps so this file has no hidden state of its own. */
import { EMAIL_RE, hashPassword, newId, passwordProblem } from '../auth.js';
import type { OAuthProviderName } from '../oauth.js';
import { applyAllOverrides, applyUserOverrides, DEFAULT_SETTINGS, keepSecrets, maskSettings, sanitizeSettings, sanitizeUserOverrides, shapeLayers, templateLayers, type AppSettings, ipAllowed } from '../settings.js';
import type { Cache } from '../cache/types.js';
import { HttpError, Reply, Streamed, type Ctx, type Router } from '../http.js';
import type { Store, User, UserRole, UserSort, UserStatusFilter } from '../store/types.js';
import { BackupFormatError, backupText, decodeUpload, eventsFromObject, parseBackup, restoreBackup, type BackupEvent, type RestoreResult } from '../backup.js';
import type { AppConfig } from '../app.js';
import { rescueTeamProjects } from './sharing.js';

export type ConfigEvent = { kind: 'settings' } | { kind: 'users'; ids: string[] };
export interface AdminDeps {
  r: Router; store: Store; cache: Cache; cfg: AppConfig; monitor: AdminMonitor; stats: () => ReturnType<Store['adminStats']>;
  now: () => number;
  json: <T>(c: Ctx) => Promise<T>;
  need: (c: Ctx) => string;
  isGuestEmail: (email: string) => boolean;
  admins: string[];
  settings: () => Promise<AppSettings>;
  /** store freshly saved settings in the in-process cache */
  setSettings: (s: AppSettings) => void;
  flags: () => Promise<Record<string, boolean>>;
  instance: string;
  pushConfig: (m: ConfigEvent) => void;
  /** 'restore' also closes live rooms on every instance */
  bust: (m: ConfigEvent | { kind: 'restore' }) => void;
  /** delete the user's sessions and their cached copies */
  signOutEverywhere: (userId: string, why?: 'admin' | 'locked') => Promise<void>;
  accountStateChanged: (userId: string, disabled: boolean) => void;
  groupStateChanged?: (ids: string[]) => Promise<void>;
  /** drop a project's cached row and every member's cached project list */
  invalidate: (p: { id: string; ownerId: string; groupId?: string | null }) => Promise<void>;
  /** v1.24: access to these projects changed (open tabs and live sockets check again) */
  accessChanged?: (ids: string[]) => void;
  envAdmin: (email: string) => boolean;
  isAdminUser: (u: { email: string; role?: UserRole }) => boolean;
  /** 'admin' | 'auditor' | 'support' for staff accounts, else null */
  staffRole: (u: { email: string; role?: UserRole }) => StaffRole | null;
  audit: (c: Ctx, action: string, target: string | null, detail?: unknown) => Promise<void>;
  publicUser: (u: { id: string; email: string; name: string; verifiedAt?: number | null; role?: UserRole; totpEnabled?: boolean; mustChangePassword?: boolean }) => Record<string, unknown>;
}

/** v1.22 roles in the Admin panel. read: see everything (no backups, no secrets); users: help people
 *  (lock, sign out, passwords, two-factor, devices, open a diagram to look at it); admin: everything. */
export type StaffRole = 'admin' | 'auditor' | 'support';
export type Perm = 'read' | 'users' | 'admin';
export const ROLE_PERMS: Record<StaffRole, readonly Perm[]> = { admin: ['read', 'users', 'admin'], auditor: ['read'], support: ['read', 'users'] };
const csvCell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n\r;]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
const STATUSES: UserStatusFilter[] = ['all', 'accounts', 'active', 'locked', 'guests', 'no2fa', 'inactive', 'never', 'staff', 'mustChange'];
const SORTS: UserSort[] = ['created', 'name', 'lastSeen', 'storage', 'projects'];

/** settings as the Admin panel may see them (the SSO client secret masked) */
export const maskSecrets = (s: AppSettings): AppSettings => maskSettings(s);

export function registerAdminRoutes(d: AdminDeps) {
  const { r, store, cache, cfg, now, json, need, isGuestEmail, admins, settings, setSettings, flags, instance, pushConfig, bust, envAdmin, staffRole, audit, publicUser, signOutEverywhere, accountStateChanged, invalidate } = d;
  /* --------------------------------------------------------------- admin */
  /** A staff account allowed to do `perm` (default: GET = read, anything else = admin). API tokens:
   *  a 'read' token only reads, a 'scim' token never reaches /api/admin. */
  const needAdmin = async (c: Ctx, perm?: Perm): Promise<User> => {
    const want: Perm = perm ?? (c.method === 'GET' || c.method === 'HEAD' ? 'read' : 'admin');
    const uid = need(c);
    const u = await store.getUserById(uid);
    const role = u && !u.disabled ? staffRole(u) : null;
    if (!u || !role) throw new HttpError(403, 'Admins only (set ADMIN_EMAILS on the server)');
    if (!ROLE_PERMS[role].includes(want)) throw new HttpError(403, role === 'auditor' ? 'Auditors can look but not change anything' : 'Your role cannot do this — ask an administrator', { code: 'role', role });
    if (c.token && (c.token.scope === 'scim' || (c.token.scope === 'read' && want !== 'read'))) throw new HttpError(403, 'This API token cannot do this', { code: 'token_scope' });
    // Admin → Security → admin addresses (ADMIN_IPS_OFF=1 on the server lifts it, e.g. after a lock-out)
    if (!cfg.adminIpsOff && !ipAllowed((await settings()).security.adminIps, c.ip))
      throw new HttpError(403, 'The Admin panel cannot be used from this network', { code: 'admin_ip', ip: c.ip });
    // a token was made by an admin who had two-factor on (or did not need it); it is its own second factor
    if (!c.token && (await settings()).security.require2faForAdmins && !u.totpEnabled)
      throw new HttpError(403, 'Turn on two-factor authentication in the Account dialog first — this server requires it for admins', { code: 'need_2fa' });
    return u;
  };
  /** Staff (admin / auditor / support), or group managers acting on the members of groups they manage. */
  const needStaff = async (c: Ctx, perm?: Perm) => {
    const uid = need(c);
    const u = await store.getUserById(uid);
    if (!u) throw new HttpError(401, 'Sign in required');
    const role = staffRole(u);
    if (role) { await needAdmin(c, perm); return { me: u, admin: role === 'admin', role, managed: null as Set<string> | null }; }
    const mine = (await store.groupsForUser(u.id)).filter((g) => g.isManager);
    if (!mine.length) throw new HttpError(403, 'Admins or group managers only');
    const managed = new Set<string>();
    for (const g of mine) for (const m of await store.groupMembers(g.group.id)) if (m.userId !== u.id) managed.add(m.userId);
    return { me: u, admin: false, role: 'manager' as const, managed };
  };
  type Staff = Awaited<ReturnType<typeof needStaff>>;
  /** May this staff member act on that account? Admins and support: any account that is not staff.
   *  Managers: their members who are not staff. Staff accounts: ADMIN_EMAILS admins only. */
  const canManage = (staff: Staff, target: { id: string; email: string; role?: UserRole }) => {
    if (target.id === staff.me.id) throw new HttpError(400, 'Use the Account dialog for your own account');
    // ADMIN_EMAILS accounts are untouchable here; panel-granted staff can be managed by ADMIN_EMAILS admins only
    if (envAdmin(target.email) || (staffRole(target) && !envAdmin(staff.me.email))) throw new HttpError(400, 'Admins cannot manage each other here');
    if (staff.managed && !staff.managed.has(target.id)) throw new HttpError(403, 'This account is not in a group you manage');
  };
  const stats = d.monitor.register('stats', 15000, async () => ({ stats: await d.stats(), admins }));
  r.get('/api/admin/stats', async (c) => { await needAdmin(c); return stats(); });
  const recentErrors = d.monitor.register('clientErrors', 15000, async () => { const entries = await store.listAudit({ limit: 5, action: 'client.' }); return { entries, next: entries.length === 5 ? entries[4].id : null }; });
  /** groups of every account, one read: "LOS", "LOS ★" (manager) */
  const groupNames = async (userIds?: string[]) => {
    const out = new Map<string, string[]>();
    for (const m of await store.allMemberships(userIds)) out.set(m.userId, [...(out.get(m.userId) ?? []), m.groupName + (m.isManager ? ' ★' : '')]);
    return out;
  };
  const userRow = (u: User & { projects?: number; bytes?: number; lastSeenAt?: number | null }, groups: Map<string, string[]>) => ({
    ...publicUser(u), envAdmin: envAdmin(u.email), role: u.role ?? 'user', staff: staffRole(u), disabled: !!u.disabled, createdAt: u.createdAt,
    lastSeenAt: u.lastSeenAt ?? null, projects: u.projects ?? 0, bytes: u.bytes ?? 0, groups: groups.get(u.id) ?? [], mustChangePassword: !!u.mustChangePassword });
  const userQuery = async (c: Ctx, staff: Staff) => {
    const status = c.query.get('status') as UserStatusFilter | null, sort = c.query.get('sort') as UserSort | null;
    return {
      q: c.query.get('q')?.trim().slice(0, 100) || undefined, status: status && STATUSES.includes(status) ? status : 'all', groupId: c.query.get('group') || undefined,
      sort: sort && SORTS.includes(sort) ? sort : 'created', desc: c.query.has('dir') ? c.query.get('dir') !== 'asc' : undefined,
      now: now(), inactiveDays: (await settings()).limits.inactiveDays, staffEmails: admins, ids: staff.managed ? [...staff.managed] : undefined,
    } as const;
  };
  /** Without paging parameters: everyone, light (pickers, group editors). With ?limit= the Users list:
   *  one page filtered and sorted by the database, with counts for the filter chips. */
  r.get('/api/admin/users', async (c) => {
    const staff = await needStaff(c, 'read');
    const scope = staff.role;
    if (c.query.get('scopeOnly') === '1') return { scope };
    if (c.query.has('limit') || c.query.has('offset')) {
      const limit = Math.max(1, Math.min(200, Number(c.query.get('limit')) || 50)), offset = Math.max(0, Math.floor(Number(c.query.get('offset')) || 0));
      const page = await store.adminUserPage({ ...await userQuery(c, staff), limit, offset });
      // v1.37: the groups of the people on this page only, not every membership in the organisation
      const groups = await groupNames(page.rows.map((u) => u.id));
      return { scope, total: page.total, counts: page.counts, inactiveDays: (await settings()).limits.inactiveDays, users: page.rows.map((u) => userRow(u, groups)) };
    }
    const groups = await groupNames();
    const all = (await store.adminDirectory()).filter((u) => !staff.managed || staff.managed.has(u.id));
    return { scope, users: all.map((u) => ({ ...userRow({ ...u, passwordHash: '', role: u.role, totpEnabled: u.totpEnabled }, groups) })) };
  });
  r.get('/api/admin/users/:id/summary', async (c) => {
    const staff = await needStaff(c, 'read');
    if (staff.managed && !staff.managed.has(c.params.id)) throw new HttpError(403, 'This account is not in a group you manage');
    const page = await store.adminUserPage({ limit: 1, offset: 0, ids: [c.params.id], now: now(), inactiveDays: (await settings()).limits.inactiveDays, staffEmails: admins });
    if (!page.rows[0]) throw new HttpError(404, 'No such user');
    return { user: userRow(page.rows[0], await groupNames([page.rows[0].id])) };
  });
  r.get('/api/admin/users.csv', async (c) => {
    const staff = await needStaff(c, 'read');
    const groups = await groupNames();
    const base = await userQuery(c, staff);
    const lines = [['name', 'email', 'role', 'status', 'two-factor', 'groups', 'projects', 'storage (bytes)', 'created (UTC)', 'last active (UTC)'].join(',')];
    let n = 0;
    // v1.37: pages of 10,000 instead of 500 — every page re-ran the status counts and an ever deeper OFFSET,
    // so 50,000 people took 13 s; the usage of a page is still one query per table
    const PAGE = 10_000;
    for (let offset = 0; offset < 100_000; offset += PAGE) {
      const page = await store.adminUserPage({ ...base, limit: PAGE, offset });
      for (const u of page.rows) {
        n++;
        lines.push([u.name, u.email, envAdmin(u.email) ? 'admin (.env)' : u.role ?? 'user', u.disabled ? 'locked' : isGuestEmail(u.email) ? 'guest' : 'active', u.totpEnabled ? 'on' : 'off',
          (groups.get(u.id) ?? []).join('; '), u.projects, u.bytes, new Date(u.createdAt).toISOString(), u.lastSeenAt ? new Date(u.lastSeenAt).toISOString() : ''].map(csvCell).join(','));
      }
      if (page.rows.length < PAGE) break;
    }
    await audit(c, 'user.export_list', null, { rows: n, status: base.status, q: base.q ?? null });
    const stamp = new Date(now()).toISOString().slice(0, 10);
    return new Reply(200, '\ufeff' + lines.join('\r\n') + '\r\n', { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="isodraw-users-${stamp}.csv"` });
  });
  const staffTarget = async (c: Ctx, perm?: Perm) => {
    const staff = await needStaff(c, perm);
    const target = await store.getUserById(c.params.id);
    if (!target) throw new HttpError(404, 'No such user');
    canManage(staff, target);
    return { staff, target };
  };
  r.post('/api/admin/users/:id/disable', async (c) => {
    const { target } = await staffTarget(c, 'users');
    const b = await json<{ disabled?: boolean }>(c);
    const disabled = b.disabled !== false;
    await store.setUserFlags(target.id, { disabled });
    accountStateChanged(target.id, disabled);
    bust({ kind: 'users', ids: [target.id] });
    await audit(c, disabled ? 'user.lock' : 'user.unlock', target.email);
    return { ok: true, disabled };
  });
  /** Per-user overrides: feature off-list + personal limits (admins only). */
  r.get('/api/admin/users/:id/settings', async (c) => {
    await needAdmin(c, 'read');
    const target = await store.getUserById(c.params.id);
    if (!target) throw new HttpError(404, 'No such user');
    const o = sanitizeUserOverrides(await store.getUserSettings(target.id));
    const globalFlat = await flags();
    const groups = await store.groupsForUser(target.id);
    const groupOv = groups.map((g) => sanitizeUserOverrides(g.group.data));
    const inherited = applyAllOverrides(globalFlat, groupOv, null);
    const st = await settings();
    return { overrides: o, effective: applyUserOverrides(inherited, o), global: inherited,
      shapes: { enabled: st.shapes.enabled, off: st.shapes.off, layers: shapeLayers(groupOv, null) },
      templates: { enabled: st.templates.enabled, off: st.templates.off, layers: templateLayers(groupOv, null) },
      usage: await store.userUsage(target.id), groups: groups.map((g) => ({ id: g.group.id, name: g.group.name, isManager: g.isManager })) };
  });
  r.put('/api/admin/users/:id/settings', async (c) => {
    const me = await needAdmin(c, 'admin');
    const { target } = await staffTarget(c, 'admin');
    const b = await json<{ overrides?: unknown }>(c);
    const clean = sanitizeUserOverrides(b.overrides);
    await store.saveUserSettings(target.id, clean, me.id, now());
    bust({ kind: 'users', ids: [target.id] });
    await audit(c, 'user.overrides', target.email, { off: Object.keys(clean.features), limits: clean.limits,
      ...(Object.keys(clean.shapes).length ? { shapesOn: Object.keys(clean.shapes).filter((k) => clean.shapes[k]).slice(0, 40), shapesOff: Object.keys(clean.shapes).filter((k) => !clean.shapes[k]).slice(0, 40) } : {}),
      ...(Object.keys(clean.templates).length ? { templatesOn: Object.keys(clean.templates).filter((k) => clean.templates[k]), templatesOff: Object.keys(clean.templates).filter((k) => !clean.templates[k]) } : {}) });
    return { ok: true, overrides: clean, effective: applyUserOverrides(await flags(), clean) };
  });
  /** Edit a user: rename, change email (admins), set a new password, change role (admins), reset 2FA (admins). */
  r.put('/api/admin/users/:id', async (c) => {
    const { staff, target } = await staffTarget(c, 'users');
    const b = await json<{ name?: string; email?: string; password?: string; role?: string; reset2fa?: boolean; mustChangePassword?: boolean }>(c);
    const patch: { name?: string; email?: string; passwordHash?: string } = {};
    const changed: string[] = [];
    if (typeof b.name === 'string' && b.name.trim()) { patch.name = b.name.trim().slice(0, 60); changed.push('name'); }
    if (typeof b.email === 'string' && b.email.trim()) {
      if (!staff.admin) throw new HttpError(403, 'Only admins can change email addresses');
      const email = b.email.trim().toLowerCase();
      if (!EMAIL_RE.test(email)) throw new HttpError(422, 'Enter a valid email address', { field: 'email' });
      if (isGuestEmail(target.email)) throw new HttpError(400, 'Guests upgrade their own account from the app');
      const existing = await store.getUserByEmail(email);
      if (existing && existing.id !== target.id) throw new HttpError(409, 'An account with this email already exists', { field: 'email' });
      patch.email = email; changed.push('email');
    }
    if (typeof b.password === 'string' && b.password) {
      const pwErr = passwordProblem(b.password, (await settings()).security.password); if (pwErr) throw new HttpError(422, pwErr, { field: 'password' });
      patch.passwordHash = await hashPassword(b.password); changed.push('password');
    }
    const role = typeof b.role === 'string' && (['user', 'admin', 'auditor', 'support'] as string[]).includes(b.role) ? b.role as UserRole : null;
    if (role && role !== (target.role ?? 'user')) {
      if (!staff.admin) throw new HttpError(403, 'Only admins can change roles');
      if (isGuestEmail(target.email)) throw new HttpError(400, 'Guest accounts cannot be admins');
    }
    if (b.reset2fa && staff.role === 'manager') throw new HttpError(403, 'Only admins can reset two-factor authentication');
    if (Object.keys(patch).length) await store.adminUpdateUser(target.id, patch);
    if (role && role !== (target.role ?? 'user')) { await store.setUserRole(target.id, role); changed.push('role:' + role); }
    if (b.reset2fa) { await store.setTotp(target.id, null, false); changed.push('2fa-reset'); }
    // a password set by someone else is a temporary one: the person picks their own at the next sign-in
    if (typeof b.mustChangePassword === 'boolean' && (patch.passwordHash || b.mustChangePassword !== !!target.mustChangePassword)) {
      if (b.mustChangePassword && isGuestEmail(target.email)) throw new HttpError(400, 'Guest accounts have no password');
      await store.setMustChangePassword(target.id, b.mustChangePassword);
      if (b.mustChangePassword) await cache.set('mcp:' + target.id, '1', 90 * 86400); else await cache.del('mcp:' + target.id);
      if (b.mustChangePassword !== !!target.mustChangePassword) changed.push('mcp:' + b.mustChangePassword);
    }
    if (!changed.length) throw new HttpError(400, 'Nothing to change');
    if (patch.passwordHash || b.reset2fa) await signOutEverywhere(target.id);
    bust({ kind: 'users', ids: [target.id] }); // name, e-mail or admin role: their open tabs re-read who they are
    for (const ch of changed) await audit(c, ch === 'password' ? 'user.password' : ch.startsWith('role') ? 'user.role' : ch === '2fa-reset' ? 'user.2fa_reset' : ch.startsWith('mcp:') ? 'user.must_change_password' : 'user.edit', patch.email ?? target.email,
      ch === 'name' ? { name: patch.name } : ch.startsWith('role') ? { role, from: target.role ?? 'user' } : ch === 'email' ? { from: target.email } : ch.startsWith('mcp:') ? { on: ch === 'mcp:true' } : undefined);
    return { ok: true };
  });
  /** Admin deletes a user and everything they own. */
  r.delete('/api/admin/users/:id', async (c) => {
    await needAdmin(c, 'admin');
    const { target } = await staffTarget(c, 'admin');
    // ?transferTo=<user id>: their projects (and the links on them) go to that person first
    const to = c.query.get('transferTo');
    let moved = 0;
    // v1.24: team projects stay with their group (a manager of it becomes the owner)
    const rescued = await rescueTeamProjects(store, target.id, need(c));
    for (const p of rescued) await invalidate(p);
    if (rescued.length) d.accessChanged?.(rescued.map((p) => p.id));
    if (to) {
      const heir = await store.getUserById(to);
      if (!heir || heir.id === target.id) throw new HttpError(422, 'Pick the person who gets the projects');
      const owned0 = [...await store.listProjects(target.id, false), ...await store.listProjects(target.id, true)].filter((p) => p.ownerId === target.id);
      for (const p of owned0) await invalidate(p);
      const ids = await store.transferOwnedProjects(target.id, heir.id);
      for (const id of ids) await invalidate({ id, ownerId: heir.id });
      moved = ids.length;
    }
    // what is left goes with them (FK cascade): members must not keep seeing them in a cached list
    const owned = [...await store.listProjects(target.id, false), ...await store.listProjects(target.id, true)].filter((p) => p.ownerId === target.id);
    for (const p of owned) await invalidate(p);
    await signOutEverywhere(target.id);
    await store.deleteUser(target.id);
    bust({ kind: 'users', ids: [target.id] });
    await audit(c, 'user.delete', target.email, moved || rescued.length ? { ...(moved ? { projectsTransferredTo: to, projects: moved } : {}), ...(rescued.length ? { teamProjects: rescued.length } : {}) } : undefined);
    return { ok: true, transferred: moved, teamProjects: rescued.length };
  });

  /* ------------------------------------------------------------- groups */
  const groupPayload = async (id: string) => {
    const g = await store.getGroup(id);
    if (!g) throw new HttpError(404, 'No such group');
    return { group: { id: g.id, name: g.name, createdAt: g.createdAt, locked: !!g.locked }, overrides: sanitizeUserOverrides(g.data), members: await store.groupMembers(id) };
  };
  r.get('/api/admin/groups', async (c) => {
    await needAdmin(c);
    return { groups: (await store.listGroups()).map((g) => ({ id: g.id, name: g.name, members: g.members ?? 0, createdAt: g.createdAt, locked: !!g.locked })) };
  });
  r.get('/api/admin/groups/:id', async (c) => { await needAdmin(c); return groupPayload(c.params.id); });
  r.post('/api/admin/groups', async (c) => {
    await needAdmin(c);
    const b = await json<{ name?: string }>(c);
    const name = String(b.name ?? '').trim().slice(0, 60);
    if (!name) throw new HttpError(422, 'Give the group a name', { field: 'name' });
    const g = { id: newId('g_'), name, data: { features: {}, limits: {} }, createdAt: now() };
    await store.saveGroup(g);
    await audit(c, 'group.create', name);
    return new Reply(201, await groupPayload(g.id));
  });
  r.put('/api/admin/groups/:id', async (c) => {
    await needAdmin(c);
    const b = await json<{ name?: string; overrides?: unknown; members?: { userId?: string; isManager?: boolean }[] }>(c);
    const g = await store.getGroup(c.params.id);
    if (!g) throw new HttpError(404, 'No such group');
    if (g.locked) throw new HttpError(409, 'Group is locked. Enable it to edit settings.');
    const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 60) : g.name;
    const data = b.overrides !== undefined ? sanitizeUserOverrides(b.overrides) : g.data;
    await store.saveGroup({ ...g, name, data });
    if (Array.isArray(b.members)) {
      const members = b.members.filter((m) => typeof m.userId === 'string').map((m) => ({ userId: m.userId!, isManager: m.isManager === true }));
      const before = await store.groupMembers(g.id);
      await store.setGroupMembers(g.id, members);
      bust({ kind: 'users', ids: [...before.map((x) => x.userId), ...members.map((x) => x.userId)] });
    } else bust({ kind: 'users', ids: (await store.groupMembers(g.id)).map((m) => m.userId) });
    await audit(c, 'group.update', name, { members: Array.isArray(b.members) ? b.members.length : undefined, overrides: b.overrides !== undefined });
    return groupPayload(g.id);
  });
  r.post('/api/admin/groups/:id/lock', async (c) => {
    const admin = await needAdmin(c, 'admin');
    const g = await store.getGroup(c.params.id);
    if (!g) throw new HttpError(404, 'No such group');
    const b = await json<{ locked?: boolean }>(c);
    if (typeof b.locked !== 'boolean') throw new HttpError(422, 'locked must be a boolean');
    const members = await store.groupMembers(g.id);
    if (b.locked && !envAdmin(admin.email) && members.some(m => m.userId === admin.id)) throw new HttpError(409, 'You cannot lock your own group');
    if (!await store.setGroupLocked(g.id, b.locked)) throw new HttpError(404, 'No such group');
    await d.groupStateChanged?.((await store.groupMembers(g.id)).map(m => m.userId));
    await audit(c, b.locked ? 'group.lock' : 'group.unlock', g.name, { group: g.id });
    return { ok: true, locked: b.locked };
  });
  r.delete('/api/admin/groups/:id', async (c) => {
    await needAdmin(c);
    const g = await store.getGroup(c.params.id);
    if (!g) throw new HttpError(404, 'No such group');
    if (g.locked) throw new HttpError(409, 'Group is locked. Enable it to edit settings.');
    const ids = (await store.groupMembers(g.id)).map((m) => m.userId);
    // v1.24: its team projects go back to their owners, its shares end
    const reach = await store.projectsOfGroup(g.id);
    const team: { id: string; ownerId: string }[] = [];
    for (const id of reach) { const p = await store.getProject(id); if (p?.groupId === g.id) team.push({ id, ownerId: p.ownerId }); }
    await store.deleteGroup(g.id);
    bust({ kind: 'users', ids: [...new Set([...ids, ...team.map((p) => p.ownerId)])] });
    if (reach.length) { for (const id of reach) await cache.del('proj:' + id); d.accessChanged?.(reach); }
    await audit(c, 'group.delete', g.name, reach.length ? { teamProjects: team.length, sharedProjects: reach.length - team.length } : undefined);
    return { ok: true, teamProjects: team.length };
  });

  /* ---------------------------------------------------------- audit log */
  r.get('/api/admin/audit', async (c) => {
    await needAdmin(c);
    const q = new URL(c.req.url ?? '/', 'http://x').searchParams;
    const limit = Math.max(1, Math.min(500, Number(q.get('limit')) || 100));
    const before = Number(q.get('before')) || undefined;
    const at = (k: string) => { const v = Number(q.get(k)); return Number.isFinite(v) && v > 0 ? v : undefined; };
    if (limit === 5 && q.get('action') === 'client.' && !before && !q.get('q') && !at('from') && !at('to')) return recentErrors();
    const entries = await store.listAudit({ limit, before, action: q.get('action') || undefined, q: q.get('q') || undefined, from: at('from'), to: at('to') });
    return { entries, next: entries.length === limit ? entries[entries.length - 1].id : null };
  });

  /* ------------------------------------------------------ backup/restore */
  /** may this person download a backup? (the panel asks first, then lets the browser save the stream) */
  r.get('/api/admin/backup/check', async (c) => { await needAdmin(c, 'admin'); return { ok: true }; });
  /** v1.23: streamed from one database snapshot — any size; ?gz=1 for a .json.gz file */
  r.get('/api/admin/backup', async (c) => {
    await needAdmin(c, 'admin'); // the whole database, password hashes included
    await cfg.collab?.flushAll(); // live rooms write their latest state first
    const at = now(), gz = c.query.get('gz') === '1';
    const reader = await store.openBackup();
    // the snapshot ends with the response, however it ends (a closed tab included)
    c.res.once('close', () => { void reader.close(); });
    try { await audit(c, 'backup.download', null, { users: reader.counts.users ?? 0, projects: reader.counts.projects ?? 0, versions: reader.counts.versions ?? 0, ...(gz ? { gzip: true } : {}) }); }
    catch (e) { await reader.close(); throw e; }
    const stamp = new Date(at).toISOString().slice(0, 19).replace(/[:T]/g, '-');
    if (gz) return new Streamed(200, backupText(reader, at), { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="isodraw-backup-${stamp}.json.gz"` }, true);
    const zip = /\bgzip\b/.test(String(c.req.headers['accept-encoding'] ?? ''));
    return new Streamed(200, backupText(reader, at), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="isodraw-backup-${stamp}.json"`,
      ...(zip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}) }, zip);
  });
  /** v1.23: the file is uploaded as it is (.json or .json.gz, any size) and streamed into one transaction;
   *  the JSON form {"dump": {...}} still works for scripts and small files */
  r.post('/api/admin/backup/restore', async (c) => {
    await needAdmin(c, 'admin');
    const raw = /^application\/(octet-stream|gzip|x-gzip)\b/.test(String(c.req.headers['content-type'] ?? ''));
    const events: AsyncIterable<BackupEvent> | Iterable<BackupEvent> = raw
      ? parseBackup(decodeUpload(c.req), Math.max(64 * 1048576, cfg.maxBodyBytes * 2))
      : eventsFromObject((await json<{ dump?: unknown }>(c)).dump);
    let res: RestoreResult;
    try { res = await restoreBackup(store, events); }
    catch (e) {
      if (raw) c.res.setHeader('Connection', 'close'); // the rest of the upload is not read
      if (e instanceof BackupFormatError) throw new HttpError(422, e.message);
      const pgCode = (e as { code?: unknown }).code;
      if (typeof pgCode === 'string' && /^[0-9A-Z]{5}$/.test(pgCode)) throw new HttpError(422, 'The backup could not be restored — nothing was changed: ' + (e as Error).message);
      throw e;
    }
    const counts = { users: res.counts.users ?? 0, projects: res.counts.projects ?? 0, versions: res.counts.versions ?? 0 };
    // open live rooms belong to the old data, on every instance: everyone reconnects to the restored one
    bust({ kind: 'restore' });
    // cached projects, lists and sessions describe the database before the restore
    await cache.clear();
    // accounts that are locked in the backup must not stay signed in
    for (const id of res.lockedUserIds) await signOutEverywhere(id);
    await audit(c, 'backup.restore', null, { ...counts, ...(res.createdAt ? { backupFrom: new Date(res.createdAt).toISOString() } : {}) });
    return { ok: true, ...counts };
  });

  /** Admin-editable app settings (stored in the DB). */
  r.get('/api/admin/settings', async (c) => {
    await needAdmin(c);
    const s = await settings();
    return {
      settings: maskSecrets(s),
      defaults: DEFAULT_SETTINGS,
      env: {
        admins,
        smtpConfigured: !!cfg.smtpUrl,
        aiConfigured: !!cfg.ai?.apiKey,
        oauthConfigured: (Object.keys(cfg.oauth ?? {}) as OAuthProviderName[]).filter((k) => cfg.oauth?.[k]?.clientId),
        metricsToken: !!cfg.metricsToken,
        publicUrl: cfg.publicUrl || null,
        // for Security → admin addresses: the address this request came from, as the server sees it
        yourIp: c.ip,
        secretsKey: !!cfg.secretsKey, adminIpsOff: !!cfg.adminIpsOff, backupDir: cfg.backupDir ?? 'backups',
        /** the address to register at the company sign-in provider (client falls back to its own origin) */
        ssoRedirect: cfg.publicUrl ? cfg.publicUrl.replace(/\/+$/, '') + '/api/auth/oidc/callback' : null,
        /** sign-in providers that have keys in .env (used when the panel leaves a provider empty) */
        oauthEnv: (Object.keys(cfg.oauth ?? {}) as OAuthProviderName[]).filter((k) => cfg.oauth?.[k]?.clientId),
      },
    };
  });
  r.put('/api/admin/settings', async (c) => {
    const me = await needAdmin(c);
    const b = await json<{ settings?: unknown }>(c);
    const before = await settings();
    // the panel only ever saw masks: keep each stored secret unless a new one was typed
    keepSecrets(b.settings, before);
    const clean = sanitizeSettings(b.settings);
    if (!cfg.adminIpsOff && clean.security.adminIps && !ipAllowed(clean.security.adminIps, c.ip))
      throw new HttpError(422, 'This list would lock you out: add your own address first', { code: 'admin_ip_self', ip: c.ip, field: 'adminIps' });
    // history: the state before the first recorded change, then every saved version
    if (!(await store.listSettingsHistory(1)).length) await store.addSettingsHistory({ at: now() - 1, byId: null, byEmail: null, data: before });
    await store.saveSettings(clean, me.id, now());
    await store.addSettingsHistory({ at: now(), byId: me.id, byEmail: me.email, data: clean });
    setSettings(clean);
    void cache.publish('config', JSON.stringify({ kind: 'settings', from: instance }));
    pushConfig({ kind: 'settings' }); // tabs open on this instance (others hear it through pub/sub)
    const changed: string[] = [];
    // a logo is a long data: URL — the audit line says what kind of value it was, not the whole thing
    const short = (v: unknown) => { const j = JSON.stringify(v) ?? 'null'; return j.length > 200 ? (typeof v === 'string' && v.startsWith('data:') ? `"${v.slice(0, 30)}… (${v.length} chars)"` : j.slice(0, 200) + '…') : j; };
    const walk = (a: unknown, z: unknown, path: string) => {
      if (Array.isArray(a) || Array.isArray(z)) { // lists (shape switches): what was added / removed
        const was = new Set(Array.isArray(a) ? a.map(String) : []), now = new Set(Array.isArray(z) ? z.map(String) : []);
        const plus = [...now].filter((x) => !was.has(x)), minus = [...was].filter((x) => !now.has(x));
        if (plus.length || minus.length) changed.push(`${path}: ${plus.length ? '+' + JSON.stringify(plus.slice(0, 30)) : ''}${minus.length ? ' −' + JSON.stringify(minus.slice(0, 30)) : ''}`.trim());
        return;
      }
      if (a && z && typeof a === 'object' && typeof z === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(z)])) walk((a as Record<string, unknown>)[k], (z as Record<string, unknown>)[k], path ? path + '.' + k : k); }
      else if (JSON.stringify(a) !== JSON.stringify(z)) changed.push(`${path}: ${short(a)} → ${short(z)}`);
    };
    walk(before, clean, '');
    if (changed.length) await audit(c, 'settings.update', null, { changed: changed.slice(0, 60) });
    return { ok: true, settings: maskSecrets(clean) };
  });
  return { needAdmin, needStaff, canManage };
}
