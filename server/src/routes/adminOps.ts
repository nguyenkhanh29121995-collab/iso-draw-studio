import { sharedSample, type AdminMonitor } from '../adminMonitor.js';
/** Admin operations (v1.20): every project and share link on the server, creating / inviting /
 *  importing people, bulk actions, a person's signed-in devices, "view as user", AI usage, the
 *  settings history, system health, and a test email. Helpers come in through OpsDeps. */
import type { SecretsReport } from '../secrets.js';
import { randomBytes } from 'node:crypto';
import { EMAIL_RE, hashPassword, newId, passwordProblem, sha256 } from '../auth.js';
import type { Cache } from '../cache/types.js';
import { HttpError, Reply, type Ctx, type Router } from '../http.js';
import type { Mailer } from '../mail.js';
import { applyAllOverrides, flattenFeatures, publicConfig, sanitizeSettings, sanitizeUserOverrides, shapeLayers, templateLayers, type AppSettings, type UserOverrides } from '../settings.js';
import type { Store, User, UserRole } from '../store/types.js';
import type { Perm, StaffRole } from './admin.js';
import type { AppConfig } from '../app.js';
import { maskSecrets } from './admin.js';
import { keepSecrets } from '../settings.js';
import * as oidc from '../oidc.js';
import { ldapCheck } from '../ldap.js';

export interface OpsDeps {
  r: Router; store: Store; cache: Cache; cfg: AppConfig; monitor: AdminMonitor; stats: () => ReturnType<Store['adminStats']>;
  now: () => number;
  json: <T>(c: Ctx) => Promise<T>;
  needAdmin: (c: Ctx, perm?: Perm) => Promise<User>;
  audit: (c: Ctx, action: string, target: string | null, detail?: unknown) => Promise<void>;
  settings: () => Promise<AppSettings>;
  setSettings: (s: AppSettings) => void;
  bust: (m: { kind: 'settings' } | { kind: 'users'; ids: string[] }) => void;
  publicUser: (u: User) => Record<string, unknown>;
  isAdminUser: (u: { email: string; role?: UserRole }) => boolean;
  staffRole: (u: { email: string; role?: UserRole }) => StaffRole | null;
  invalidate: (p: { id: string; ownerId: string }) => Promise<void>;
  signOutEverywhere: (userId: string, why?: 'admin' | 'locked') => Promise<void>;
  accountStateChanged: (userId: string, disabled: boolean) => void;
  /** realtime: projects changed hands / were trashed, share links revoked (open tabs re-check) */
  live: (m: { kind: 'projects'; ids: string[]; shares?: boolean } | { kind: 'signedOut'; sh: string; why: 'admin' }) => void;
  userOverrides: (userId: string) => Promise<{ personal: UserOverrides | null; groups: UserOverrides[] }>;
  limitFor: (userId: string, key: 'maxProjects' | 'maxStorageMB' | 'aiPerMonth') => Promise<number>;
  mailer: Mailer;
  appOrigin: (c: Ctx) => string;
  cacheKind: 'redis' | 'memory';
  version: string;
  startedAt: number;
  /** what the last settings read found about sealed secrets */
  secrets?: () => SecretsReport;
}

const INVITE_TTL = 7 * 86400;
const pageArgs = (c: Ctx, max = 200) => ({ limit: Math.max(1, Math.min(max, Number(c.query.get('limit')) || 50)), offset: Math.max(0, Number(c.query.get('offset')) || 0) });
const csvCell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function registerAdminOps(d: OpsDeps) {
  const { r, store, cache, cfg, now, json, needAdmin, audit, settings, setSettings, bust, publicUser, staffRole, invalidate, signOutEverywhere, accountStateChanged, userOverrides, limitFor, mailer, appOrigin, live } = d;
  const userOrThrow = async (id: unknown, what = 'user') => {
    const u = typeof id === 'string' ? await store.getUserById(id) : null;
    if (!u) throw new HttpError(404, what === 'user' ? 'No such user' : 'Pick the person who gets the projects');
    return u;
  };

  /* ------------------------------------------------------------ projects */
  r.get('/api/admin/projects', async (c) => {
    await needAdmin(c);
    const trash = c.query.get('trash');
    const sort = c.query.get('sort');
    return store.adminListProjects({ q: c.query.get('q')?.trim() || undefined, ownerId: c.query.get('owner') || undefined,
      trashed: trash === '1' ? true : trash === '0' ? false : undefined, sort: sort === 'size' || sort === 'name' ? sort : 'updated', ...pageArgs(c) });
  });
  r.post('/api/admin/projects/:id/transfer', async (c) => {
    await needAdmin(c);
    const b = await json<{ toUserId?: string; keepOldAs?: 'view' | 'edit' | null }>(c);
    const p = await store.getProject(c.params.id);
    if (!p) throw new HttpError(404, 'Project not found');
    const to = await userOrThrow(b.toUserId, 'owner');
    if (to.id === p.ownerId) throw new HttpError(400, 'That person already owns this project');
    const keep = b.keepOldAs === 'view' || b.keepOldAs === 'edit' ? b.keepOldAs : null;
    await invalidate(p);
    await store.transferProject(p.id, to.id, keep);
    await invalidate({ id: p.id, ownerId: to.id });
    await audit(c, 'project.transfer', p.name, { project: p.id, from: p.ownerId, to: to.email, keepOldAs: keep });
    live({ kind: 'projects', ids: [p.id] });
    return { ok: true };
  });
  r.post('/api/admin/projects/:id/restore', async (c) => {
    await needAdmin(c);
    const p = await store.getProject(c.params.id);
    if (!p) throw new HttpError(404, 'Project not found');
    await store.setDeleted(p.id, null); await invalidate(p);
    await audit(c, 'project.restore', p.name, { project: p.id });
    live({ kind: 'projects', ids: [p.id] });
    return { ok: true };
  });
  r.post('/api/admin/projects/:id/trash', async (c) => {
    await needAdmin(c);
    const p = await store.getProject(c.params.id);
    if (!p) throw new HttpError(404, 'Project not found');
    if (p.deletedAt === null) await store.setDeleted(p.id, now());
    await invalidate(p);
    await audit(c, 'project.trash', p.name, { project: p.id });
    live({ kind: 'projects', ids: [p.id] });
    return { ok: true };
  });
  r.delete('/api/admin/projects/:id', async (c) => {
    await needAdmin(c);
    const p = await store.getProject(c.params.id);
    if (!p) throw new HttpError(404, 'Project not found');
    if (p.deletedAt === null) throw new HttpError(409, 'Move the project to the trash first');
    await invalidate(p); await store.purgeProject(p.id);
    await audit(c, 'project.purge', p.name, { project: p.id });
    live({ kind: 'projects', ids: [p.id] });
    return { ok: true };
  });
  /** A leaving person's projects go to someone else (the delete-user dialog uses it too). */
  r.post('/api/admin/users/:id/transfer-projects', async (c) => {
    await needAdmin(c);
    const from = await userOrThrow(c.params.id);
    const b = await json<{ toUserId?: string }>(c);
    const to = await userOrThrow(b.toUserId, 'owner');
    if (to.id === from.id) throw new HttpError(400, 'Pick another person');
    const ids = await transferAll(from.id, to.id);
    await audit(c, 'project.transfer_all', from.email, { to: to.email, projects: ids.length });
    return { ok: true, projects: ids.length };
  });
  const transferAll = async (fromId: string, toId: string) => {
    const owned = [...await store.listProjects(fromId, false), ...await store.listProjects(fromId, true)].filter((p) => p.ownerId === fromId);
    for (const p of owned) await invalidate(p);
    const ids = await store.transferOwnedProjects(fromId, toId);
    for (const id of ids) await invalidate({ id, ownerId: toId });
    if (ids.length) live({ kind: 'projects', ids });
    return ids;
  };

  /* ------------------------------------------------------------ share links */
  r.get('/api/admin/shares', async (c) => {
    await needAdmin(c);
    const exp = c.query.get('expired');
    const res = await store.adminListShares({ q: c.query.get('q')?.trim() || undefined, createdBy: c.query.get('by') || undefined,
      expired: exp === '1' ? true : exp === '0' ? false : undefined, now: now(), ...pageArgs(c) });
    const base = cfg.publicUrl || appOrigin(c);
    return { total: res.total, rows: res.rows.map((s) => ({ ...s, url: `${base}/?share=${s.token}`, expired: s.expiresAt !== null && s.expiresAt <= now() })) };
  });
  r.post('/api/admin/shares/revoke', async (c) => {
    await needAdmin(c);
    const b = await json<{ ids?: unknown; expired?: boolean; createdBy?: string }>(c);
    let ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string').slice(0, 5000) : [];
    if (b.expired || b.createdBy) {
      // everything matching the filter, page by page
      for (let offset = 0; ; offset += 500) {
        const page = await store.adminListShares({ expired: b.expired ? true : undefined, createdBy: b.createdBy, limit: 500, offset, now: now() });
        ids.push(...page.rows.map((x) => x.id));
        if (page.rows.length < 500) break;
      }
    }
    ids = [...new Set(ids)];
    const n = await store.deleteSharesByIds(ids);
    if (n) live({ kind: 'projects', ids: [], shares: true });
    await audit(c, 'share.revoke', null, { links: n, ...(b.expired ? { expired: true } : {}), ...(b.createdBy ? { createdBy: b.createdBy } : {}) });
    return { ok: true, revoked: n };
  });

  /* ------------------------------------------------------------ people */
  /** a new account, or an invitation: a set-password link (emailed, or shown to the admin without SMTP) */
  const createPerson = async (c: Ctx, input: { email: string; name?: string; password?: string; invite?: boolean; role?: string; mustChangePassword?: boolean }) => {
    const email = input.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw new HttpError(422, 'Enter a valid email address', { field: 'email' });
    if (await store.getUserByEmail(email)) throw new HttpError(409, 'An account with this email already exists', { field: 'email' });
    const name = (input.name ?? '').trim().slice(0, 60) || email.split('@')[0];
    if (!input.invite) { const problem = passwordProblem(input.password ?? '', (await settings()).security.password); if (problem) throw new HttpError(422, problem, { field: 'password' }); }
    // an invited account has no usable password until the link is opened
    const password = input.invite ? randomBytes(24).toString('base64url') + 'aA1!' : input.password!;
    const u: User = { id: newId('u_'), email, name, passwordHash: await hashPassword(password), createdAt: now(), verifiedAt: now() };
    await store.createUser(u);
    await store.setUserFlags(u.id, { verifiedAt: now() }); // the admin vouches for the address
    if (input.role === 'admin' || input.role === 'auditor' || input.role === 'support') await store.setUserRole(u.id, input.role);
    // a password the admin typed is a temporary one when they say so: the person picks their own first
    if (!input.invite && input.mustChangePassword) { await store.setMustChangePassword(u.id, true); await cache.set('mcp:' + u.id, '1', 90 * 86400); }
    let link: string | undefined, mailed = false;
    if (input.invite) {
      const token = randomBytes(32).toString('base64url');
      await cache.set('pwreset:' + sha256(token), u.id, INVITE_TTL);
      link = `${appOrigin(c)}/?reset=${token}`;
      const app = (await settings()).branding.appName || 'Iso Draw Studio';
      try {
        await mailer.send(email, `You are invited to ${app}`, `Hi ${name},\n\nAn administrator created an account for you on ${app}.\nChoose your password here (the link works for 7 days):\n\n${link}\n`);
        mailed = mailer.kind === 'smtp';
      } catch (e) { console.error('[mail] invite', (e as Error).message); }
    }
    return { user: u, link: mailed ? undefined : link, mailed };
  };
  r.post('/api/admin/users', async (c) => {
    await needAdmin(c);
    const b = await json<{ email?: string; name?: string; password?: string; invite?: boolean; role?: string; groupId?: string; mustChangePassword?: boolean }>(c);
    const res = await createPerson(c, { email: String(b.email ?? ''), name: b.name, password: b.password, invite: b.invite !== false && !b.password, role: b.role, mustChangePassword: b.mustChangePassword === true });
    if (b.groupId) await addToGroup(b.groupId, [res.user.id]);
    await audit(c, res.link || res.mailed ? 'user.invite' : 'user.create', res.user.email, { mailed: res.mailed });
    return new Reply(201, { user: publicUser(res.user), link: res.link, mailed: res.mailed });
  });
  const addToGroup = async (groupId: string, ids: string[]) => {
    const g = await store.getGroup(groupId); if (!g) throw new HttpError(404, 'No such group');
    const members = await store.groupMembers(groupId);
    const next = [...members.map((m) => ({ userId: m.userId, isManager: m.isManager }))];
    for (const id of ids) if (!next.some((m) => m.userId === id)) next.push({ userId: id, isManager: false });
    await store.setGroupMembers(groupId, next);
    bust({ kind: 'users', ids });
  };
  /** CSV import: [{ email, name?, group? }] — accounts that exist are left alone (and still put in the group). */
  r.post('/api/admin/users/import', async (c) => {
    await needAdmin(c);
    const b = await json<{ rows?: unknown; invite?: boolean; createGroups?: boolean }>(c);
    const rows = Array.isArray(b.rows) ? b.rows.slice(0, 1000) : [];
    if (!rows.length) throw new HttpError(422, 'Nothing to import');
    const groups = await store.listGroups();
    const groupId = async (name: string) => {
      const n = name.trim(); if (!n) return undefined;
      const hit = groups.find((g) => g.name.toLowerCase() === n.toLowerCase());
      if (hit) return hit.id;
      if (!b.createGroups) return null;
      const g = { id: newId('g_'), name: n.slice(0, 60), data: sanitizeUserOverrides({}), createdAt: now() };
      await store.saveGroup(g); groups.push(g);
      return g.id;
    };
    const results: { email: string; status: 'created' | 'invited' | 'exists' | 'error'; error?: string; link?: string; group?: string }[] = [];
    for (const raw of rows) {
      const row = (raw && typeof raw === 'object' ? raw : {}) as { email?: unknown; name?: unknown; group?: unknown };
      const email = String(row.email ?? '').trim().toLowerCase();
      try {
        let u = await store.getUserByEmail(email);
        let status: 'created' | 'invited' | 'exists' = 'exists', link: string | undefined;
        if (!u) {
          const res = await createPerson(c, { email, name: typeof row.name === 'string' ? row.name : undefined, invite: true });
          u = res.user; link = res.link; status = b.invite === false ? 'created' : 'invited';
        }
        const gName = typeof row.group === 'string' ? row.group : '';
        const gid = gName ? await groupId(gName) : undefined;
        if (gid) await addToGroup(gid, [u.id]);
        results.push({ email, status, ...(link ? { link } : {}), ...(gName ? { group: gid ? gName : `${gName} (not found)` } : {}) });
      } catch (e) { results.push({ email: email || '(empty)', status: 'error', error: (e as Error).message }); }
    }
    await audit(c, 'user.import', null, { rows: rows.length, created: results.filter((x) => x.status === 'created' || x.status === 'invited').length });
    return { results };
  });
  /** Bulk actions on selected accounts (admins are skipped for lock / sign-out). */
  r.post('/api/admin/users/bulk', async (c) => {
    const b = await json<{ ids?: unknown; action?: string; groupId?: string }>(c);
    const me = await needAdmin(c, b.action === 'lock' || b.action === 'unlock' || b.action === 'signOut' ? 'users' : 'admin');
    const ids = Array.isArray(b.ids) ? [...new Set(b.ids.filter((x): x is string => typeof x === 'string'))].slice(0, 2000) : [];
    if (!ids.length) throw new HttpError(422, 'Select people first');
    let done = 0;
    if (b.action === 'addToGroup' || b.action === 'removeFromGroup') {
      if (!b.groupId) throw new HttpError(422, 'Pick a group');
      if (b.action === 'addToGroup') { await addToGroup(b.groupId, ids); done = ids.length; }
      else {
        const members = await store.groupMembers(b.groupId);
        const keep = members.filter((m) => !ids.includes(m.userId));
        await store.setGroupMembers(b.groupId, keep.map((m) => ({ userId: m.userId, isManager: m.isManager })));
        bust({ kind: 'users', ids }); done = members.length - keep.length;
      }
    } else if (b.action === 'lock' || b.action === 'unlock' || b.action === 'signOut') {
      for (const id of ids) {
        const u = await store.getUserById(id);
        if (!u || u.id === me.id || staffRole(u)) continue;
        if (b.action === 'signOut') await signOutEverywhere(u.id);
        else { const disabled = b.action === 'lock'; await store.setUserFlags(u.id, { disabled }); accountStateChanged(u.id, disabled); bust({ kind: 'users', ids: [u.id] }); }
        done++;
      }
    } else throw new HttpError(422, 'Unknown action');
    await audit(c, 'user.bulk_' + b.action, null, { people: done });
    return { ok: true, done };
  });

  /* ------------------------------------------------------------ sessions */
  r.get('/api/admin/users/:id/sessions', async (c) => {
    await needAdmin(c);
    const u = await userOrThrow(c.params.id);
    const mine = c.cookies.isodraw_sid ? sha256(c.cookies.isodraw_sid) : '';
    return { sessions: (await store.listSessionsForUser(u.id)).filter((s) => s.expiresAt > now()).map(({ tokenHash, ...s }) => ({ id: tokenHash.slice(0, 16), ...s, current: tokenHash === mine })) };
  });
  /** support staff help people; other staff accounts are for admins to look after */
  const notStaffUnlessAdmin = (me: User, u: User) => { if (u.id !== me.id && staffRole(u) && staffRole(me) !== 'admin') throw new HttpError(403, 'Your role cannot do this — ask an administrator', { code: 'role' }); };
  r.delete('/api/admin/users/:id/sessions/:sid', async (c) => {
    const me = await needAdmin(c, 'users');
    const u = await userOrThrow(c.params.id);
    notStaffUnlessAdmin(me, u);
    const s = (await store.listSessionsForUser(u.id)).find((x) => x.tokenHash.startsWith(c.params.sid) && c.params.sid.length >= 16);
    if (!s) throw new HttpError(404, 'That session has already ended');
    await store.deleteSession(s.tokenHash); await cache.del('sess:' + s.tokenHash);
    live({ kind: 'signedOut', sh: s.tokenHash, why: 'admin' }); // that device's open tabs sign out now
    await audit(c, 'user.session_end', u.email, { device: s.userAgent?.slice(0, 80) ?? null, ip: s.ip });
    return { ok: true };
  });
  r.post('/api/admin/users/:id/sessions/end-all', async (c) => {
    const me = await needAdmin(c, 'users');
    const u = await userOrThrow(c.params.id);
    notStaffUnlessAdmin(me, u);
    await signOutEverywhere(u.id);
    await audit(c, 'user.session_end_all', u.email);
    return { ok: true };
  });

  /* ------------------------------------------------------------ view as user */
  r.get('/api/admin/users/:id/effective', async (c) => {
    await needAdmin(c);
    const u = await userOrThrow(c.params.id);
    const st = await settings();
    const pub = publicConfig(st, now());
    const ov = await userOverrides(u.id);
    const groups = await store.groupsForUser(u.id);
    const monthStart = Date.UTC(new Date(now()).getUTCFullYear(), new Date(now()).getUTCMonth(), 1);
    return {
      user: publicUser(u), disabled: !!u.disabled,
      groups: groups.map((g) => ({ id: g.group.id, name: g.group.name, isManager: g.isManager })),
      features: applyAllOverrides(flattenFeatures(st.features), ov.groups, ov.personal),
      shapes: { ...pub.shapes, layers: shapeLayers(ov.groups, ov.personal) },
      templates: { ...pub.templates, layers: templateLayers(ov.groups, ov.personal) },
      limits: { maxProjects: await limitFor(u.id, 'maxProjects'), maxStorageMB: await limitFor(u.id, 'maxStorageMB'), aiPerMonth: await limitFor(u.id, 'aiPerMonth'), aiPerHour: st.ai.perHour },
      usage: { ...await store.userUsage(u.id), aiThisMonth: await store.aiRequestsSince(u.id, monthStart) },
      sessions: (await store.listSessionsForUser(u.id)).filter((s) => s.expiresAt > now()).length,
    };
  });

  /* ------------------------------------------------------------ AI usage */
  r.get('/api/admin/ai', async (c) => {
    await needAdmin(c);
    const t = new Date(now()), monthStart = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1);
    return {
      configured: !!cfg.ai?.apiKey, provider: cfg.ai?.provider ?? null, envModel: cfg.ai?.model ?? null,
      monthStart, summary: await store.aiUsageSummary(monthStart, 100), recent: await store.listAiUsage(50),
    };
  });

  /* ------------------------------------------------------------ settings history */
  r.get('/api/admin/settings/history', async (c) => { await needAdmin(c); return { history: await store.listSettingsHistory(100) }; });
  r.get('/api/admin/settings/history/:id', async (c) => {
    await needAdmin(c);
    const h = await store.getSettingsHistory(Number(c.params.id));
    if (!h) throw new HttpError(404, 'Not found');
    return { entry: { ...h, data: maskSecrets(sanitizeSettings(h.data)) } };
  });
  r.post('/api/admin/settings/history/:id/restore', async (c) => {
    const me = await needAdmin(c);
    const h = await store.getSettingsHistory(Number(c.params.id));
    if (!h) throw new HttpError(404, 'Not found');
    const clean = sanitizeSettings(h.data);
    await store.saveSettings(clean, me.id, now());
    await store.addSettingsHistory({ at: now(), byId: me.id, byEmail: me.email, data: clean });
    setSettings(clean);
    bust({ kind: 'settings' });
    await audit(c, 'settings.restore', null, { from: h.id, savedAt: h.at });
    return { settings: maskSecrets(clean) };
  });

  /* ------------------------------------------------------------ audit CSV */
  r.get('/api/admin/audit.csv', async (c) => {
    await needAdmin(c);
    const num = (k: string) => { const v = Number(c.query.get(k)); return Number.isFinite(v) && v > 0 ? v : undefined; };
    const rows = await store.listAudit({ limit: 10000, action: c.query.get('action') || undefined, q: c.query.get('q') || undefined, from: num('from'), to: num('to') });
    const lines = [['time (UTC)', 'actor', 'action', 'target', 'ip', 'detail'].join(',')];
    for (const e of rows) lines.push([new Date(e.at).toISOString(), e.actorEmail ?? '', e.action, e.target ?? '', e.ip ?? '', e.detail === undefined ? '' : JSON.stringify(e.detail)].map(csvCell).join(','));
    await audit(c, 'audit.export', null, { rows: rows.length });
    const stamp = new Date(now()).toISOString().slice(0, 10);
    return new Reply(200, '﻿' + lines.join('\r\n') + '\r\n', { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="isodraw-audit-${stamp}.csv"` });
  });

  /* ------------------------------------------------------------ health */
  const activity = sharedSample(() => store.activityStats(now()), 60000);
  const errors = sharedSample(() => store.auditDaily('client.error', now() - 14 * 86400e3), 60000);
  const health = d.monitor.register('health', 10000, async () => {
    const time = async (f: () => Promise<boolean>) => { const a = performance.now(); let ok = false; try { ok = await f(); } catch { ok = false; } return { ok, ms: +(performance.now() - a).toFixed(1) }; };
    const mem = process.memoryUsage();
    return {
      version: d.version, node: process.version, uptimeSec: Math.round((now() - d.startedAt) / 1000),
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
      db: await time(() => store.ping()), cache: { ...await time(() => cache.ping()), kind: d.cacheKind },
      collab: cfg.collab?.stats() ?? null, presence: cfg.presenceStats?.() ?? null,
      stats: await d.stats(), activity: await activity(),
      clientErrors: await errors(),
      mail: mailer.kind, ai: !!cfg.ai?.apiKey,
      secrets: d.secrets?.() ?? null,
    };
  });

  r.get('/api/admin/health', async (c) => { await needAdmin(c); return health(); });

  /* ------------------------------------------------------------ company sign-in check */
  /** Can this server reach the provider? Reads its discovery document (and keys) without signing anyone in. */
  r.post('/api/admin/sso/check', async (c) => {
    await needAdmin(c);
    const b = await json<{ issuer?: string }>(c);
    const issuer = String(b.issuer ?? '').trim().replace(/\/+$/, '');
    if (!oidc.issuerOk(issuer)) return { ok: false, error: 'The issuer must be an https:// address' };
    try {
      const d = await oidc.discover(issuer, now());
      const jwks = await fetch(d.jwks_uri, { signal: AbortSignal.timeout(10_000) }).then((x) => x.json() as Promise<{ keys?: unknown[] }>).catch(() => ({ keys: [] }));
      const issuerMatches = d.issuer.replace(/\/+$/, '') === issuer;
      return { ok: issuerMatches, issuer: d.issuer, authorization: d.authorization_endpoint, token: d.token_endpoint, keys: Array.isArray(jwks.keys) ? jwks.keys.length : 0,
        ...(issuerMatches ? {} : { error: `The provider calls itself ${d.issuer} — use exactly that as the issuer` }) };
    } catch (e) { return { ok: false, error: (e as Error).message }; }
  });

  /* ------------------------------------------------------------ LDAP check */
  /** Try the directory with the settings on screen (saved or not): connect, bind, find a person,
   *  optionally sign them in with a password. Creates nothing. */
  r.post('/api/admin/ldap/test', async (c) => {
    await needAdmin(c);
    const b = await json<{ ldap?: unknown; username?: string; password?: string }>(c);
    const stored = await settings();
    const body = { ...stored, ldap: { ...(b.ldap && typeof b.ldap === 'object' ? b.ldap : stored.ldap), enabled: true } };
    keepSecrets(body, stored);
    const l = sanitizeSettings(body).ldap;
    if (!l.url) return { ok: false, steps: [], error: 'Enter the server address as ldap://host:389 or ldaps://host:636' };
    if (!l.baseDn) return { ok: false, steps: [], error: 'Enter the base DN to look for people in (e.g. DC=bank,DC=vn)' };
    const res = await ldapCheck(l, String(b.username ?? '').trim().slice(0, 200), String(b.password ?? '').slice(0, 1000));
    await audit(c, 'ldap.test', l.url, { ok: res.ok, user: b.username || undefined });
    return res;
  });

  /* ------------------------------------------------------------ test email */
  r.post('/api/admin/mail/test', async (c) => {
    const me = await needAdmin(c);
    const b = await json<{ to?: string }>(c);
    const to = (b.to ?? me.email).trim().toLowerCase();
    if (!EMAIL_RE.test(to)) throw new HttpError(422, 'Enter a valid email address', { field: 'to' });
    const app = (await settings()).branding.appName || 'Iso Draw Studio';
    const at = performance.now();
    try {
      await mailer.send(to, `${app}: test email`, `This is a test email from ${app}, sent by ${me.email} at ${new Date(now()).toISOString()}.\nIf you can read this, password resets, invitations and email verification will arrive too.`);
    } catch (e) {
      await audit(c, 'mail.test', to, { ok: false, error: (e as Error).message });
      return { ok: false, kind: mailer.kind, error: (e as Error).message };
    }
    await audit(c, 'mail.test', to, { ok: true });
    return { ok: true, kind: mailer.kind, ms: Math.round(performance.now() - at) };
  });
}
