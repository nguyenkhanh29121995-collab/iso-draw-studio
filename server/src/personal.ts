/** v1.22 — everything the server holds about one person, as one JSON file: for a data-access request
 *  (Admin → Users → Manage → Download their data) or the person's own copy (Account → Download my
 *  data). Secrets stay out: no password hash, no two-factor secret, no session tokens. */
import type { Store } from './store/types.js';

export const PERSONAL_EXPORT_FORMAT = 'isodraw-personal-data';

export async function buildPersonalExport(store: Store, userId: string, now: number, o: { appName: string; requestedBy: string | null }) {
  const u = await store.getUserById(userId);
  if (!u) return null;
  const owned = [...await store.listProjects(u.id, false), ...await store.listProjects(u.id, true)].filter((p) => p.ownerId === u.id);
  const projects = [];
  for (const meta of owned.slice(0, 1000)) {
    const p = await store.getProject(meta.id);
    if (p) projects.push({ id: p.id, name: p.name, pages: p.pages, version: p.version, createdAt: iso(p.createdAt), updatedAt: iso(p.updatedAt), inTrashSince: p.deletedAt ? iso(p.deletedAt) : null, document: p.data });
  }
  const shared = (await store.listProjects(u.id, false)).filter((p) => p.ownerId !== u.id).map((p) => ({ id: p.id, name: p.name, owner: p.ownerName,
    access: p.facts.ownerGroup ? (p.facts.ownerGroup.manager ? 'manage' : p.groupRole) : (p.facts.memberRole ?? p.facts.groupRoles[0] ?? 'view'), team: p.groupName ?? null }));
  const links = (await store.adminListShares({ createdBy: u.id, limit: 5000, offset: 0, now })).rows
    .map((s) => ({ project: s.projectName, role: s.role, createdAt: iso(s.createdAt), expiresAt: s.expiresAt ? iso(s.expiresAt) : null }));
  // what the audit log says this person did, and what was done to their account
  const audit = (await store.listAudit({ limit: 5000, q: u.email })).filter((e) => e.actorId === u.id || e.actorEmail === u.email || e.target === u.email)
    .map((e) => ({ at: iso(e.at), action: e.action, by: e.actorEmail, target: e.target, ip: e.ip ?? null, detail: e.detail ?? null }));
  return {
    format: PERSONAL_EXPORT_FORMAT, version: 1, app: o.appName, exportedAt: iso(now), requestedBy: o.requestedBy,
    account: { id: u.id, email: u.email, name: u.name, createdAt: iso(u.createdAt), verifiedAt: u.verifiedAt ? iso(u.verifiedAt) : null,
      role: u.role ?? 'user', locked: !!u.disabled, twoFactor: !!u.totpEnabled },
    signInMethods: (await store.identitiesForUser(u.id)).map((x) => x.provider),
    groups: (await store.groupsForUser(u.id)).map((g) => ({ name: g.group.name, manager: g.isManager })),
    devices: (await store.listSessionsForUser(u.id)).map((s) => ({ signedInAt: iso(s.createdAt), lastActive: s.lastSeenAt ? iso(s.lastSeenAt) : null, expires: iso(s.expiresAt), ip: s.ip, browser: s.userAgent })),
    preferences: await store.getUserPrefs(u.id),
    adminOverrides: await store.getUserSettings(u.id),
    usage: await store.userUsage(u.id),
    projects, sharedWithThem: shared, shareLinksCreated: links,
    notifications: (await store.listNotifications(u.id, 1000)).map((n) => ({ at: iso(n.createdAt), kind: n.kind, read: !!n.readAt, data: n.data })),
    aiRequests: (await store.listAiUsageForUser(u.id, 2000)).map((a) => ({ at: iso(a.at), kind: a.kind, model: a.model, inputTokens: a.inputTokens, outputTokens: a.outputTokens, ok: a.ok })),
    activity: audit,
  };
}
const iso = (t: number) => new Date(t).toISOString();
/** "nguyen.van.a@bank.vn" → "nguyen.van.a-bank.vn" (safe in a file name) */
export const fileSafe = (s: string) => s.normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'person';
