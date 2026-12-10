/** Organisation templates & shape libraries (Admin → Templates & libraries) and notifications
 *  (@mentions in comments → the bell in the top bar, optionally an email).
 *
 *  Templates hold one page ({ page, assets }); libraries hold reusable items ({ items, assets }).
 *  Each asset is visible to every signed-in account, or only to the members of the user groups it is
 *  assigned to (admins always see everything). */
import { newId } from '../auth.js';
import { HttpError, type Ctx, type Router } from '../http.js';
import type { Mailer } from '../mail.js';
import { peopleWithAccess } from './sharing.js';
import type { NotificationRow, OrgAssetMeta, OrgAssetRow, ProjectRow, Role, Store } from '../store/types.js';

export interface OrgDeps {
  r: Router; store: Store;
  now: () => number;
  json: <T>(c: Ctx) => Promise<T>;
  need: (c: Ctx) => string;
  needAdmin: (c: Ctx) => Promise<{ id: string; email: string }>;
  isAdmin: (userId: string) => Promise<boolean>;
  access: (c: Ctx, min: Role) => Promise<{ p: ProjectRow; role: Role }>;
  audit: (c: Ctx, action: string, target: string | null, detail?: unknown) => Promise<void>;
  rateLimit: (key: string, max: number, windowSec: number) => Promise<void>;
  mailer: Mailer;
  appOrigin: (c: Ctx) => string;
  /** tell the user's open tabs to re-read their notifications (live, across instances) */
  notifyUsers: (ids: string[]) => void;
  /** tell every open tab that the list of organisation assets changed */
  orgChanged: () => void;
  maxAssetBytes: number;
}

const clean = (v: unknown, n: number) => typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n) : '';

export function registerOrgRoutes(d: OrgDeps) {
  const { r, store, now, json, need, needAdmin, isAdmin, access, audit, rateLimit, mailer, appOrigin, notifyUsers, orgChanged } = d;

  /* ------------------------------------------------------ organisation assets */
  const visibleTo = async (userId: string) => {
    const admin = await isAdmin(userId);
    const mine = new Set((await store.groupsForUser(userId)).map((g) => g.group.id));
    return (a: { groupIds: string[] }) => admin || !a.groupIds.length || a.groupIds.some((g) => mine.has(g));
  };
  const validData = (kind: 'template' | 'library', data: unknown) => {
    const bytes = JSON.stringify(data ?? null).length;
    if (bytes > d.maxAssetBytes) throw new HttpError(413, `Too large (${Math.round(bytes / 1e6)} MB; at most ${Math.round(d.maxAssetBytes / 1e6)} MB)`);
    const o = data as { page?: { nodes?: unknown; edges?: unknown }; items?: unknown; assets?: unknown } | null;
    if (kind === 'template' && !(o && o.page && Array.isArray(o.page.nodes) && Array.isArray(o.page.edges))) throw new HttpError(422, 'A template needs { page: { nodes, edges } }');
    if (kind === 'library' && !(o && Array.isArray(o.items) && o.items.length)) throw new HttpError(422, 'A library needs { items: [...] } with at least one item');
    if (o?.assets !== undefined && (typeof o.assets !== 'object' || Array.isArray(o.assets))) throw new HttpError(422, 'assets must be an object');
  };
  const groupIds = async (v: unknown) => {
    if (!Array.isArray(v)) return [];
    const known = new Set((await store.listGroups()).map((g) => g.id));
    return [...new Set(v.filter((x): x is string => typeof x === 'string' && known.has(x)))].slice(0, 100);
  };
  const metaOut = (m: OrgAssetMeta) => ({ id: m.id, kind: m.kind, name: m.name, description: m.description, updatedAt: m.updatedAt, bytes: m.bytes, items: m.items });

  /** What this account may use: metadata only (data comes per asset). */
  r.get('/api/org/assets', async (c) => {
    const uid = need(c);
    const ok = await visibleTo(uid);
    return { assets: (await store.listOrgAssets()).filter(ok).map(metaOut) };
  });
  r.get('/api/org/assets/:id', async (c) => {
    const uid = need(c);
    const a = await store.getOrgAsset(c.params.id);
    if (!a || !(await visibleTo(uid))(a)) throw new HttpError(404, 'Not found');
    return { id: a.id, kind: a.kind, name: a.name, description: a.description, data: a.data, updatedAt: a.updatedAt };
  });

  r.get('/api/admin/org-assets', async (c) => {
    await needAdmin(c);
    return { assets: (await store.listOrgAssets()).map((m) => ({ ...metaOut(m), groupIds: m.groupIds, createdAt: m.createdAt })) };
  });
  r.post('/api/admin/org-assets', async (c) => {
    const me = await needAdmin(c);
    const b = await json<{ kind?: unknown; name?: unknown; description?: unknown; data?: unknown; groupIds?: unknown }>(c);
    const kind = b.kind === 'template' || b.kind === 'library' ? b.kind : null;
    if (!kind) throw new HttpError(422, 'kind must be template or library');
    const name = clean(b.name, 80); if (!name) throw new HttpError(422, 'Name required');
    validData(kind, b.data);
    if ((await store.listOrgAssets()).length >= 500) throw new HttpError(422, 'At most 500 templates & libraries');
    const t = now();
    const row: OrgAssetRow = { id: newId('oa_'), kind, name, description: clean(b.description, 300), data: b.data, groupIds: await groupIds(b.groupIds), createdBy: me.id, createdAt: t, updatedAt: t };
    await store.saveOrgAsset(row);
    await audit(c, 'org.create', name, { kind, groups: row.groupIds.length });
    orgChanged();
    return { id: row.id };
  });
  r.put('/api/admin/org-assets/:id', async (c) => {
    await needAdmin(c);
    const a = await store.getOrgAsset(c.params.id);
    if (!a) throw new HttpError(404, 'Not found');
    const b = await json<{ name?: unknown; description?: unknown; data?: unknown; groupIds?: unknown }>(c);
    if (b.name !== undefined) { const n = clean(b.name, 80); if (!n) throw new HttpError(422, 'Name required'); a.name = n; }
    if (b.description !== undefined) a.description = clean(b.description, 300);
    if (b.data !== undefined) { validData(a.kind, b.data); a.data = b.data; }
    if (b.groupIds !== undefined) a.groupIds = await groupIds(b.groupIds);
    a.updatedAt = now();
    await store.saveOrgAsset(a);
    await audit(c, 'org.update', a.name, { groups: a.groupIds.length, data: b.data !== undefined });
    orgChanged();
    return { ok: true };
  });
  r.delete('/api/admin/org-assets/:id', async (c) => {
    await needAdmin(c);
    const a = await store.getOrgAsset(c.params.id);
    if (!a) throw new HttpError(404, 'Not found');
    await store.deleteOrgAsset(a.id);
    await audit(c, 'org.delete', a.name, { kind: a.kind });
    orgChanged();
    return { ok: true };
  });

  /* ------------------------------------------------------------- mentions */
  /** Everyone who can open the project: who can be @mentioned in its comments. */
  // v1.24: everyone who can open the project — owner, its team, people and groups added
  const people = (p: ProjectRow) => peopleWithAccess(store, p);
  r.get('/api/projects/:id/people', async (c) => {
    need(c);
    const { p } = await access(c, 'view');
    return { people: (await people(p)).map((x) => ({ id: x.userId, name: x.name, email: x.email })) };
  });
  r.post('/api/projects/:id/mentions', async (c) => {
    const uid = need(c);
    await rateLimit('mention:' + uid, 60, 600);
    const { p } = await access(c, 'view');
    const b = await json<{ userIds?: unknown; text?: unknown; commentId?: unknown; pageId?: unknown }>(c);
    const text = clean(b.text, 400);
    if (!text) throw new HttpError(422, 'text required');
    const can = new Map((await people(p)).map((x) => [x.userId, x]));
    const to = [...new Set(Array.isArray(b.userIds) ? b.userIds.filter((x): x is string => typeof x === 'string') : [])].filter((id) => id !== uid && can.has(id)).slice(0, 30);
    if (!to.length) return { notified: 0 };
    const me = await store.getUserById(uid);
    const t = now();
    const data = { projectId: p.id, projectName: p.name, commentId: clean(b.commentId, 80) || null, pageId: clean(b.pageId, 128) || null, from: me?.name ?? 'Someone', fromId: uid, text };
    const rows: NotificationRow[] = to.map((userId) => ({ id: newId('nt_'), userId, kind: 'mention', data, createdAt: t, readAt: null }));
    await store.addNotifications(rows);
    notifyUsers(to);
    // email too when the server can send mail (never blocks the answer)
    if (mailer.kind === 'smtp') {
      const link = `${appOrigin(c)}/?project=${encodeURIComponent(p.id)}${data.commentId ? '&comment=' + encodeURIComponent(data.commentId) : ''}`;
      for (const id of to) {
        const u = can.get(id); if (!u) continue;
        void mailer.send(u.email, `${data.from} mentioned you in “${p.name}”`, `${data.from} mentioned you in a comment on “${p.name}”:\n\n${text}\n\nOpen it: ${link}\n`).catch(() => undefined);
      }
    }
    return { notified: to.length };
  });

  /* -------------------------------------------------------- notifications */
  r.get('/api/notifications', async (c) => {
    const uid = need(c);
    const limit = Math.max(1, Math.min(100, Number(c.query.get('limit')) || 30));
    const [items, unread] = await Promise.all([store.listNotifications(uid, limit), store.unreadNotifications(uid)]);
    return { items: items.map((n) => ({ id: n.id, kind: n.kind, data: n.data, createdAt: n.createdAt, read: n.readAt != null })), unread };
  });
  r.post('/api/notifications/read', async (c) => {
    const uid = need(c);
    const b = await json<{ ids?: unknown }>(c);
    const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string').slice(0, 200) : null;
    await store.markNotificationsRead(uid, ids, now());
    return { unread: await store.unreadNotifications(uid) };
  });
}
