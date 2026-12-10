import { sharedSample, type AdminMonitor } from '../adminMonitor.js';
/** Admin routes added in v1.22: every server and every live room (save now / close), database table
 *  sizes, failed sign-ins, a read-only look at any project, a person's data as one file, and messages
 *  to many people at once (in the app and / or by e-mail). */
import { newId } from '../auth.js';
import type { Cache } from '../cache/types.js';
import { HttpError, Reply, type Ctx, type Router } from '../http.js';
import type { InstanceBeat } from '../instances.js';
import type { Mailer } from '../mail.js';
import { buildPersonalExport, fileSafe } from '../personal.js';
import type { AppSettings } from '../settings.js';
import type { ProjectRow, Store, User } from '../store/types.js';
import type { AppConfig } from '../app.js';
import type { Perm } from './admin.js';

export interface MoreDeps {
  r: Router; store: Store; cache: Cache; cfg: AppConfig; monitor: AdminMonitor; stats: () => ReturnType<Store['adminStats']>;
  now: () => number;
  json: <T>(c: Ctx) => Promise<T>;
  needAdmin: (c: Ctx, perm?: Perm) => Promise<User>;
  audit: (c: Ctx, action: string, target: string | null, detail?: unknown) => Promise<void>;
  settings: () => Promise<AppSettings>;
  publicUser: (u: User) => Record<string, unknown>;
  mailer: Mailer;
  appOrigin: (c: Ctx) => string;
  notifyUsers: (ids: string[]) => void;
  rateLimit: (key: string, max: number, windowSec: number) => Promise<void>;
  isGuestEmail: (email: string) => boolean;
  /** the project with live edits compacted into it */
  fresh: (p: ProjectRow) => Promise<ProjectRow>;
  instances: () => Promise<InstanceBeat[]>;
  dbKind?: string;
  invalidate?: (p: ProjectRow) => Promise<void>;
  accessChanged?: (ids: string[], roomLocked?: boolean) => void;
}

export function registerAdminMore(d: MoreDeps) {
  const { r, store, cache, cfg, now, json, needAdmin, audit, settings, mailer, appOrigin, notifyUsers, rateLimit, isGuestEmail, fresh } = d;

  /* ------------------------------------------------------------ servers & live rooms */
  const instances = sharedSample(d.instances, 3000);
  const instanceData = d.monitor.register('instances', 3000, async () => {
    const list = await instances();
    return { instances: list.map(({ rooms, ...x }) => ({ ...x, rooms: rooms.length, editors: rooms.reduce((n, room) => n + room.tabs, 0) })) };
  });
  r.get('/api/admin/instances', async (c) => { await needAdmin(c); return instanceData(); });
  // A bounded, short-lived directory cache avoids reading the same people on each room sample.
  const directory = new Map<string, { at: number; user: { name: string; email: string } | null }>();
  const roomData = d.monitor.register('rooms', 3000, async () => {
    const names = new Map<string, { name: string; email: string } | null>();
    const who = async (id: string) => {
      if (!names.has(id)) {
        const hit = directory.get(id);
        if (hit && now() - hit.at < 30000) names.set(id, hit.user);
        else { const u = await store.getUserById(id); const user = u ? { name: u.name, email: u.email } : null; names.set(id, user); if (directory.size >= 2000) directory.clear(); directory.set(id, { at: now(), user }); }
      }
      return names.get(id);
    };
    const rooms = [];
    for (const inst of await instances()) {
      for (const room of inst.rooms) {
        const people = [];
        for (const p of room.people.slice(0, 50)) { const u = await who(p.userId); people.push({ ...p, name: u?.name ?? '?', email: u?.email ?? '' }); }
        rooms.push({ ...room, people, instance: { id: inst.id, host: inst.host } });
      }
    }
    rooms.sort((a, b) => b.tabs - a.tabs || a.name.localeCompare(b.name));
    return { rooms, lockedRooms: await store.listLockedRooms() };
  });
  r.get('/api/admin/rooms', async (c) => { await needAdmin(c); return roomData(); });
  const roomAction = (action: 'save' | 'close') => async (c: Ctx) => {
    await needAdmin(c, action === 'save' ? 'users' : 'admin');
    const p = await store.getProject(c.params.id);
    if (!p) throw new HttpError(404, 'Project not found');
    // here at once (the answer then says the truth), elsewhere through the bus
    if (cfg.collab?.hasRoom(p.id)) { if (action === 'save') await cfg.collab.flush(p.id); else cfg.collab.dropProject(p.id); }
    await cache.publish('roomctl', JSON.stringify({ projectId: p.id, action }));
    await audit(c, action === 'save' ? 'room.save' : 'room.close', p.name, { project: p.id });
    return { ok: true };
  };
  r.post('/api/admin/rooms/:id/save', roomAction('save'));
  r.post('/api/admin/rooms/:id/close', roomAction('close'));
  r.post('/api/admin/rooms/:id/lock', async c => {
    await needAdmin(c, 'admin');
    const p = await store.getProject(c.params.id);
    if (!p) throw new HttpError(404, 'Project not found');
    const b = await json<{ locked?: boolean }>(c);
    if (typeof b.locked !== 'boolean') throw new HttpError(422, 'locked must be a boolean');
    if (!await store.setRoomLocked(p.id, b.locked)) throw new HttpError(404, 'Project not found');
    // Close live writers immediately; durable lock applies to new joins and REST saves.
    d.accessChanged?.([p.id], b.locked);
    await d.invalidate?.(p);
    await audit(c, b.locked ? 'room.lock' : 'room.unlock', p.name, { project: p.id });
    d.monitor.refreshSoon('rooms');
    return { ok: true, locked: b.locked };
  });

  /* ------------------------------------------------------------ storage */
  // One catalog snapshot per process/minute, shared by summary, legacy API and lazy pages.
  // A stable snapshot token prevents paging through a reordered list after refresh.
  const catalog = sharedSample(async () => {
    const tables = (await store.dbTableSizes()).slice().sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
    return { tables, revision: newId('tables_'), bytes: tables.reduce((n, x) => n + x.bytes, 0) };
  }, 60000);
  const storage = d.monitor.register('storage', 60000, async () => {
    const [stats, db] = await Promise.all([d.stats(), catalog()]);
    return { stats, tableCount: db.tables.length, tableBytes: db.bytes };
  });
  r.get('/api/admin/storage/summary', async (c) => { await needAdmin(c); return storage(); });
  // Keep existing callers compatible; the monitoring UI no longer uses this full-list endpoint.
  r.get('/api/admin/storage', async (c) => { await needAdmin(c); const [stats, db] = await Promise.all([d.stats(), catalog()]); return { stats, tables: db.tables }; });
  r.get('/api/admin/storage/tables', async (c) => {
    await needAdmin(c);
    const integer = (v: string | null, fallback: number, max: number) => {
      const n = v === null || v.trim() === '' ? fallback : Number(v);
      return Number.isSafeInteger(n) && n >= 0 ? Math.min(n, max) : fallback;
    };
    const limit = Math.max(1, integer(c.query.get('limit'), 10, 100));
    const offset = integer(c.query.get('offset'), 0, Number.MAX_SAFE_INTEGER);
    const db = await catalog();
    const revision = c.query.get('revision');
    const start = revision && revision !== db.revision ? 0 : offset;
    const rows = db.tables.slice(start, start + limit);
    return { rows, total: db.tables.length, offset: start, revision: db.revision, nextOffset: start + rows.length < db.tables.length ? start + rows.length : null };
  });
  /* ------------------------------------------------------------ sign-in attempts */
  const signins = async (hours: number) => {
    const since = now() - hours * 3600e3;
    const [accounts, addresses, ok] = await Promise.all([
      store.auditGroup({ action: 'auth.login_failed', since, by: 'target', limit: 20 }),
      store.auditGroup({ action: 'auth.login_failed', since, by: 'ip', limit: 20 }),
      store.auditGroup({ action: 'auth.login', since, by: 'target', limit: 1000 }),
    ]);
    return { hours, since, failedByAccount: accounts, failedByAddress: addresses, failed: accounts.reduce((n, x) => n + x.n, 0), signedIn: ok.reduce((n, x) => n + x.n, 0), people: ok.length };
  };

  const signins24 = d.monitor.register('signins', 15000, () => signins(24));
  r.get('/api/admin/signins', async (c) => { await needAdmin(c); const hours = Math.max(1, Math.min(24 * 30, Number(c.query.get('hours')) || 24)); return hours === 24 ? signins24() : signins(hours); });

  /* ------------------------------------------------------------ look at a project */
  /** The project as its owner sees it right now, read-only, for helping someone ("my diagram looks
   *  wrong"). Every look is in the audit log. */
  r.get('/api/admin/projects/:id/content', async (c) => {
    await needAdmin(c, 'users');
    const row = await store.getProject(c.params.id);
    if (!row) throw new HttpError(404, 'Project not found');
    const p = await fresh(row);
    const owner = await store.getUserById(p.ownerId);
    await audit(c, 'project.admin_view', p.name, { project: p.id, owner: owner?.email ?? null });
    return { id: p.id, name: p.name, data: p.data, version: p.version, updatedAt: p.updatedAt, deletedAt: p.deletedAt, owner: owner ? { id: owner.id, name: owner.name, email: owner.email } : null };
  });

  /* ------------------------------------------------------------ a person's data */
  r.get('/api/admin/users/:id/export', async (c) => {
    const me = await needAdmin(c, 'admin');
    const u = await store.getUserById(c.params.id);
    if (!u) throw new HttpError(404, 'No such user');
    await cfg.collab?.flushAll();
    const out = await buildPersonalExport(store, u.id, now(), { appName: (await settings()).branding.appName, requestedBy: me.email });
    await audit(c, 'user.export', u.email, { projects: out?.projects.length ?? 0 });
    return new Reply(200, JSON.stringify(out, null, 1), { 'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="personal-data-${fileSafe(u.email)}-${new Date(now()).toISOString().slice(0, 10)}.json"` });
  });

  /* ------------------------------------------------------------ messages to many people */
  type Audience = 'all' | 'group' | 'staff' | 'active';
  const audienceOf = async (b: { audience?: string; groupId?: string; activeDays?: number }) => {
    const aud = (['all', 'group', 'staff', 'active'] as const).includes(b.audience as Audience) ? b.audience as Audience : 'all';
    let list = (await store.adminDirectory()).filter((u) => !u.disabled && !isGuestEmail(u.email));
    if (aud === 'group') {
      if (!b.groupId) throw new HttpError(422, 'Pick a group');
      const ids = new Set((await store.groupMembers(b.groupId)).map((m) => m.userId));
      list = list.filter((u) => ids.has(u.id));
    } else if (aud === 'staff') {
      const env = new Set((d.cfg.adminEmails ?? []).map((e) => e.toLowerCase()));
      list = list.filter((u) => u.role !== 'user' || env.has(u.email.toLowerCase()));
    } else if (aud === 'active') {
      const days = Math.max(1, Math.min(365, Number(b.activeDays) || 30));
      list = list.filter((u) => (u.lastSeenAt ?? 0) >= now() - days * 86400e3);
    }
    return { aud, list };
  };
  r.post('/api/admin/broadcast', async (c) => {
    const me = await needAdmin(c, 'admin');
    const b = await json<{ subject?: string; message?: string; audience?: string; groupId?: string; activeDays?: number; email?: boolean; inApp?: boolean; link?: string; dryRun?: boolean }>(c);
    const { aud, list } = await audienceOf(b);
    const email = b.email === true, inApp = b.inApp !== false;
    if (b.dryRun) return { people: list.length, mail: mailer.kind, sample: list.slice(0, 5).map((u) => u.name) };
    const subject = String(b.subject ?? '').trim().slice(0, 140), message = String(b.message ?? '').trim().slice(0, 4000);
    if (!subject) throw new HttpError(422, 'Write a subject', { field: 'subject' });
    if (!message) throw new HttpError(422, 'Write a message', { field: 'message' });
    if (!email && !inApp) throw new HttpError(422, 'Send it in the app, by e-mail, or both');
    if (!list.length) throw new HttpError(422, 'Nobody matches — pick other people');
    const link = typeof b.link === 'string' && /^https?:\/\/[^\s<>"']{3,}$/.test(b.link.trim()) ? b.link.trim().slice(0, 300) : '';
    await rateLimit('broadcast:' + me.id, 10, 3600);
    const id = newId('bc_'), at = now();
    if (inApp) {
      const data = { subject, text: message, from: me.name, fromId: me.id, link, broadcast: id };
      for (let i = 0; i < list.length; i += 500) await store.addNotifications(list.slice(i, i + 500).map((u) => ({ id: newId('nt_'), userId: u.id, kind: 'broadcast', data, createdAt: at, readAt: null })));
      notifyUsers(list.map((u) => u.id));
    }
    if (email) {
      // in the background, one after the other: a mail server does not like a burst of thousands
      const app = (await settings()).branding.appName || 'Iso Draw Studio', origin = appOrigin(c);
      const body = `${message}\n\n${link ? link + '\n\n' : ''}— ${me.name}, ${app}\n${origin}/`;
      void (async () => {
        let sent = 0, failed = 0;
        for (const u of list) {
          try { await mailer.send(u.email, `[${app}] ${subject}`, body); sent++; } catch { failed++; }
          await new Promise((res) => setTimeout(res, 120));
        }
        await store.addAudit({ at: now(), actorId: me.id, actorEmail: me.email, action: 'broadcast.mail_done', target: subject, detail: { broadcast: id, sent, failed }, ip: null }).catch(() => undefined);
      })();
    }
    await audit(c, 'broadcast.send', subject, { broadcast: id, audience: aud, ...(aud === 'group' ? { group: b.groupId } : {}), people: list.length, inApp, email });
    return { ok: true, people: list.length, emailing: email ? list.length : 0, mail: mailer.kind };
  });
}
