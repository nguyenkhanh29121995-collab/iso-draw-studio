/** v1.24 — sharing inside the organisation: people and whole groups added to a project (view, edit,
 *  manage), team projects (a project that belongs to a group), per-page edit locks, and what the
 *  Share dialog may offer this person. The admin decides with the switches under Features →
 *  Sharing & collaboration (per group / per person too) and with the sharing rules (who can be
 *  added, who makes team projects); every check is made here, the dialog only mirrors it. */
import { newId } from '../auth.js';
import type { Cache } from '../cache/types.js';
import { HttpError, Reply, type Ctx, type Router } from '../http.js';
import type { Mailer } from '../mail.js';
import type { AppSettings } from '../settings.js';
import { atLeast, isGrant, lockedPagesFor, mayEditPage } from '../access.js';
import type { Grant, PageLockRow, ProjectRow, Role, Store, User } from '../store/types.js';

export interface SharingDeps {
  r: Router; store: Store; cache: Cache;
  now: () => number;
  json: <T>(c: Ctx) => Promise<T>;
  need: (c: Ctx) => string;
  access: (c: Ctx, min: Role) => Promise<{ p: ProjectRow; role: Role }>;
  flagsFor: (userId: string | undefined) => Promise<Record<string, boolean>>;
  flags: () => Promise<Record<string, boolean>>;
  settings: () => Promise<AppSettings>;
  audit: (c: Ctx, action: string, target: string | null, detail?: unknown) => Promise<void>;
  rateLimit: (key: string, max: number, windowSec: number) => Promise<void>;
  mailer: Mailer;
  appOrigin: (c: Ctx) => string;
  isGuestEmail: (email: string) => boolean;
  isAdminUser: (u: User) => boolean;
  featureOff: (msg: string) => HttpError;
  /** list caches + live sockets of everyone who can reach the project */
  invalidate: (p: { id: string; ownerId: string; groupId?: string | null }) => Promise<void>;
  /** access to these projects changed: open sockets reconnect (and re-check), open tabs re-read */
  accessChanged: (ids: string[]) => void;
  notifyUsers: (ids: string[]) => void;
  /** a person's role in a project, as everywhere else */
  roleOf: (p: ProjectRow, userId?: string) => Promise<Role | null>;
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_LIST = 200;

/** Before an account is deleted: its team projects stay with the team. Each goes to a manager of
 *  the group, else another member, else `fallback` (the admin deleting the account). */
export async function rescueTeamProjects(store: Store, userId: string, fallback: string | null): Promise<{ id: string; ownerId: string; groupId: string }[]> {
  const out: { id: string; ownerId: string; groupId: string }[] = [];
  for (const t of await store.teamProjectsOwnedBy(userId)) {
    const members = (await store.groupMembers(t.groupId)).filter((m) => m.userId !== userId && !m.email?.endsWith('@guest.invalid'));
    const heir = members.find((m) => m.isManager)?.userId ?? members[0]?.userId ?? (fallback !== userId ? fallback : null);
    if (!heir) continue;
    await store.transferProject(t.id, heir, null);
    out.push({ id: t.id, ownerId: heir, groupId: t.groupId });
  }
  return out;
}

/** Everyone who can open the project (owner, team, people, groups): @mentions, the lock dialog. */
export async function peopleWithAccess(store: Store, p: ProjectRow): Promise<{ userId: string; name: string; email: string; via: string }[]> {
  const out = new Map<string, { userId: string; name: string; email: string; via: string }>();
  const owner = await store.getUserById(p.ownerId);
  if (owner) out.set(owner.id, { userId: owner.id, name: owner.name, email: owner.email, via: 'owner' });
  if (p.groupId) for (const m of await store.groupMembers(p.groupId)) if (!out.has(m.userId)) out.set(m.userId, { userId: m.userId, name: m.name ?? '', email: m.email ?? '', via: 'team' });
  for (const m of await store.listMembers(p.id)) if (!out.has(m.userId)) out.set(m.userId, { userId: m.userId, name: m.name, email: m.email, via: 'member' });
  for (const g of await store.listProjectGroups(p.id)) for (const m of await store.groupMembers(g.groupId)) if (!out.has(m.userId)) out.set(m.userId, { userId: m.userId, name: m.name ?? '', email: m.email ?? '', via: 'group' });
  return [...out.values()].filter((x) => !x.email.endsWith('@guest.invalid'));
}

export function registerSharing(d: SharingDeps) {
  const { r, store, cache, now, json, need, access, flagsFor, settings, audit, rateLimit, mailer, isGuestEmail, isAdminUser, featureOff } = d;

  /** what this person may do with this project's access */
  const powers = async (uid: string, _p: ProjectRow, role: Role | null) => {
    const fl = await flagsFor(uid), st = await settings();
    const me = await store.getUserById(uid);
    const admin = !!me && isAdminUser(me);
    // the owner always manages; a "manage" grant counts while the admin keeps the Manage role on (for this person too)
    const manage = role === 'owner' || (role === 'manage' && fl.projectManagers !== false);
    const add = manage || (atLeast(role, 'edit') && fl.editorsShare === true);
    const maxGrant: Grant = !fl.shareUserEdit ? 'view' : manage && fl.projectManagers !== false ? 'manage' : 'edit';
    return { fl, st, admin, manage, add, maxGrant,
      policy: {
        people: add && fl.shareUsers !== false, groups: add && fl.shareGroups !== false, maxGrant, manage,
        links: manage && fl.shareLinks !== false, editLinks: fl.shareEditLinks !== false, invites: manage && fl.invites !== false && fl.shareLinks !== false,
        pageLocks: manage && fl.pageLocks !== false, team: fl.groupProjects !== false, scope: admin ? 'anyone' : st.sharing.scope,
        teamCreators: st.sharing.teamCreators, teamDefaultRole: st.sharing.teamDefaultRole, editorsAdd: !manage && add,
      } };
  };
  const myGroups = async (uid: string) => new Map((await store.groupsForUser(uid)).map((g) => [g.group.id, g]));
  /** a person this one may add: anyone here, or (rule "groups") someone who shares a group with them */
  const reachable = async (uid: string, target: string, admin: boolean) => {
    if (admin || (await settings()).sharing.scope === 'anyone') return true;
    const mine = await myGroups(uid);
    return (await store.groupsForUser(target)).some((g) => mine.has(g.group.id));
  };
  const capGrant = (want: unknown, pw: { maxGrant: Grant; manage: boolean }): Grant => {
    let g: Grant = isGrant(want) ? want : 'view';
    if (g === 'manage' && pw.maxGrant !== 'manage') g = 'edit';
    if (g === 'edit' && pw.maxGrant === 'view') g = 'view';
    if (!pw.manage && g === 'manage') g = 'edit';
    return g;
  };
  /** names for locks: people and groups, for the tabs and the banner */
  const lockView = async (locks: PageLockRow[], uid: string, role: Role | null) => {
    if (!locks.length) return [];
    const groups = new Set((await store.groupsForUser(uid)).map((g) => g.group.id));
    const names = new Map<string, string>();
    for (const l of locks) {
      for (const id of l.userIds) if (!names.has('u' + id)) names.set('u' + id, (await store.getUserById(id))?.name ?? '');
      for (const id of l.groupIds) if (!names.has('g' + id)) names.set('g' + id, (await store.getGroup(id))?.name ?? '');
    }
    return locks.map((l) => ({ pageId: l.pageId, userIds: l.userIds, groupIds: l.groupIds, canEdit: mayEditPage(l, uid, groups, role),
      editors: [...l.userIds.map((id) => names.get('u' + id)), ...l.groupIds.map((id) => names.get('g' + id))].filter((x): x is string => !!x) }));
  };
  /** the Share dialog's picture of the project (anyone who can open it sees who has access) */
  const accessView = async (c: Ctx, p: ProjectRow, role: Role) => {
    const uid = need(c);
    const pw = await powers(uid, p, role);
    const owner = await store.getUserById(p.ownerId);
    const team = p.groupId ? await store.getGroup(p.groupId) : null;
    const teamMembers = p.groupId ? await store.groupMembers(p.groupId) : [];
    const locksOn = (await d.flags()).pageLocks !== false;
    const locks = locksOn ? await store.listPageLocks(p.id) : [];
    const groupsOfMe = new Set((await store.groupsForUser(uid)).map((g) => g.group.id));
    return {
      role, roomLocked: await store.isRoomLocked(p.id), policy: pw.policy,
      owner: owner ? { userId: owner.id, name: owner.name, email: owner.email } : null,
      team: team ? { groupId: team.id, name: team.name, role: p.groupRole ?? 'edit', members: teamMembers.length, managers: teamMembers.filter((m) => m.isManager).map((m) => m.name ?? m.email ?? '') } : null,
      members: (await store.listMembers(p.id)).map((m) => ({ userId: m.userId, name: m.name, email: m.email, role: m.role })),
      groups: (await store.listProjectGroups(p.id)).map((g) => ({ groupId: g.groupId, name: g.name ?? '', role: g.role, members: g.members ?? 0 })),
      locks: await lockView(locks, uid, role),
      lockedPages: lockedPagesFor(locks, uid, groupsOfMe, role),
    };
  };

  r.get('/api/projects/:id/access', async (c) => {
    const { p, role } = await access(c, 'view');
    return accessView(c, p, role);
  });

  /* -------------------------------------------------------------- people */
  /** Add one person (an existing account) or change their role; editors may only add new people
   *  when the admin lets editors share. */
  r.post('/api/projects/:id/members', async (c) => {
    const uid = need(c);
    const { p, role } = await access(c, 'view');
    const pw = await powers(uid, p, role);
    if (!pw.add) throw new HttpError(403, 'Only the owner and the managers of this project can share it');
    if (pw.fl.shareUsers === false) throw featureOff('Sharing with people is disabled by the administrator');
    const b = await json<{ email?: string; userId?: string; role?: string }>(c);
    await rateLimit('member:' + uid, 60, 3600);
    let user: User | null = null;
    if (typeof b.userId === 'string' && b.userId) user = await store.getUserById(b.userId);
    else {
      const email = String(b.email ?? '').trim().toLowerCase();
      if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address', { field: 'email' });
      user = await store.getUserByEmail(email);
    }
    if (!user || user.disabled || isGuestEmail(user.email))
      throw new HttpError(404, 'No account with this email on this server — send them a share link instead', { field: 'email' });
    if (user.id === p.ownerId) throw new HttpError(400, 'That is the owner of this project', { field: 'email' });
    if (!(await reachable(uid, user.id, pw.admin))) throw new HttpError(403, 'Your administrator lets you share only with people in your groups', { field: 'email' });
    const grant = capGrant(b.role, pw);
    const before = await store.getMemberRole(p.id, user.id);
    if (!pw.manage && before) throw new HttpError(409, 'This person already has access — the owner or a manager can change it', { field: 'email' });
    await store.setMemberRole(p.id, user.id, grant, uid);
    await cache.del('list:' + user.id);
    d.accessChanged([p.id]);
    await audit(c, before ? 'project.share_role' : 'project.share_user', user.email, { project: p.id, name: p.name, role: grant, ...(before ? { was: before } : {}) });
    if (!before) {
      const sender = await store.getUserById(uid);
      const data = { projectId: p.id, projectName: p.name, from: sender?.name ?? '', role: grant };
      await store.addNotifications([{ id: newId('nt_'), userId: user.id, kind: 'share', data, createdAt: now(), readAt: null }]);
      d.notifyUsers([user.id]);
      if (mailer.kind === 'smtp') void mailer.send(user.email, `${sender?.name ?? 'Someone'} shared "${p.name}" with you`,
        `${sender?.name ?? 'Someone'} gave you ${grant} access to the diagram "${p.name}" in Iso Draw Studio.\n\nOpen it: ${d.appOrigin(c)}/?project=${encodeURIComponent(p.id)}\n`)
        .catch((e: Error) => console.error('[mail] share notice failed:', e.message));
    }
    return new Reply(before ? 200 : 201, { ok: true, member: { userId: user.id, name: user.name, email: user.email, role: grant } });
  });
  /** Remove a person (managers), or leave a project yourself */
  r.delete('/api/projects/:id/members/:uid', async (c) => {
    const uid = need(c);
    const self = c.params.uid === uid;
    const { p, role } = await access(c, 'view');
    if (!self && !(await powers(uid, p, role)).manage) throw new HttpError(403, 'Only the owner and the managers of this project can do this');
    const gone = await store.getUserById(c.params.uid);
    await store.removeMember(p.id, c.params.uid);
    await cache.del('list:' + c.params.uid);
    d.accessChanged([p.id]);
    await audit(c, self ? 'project.leave' : 'project.unshare_user', gone?.email ?? c.params.uid, { project: p.id, name: p.name });
    return { ok: true };
  });

  /* -------------------------------------------------------------- groups */
  r.post('/api/projects/:id/groups', async (c) => {
    const uid = need(c);
    const { p, role } = await access(c, 'view');
    const pw = await powers(uid, p, role);
    if (!pw.add) throw new HttpError(403, 'Only the owner and the managers of this project can share it');
    if (pw.fl.shareGroups === false) throw featureOff('Sharing with groups is disabled by the administrator');
    const b = await json<{ groupId?: string; role?: string }>(c);
    const g = typeof b.groupId === 'string' ? await store.getGroup(b.groupId) : null;
    if (!g) throw new HttpError(404, 'No such group', { field: 'groupId' });
    if (!pw.admin && pw.st.sharing.scope === 'groups' && !(await myGroups(uid)).has(g.id)) throw new HttpError(403, 'Your administrator lets you share only with your own groups', { field: 'groupId' });
    if (p.groupId === g.id) throw new HttpError(409, 'The project already belongs to this group', { field: 'groupId' });
    const grant = capGrant(b.role, pw);
    const existing = (await store.listProjectGroups(p.id)).find((x) => x.groupId === g.id);
    if (existing && !pw.manage) throw new HttpError(409, 'This group already has access — the owner or a manager can change it', { field: 'groupId' });
    await store.setProjectGroup({ projectId: p.id, groupId: g.id, role: grant, addedBy: uid, addedAt: now() });
    const members = await store.groupMembers(g.id);
    await cache.del(...members.map((m) => 'list:' + m.userId));
    d.accessChanged([p.id]);
    await audit(c, existing ? 'project.share_group_role' : 'project.share_group', g.name, { project: p.id, name: p.name, role: grant, members: members.length, ...(existing ? { was: existing.role } : {}) });
    if (!existing) {
      const sender = await store.getUserById(uid);
      const to = members.filter((m) => m.userId !== uid).slice(0, 500);
      const data = { projectId: p.id, projectName: p.name, from: sender?.name ?? '', role: grant, group: g.name };
      if (to.length) { await store.addNotifications(to.map((m) => ({ id: newId('nt_'), userId: m.userId, kind: 'share', data, createdAt: now(), readAt: null }))); d.notifyUsers(to.map((m) => m.userId)); }
    }
    return new Reply(existing ? 200 : 201, { ok: true, group: { groupId: g.id, name: g.name, role: grant, members: members.length } });
  });
  r.delete('/api/projects/:id/groups/:gid', async (c) => {
    const uid = need(c);
    const { p, role } = await access(c, 'view');
    if (!(await powers(uid, p, role)).manage) throw new HttpError(403, 'Only the owner and the managers of this project can do this');
    const g = await store.getGroup(c.params.gid);
    await store.removeProjectGroup(p.id, c.params.gid);
    await cache.del(...(await store.groupMembers(c.params.gid)).map((m) => 'list:' + m.userId));
    d.accessChanged([p.id]);
    await audit(c, 'project.unshare_group', g?.name ?? c.params.gid, { project: p.id, name: p.name });
    return { ok: true };
  });

  /* -------------------------------------------------------------- team projects */
  /** may this person make a project for this group (or move one into it)? */
  const teamAllowed = async (uid: string, groupId: string) => {
    const fl = await flagsFor(uid);
    if (fl.groupProjects === false) throw featureOff('Team projects are disabled by the administrator');
    const g = await store.getGroup(groupId);
    if (!g) throw new HttpError(404, 'No such group', { field: 'groupId' });
    const me = await store.getUserById(uid);
    if (me && isAdminUser(me)) return g;
    const mine = (await myGroups(uid)).get(groupId);
    if (!mine) throw new HttpError(403, 'You are not a member of this group', { field: 'groupId' });
    if ((await settings()).sharing.teamCreators === 'managers' && !mine.isManager) throw new HttpError(403, 'Only the managers of this group can make projects for it', { field: 'groupId' });
    return g;
  };
  /** Move a project into a group, out of it (the person moving it out becomes its owner), or change
   *  the role the group's members get. Owners — and the group's managers for a team project. */
  r.put('/api/projects/:id/team', async (c) => {
    const uid = need(c);
    const { p } = await access(c, 'owner');
    const b = await json<{ groupId?: string | null; role?: string }>(c);
    const st = await settings();
    const role: 'view' | 'edit' = b.role === 'view' ? 'view' : b.role === 'edit' ? 'edit' : (p.groupRole ?? st.sharing.teamDefaultRole);
    const before = p.groupId ?? null;
    const old = before ? await store.groupMembers(before) : [];
    if (!b.groupId) {
      if (!before) return accessView(c, p, 'owner');
      await store.setProjectTeam(p.id, null, 'edit', uid !== p.ownerId ? uid : undefined);
      await audit(c, 'project.team_leave', p.name, { project: p.id, group: (await store.getGroup(before))?.name ?? before, newOwner: uid !== p.ownerId ? uid : undefined });
    } else if (b.groupId === before) {
      await store.setProjectTeam(p.id, before, role);
      await audit(c, 'project.team_role', p.name, { project: p.id, role });
    } else {
      const g = await teamAllowed(uid, b.groupId);
      await store.removeProjectGroup(p.id, g.id); // it now belongs to the group: no separate grant
      await store.setProjectTeam(p.id, g.id, role);
      await audit(c, 'project.team_set', p.name, { project: p.id, group: g.name, role });
    }
    const now2 = await store.getProject(p.id);
    const fresh = now2 ?? p;
    const next = fresh.groupId ? await store.groupMembers(fresh.groupId) : [];
    await cache.del('proj:' + p.id, 'list:' + p.ownerId, 'list:' + fresh.ownerId, ...[...old, ...next].map((m) => 'list:' + m.userId));
    d.accessChanged([p.id]);
    return accessView(c, fresh, (await d.roleOf(fresh, uid)) ?? 'view');
  });

  /* -------------------------------------------------------------- page locks */
  const lockGuard = async (c: Ctx) => {
    const uid = need(c);
    const { p, role } = await access(c, 'view');
    const pw = await powers(uid, p, role);
    if (!pw.manage) throw new HttpError(403, 'Only the owner and the managers of this project can lock pages');
    if (pw.fl.pageLocks === false) throw featureOff('Page locks are disabled by the administrator');
    return { uid, p, role };
  };
  /** Lock a page to these people and groups (the owner and managers always keep editing it). */
  r.put('/api/projects/:id/locks/:pageId', async (c) => {
    const { uid, p } = await lockGuard(c);
    const pages = Array.isArray((p.data as { pages?: unknown })?.pages) ? (p.data as { pages: { id?: unknown; name?: unknown }[] }).pages : [];
    const page = pages.find((x) => x && x.id === c.params.pageId);
    if (!page && !(await store.listPageLocks(p.id)).some((l) => l.pageId === c.params.pageId)) throw new HttpError(404, 'No such page');
    const b = await json<{ userIds?: unknown; groupIds?: unknown }>(c);
    const ids = (v: unknown) => [...new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length <= 64) : [])].slice(0, MAX_LIST);
    const userIds: string[] = [], groupIds: string[] = [];
    for (const id of ids(b.userIds)) if (await store.getUserById(id)) userIds.push(id);
    for (const id of ids(b.groupIds)) if (await store.getGroup(id)) groupIds.push(id);
    await store.setPageLock({ projectId: p.id, pageId: c.params.pageId, userIds, groupIds, updatedBy: uid, updatedAt: now() });
    d.accessChanged([p.id]);
    await audit(c, 'project.page_lock', p.name, { project: p.id, page: typeof page?.name === 'string' ? page.name : c.params.pageId, people: userIds.length, groups: groupIds.length });
    return { ok: true, lock: { pageId: c.params.pageId, userIds, groupIds } };
  });
  r.delete('/api/projects/:id/locks/:pageId', async (c) => {
    const { p } = await lockGuard(c);
    await store.deletePageLock(p.id, c.params.pageId);
    d.accessChanged([p.id]);
    await audit(c, 'project.page_unlock', p.name, { project: p.id, page: c.params.pageId });
    return { ok: true };
  });

  /* -------------------------------------------------------------- pickers */
  /** my groups (the New project dialog: which groups I can make team projects for) */
  r.get('/api/me/groups', async (c) => {
    const uid = need(c);
    const fl = await flagsFor(uid), st = await settings();
    const me = await store.getUserById(uid);
    const admin = !!me && isAdminUser(me);
    const list = await store.groupsForUser(uid);
    return {
      teams: fl.groupProjects !== false, teamCreators: st.sharing.teamCreators, teamDefaultRole: st.sharing.teamDefaultRole,
      groups: list.map((g) => ({ id: g.group.id, name: g.group.name, manager: g.isManager,
        canMakeTeam: fl.groupProjects !== false && (admin || st.sharing.teamCreators === 'members' || g.isManager) })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
  /** people and groups to suggest in the Share dialog: who this person may add */
  r.get('/api/share-targets', async (c) => {
    const uid = need(c);
    await rateLimit('targets:' + uid, 300, 300);
    const q = String(c.query.get('q') ?? '').trim().toLowerCase().slice(0, 80);
    const me = await store.getUserById(uid);
    const admin = !!me && isAdminUser(me);
    const st = await settings();
    const mine = await store.groupsForUser(uid);
    // groups: mine (rule "groups"), or every group (rule "anyone" — names only)
    const groups = admin || st.sharing.scope === 'anyone' ? await store.listGroups() : mine.map((g) => g.group);
    const people = new Map<string, { userId: string; name: string; email: string }>();
    for (const g of mine) for (const m of await store.groupMembers(g.group.id)) if (m.userId !== uid && m.email && !m.email.endsWith('@guest.invalid')) people.set(m.userId, { userId: m.userId, name: m.name ?? '', email: m.email });
    // rule "anyone": a search (two letters or more) finds colleagues outside my groups too — never the whole list
    if ((admin || st.sharing.scope === 'anyone') && q.length >= 2) {
      const found = await store.adminUserPage({ q, status: 'active', sort: 'name', limit: 10, offset: 0, now: now(), inactiveDays: 36500 });
      for (const u of found.rows) if (u.id !== uid && !u.disabled && !isGuestEmail(u.email) && !people.has(u.id)) people.set(u.id, { userId: u.id, name: u.name, email: u.email });
    }
    const hit = (s: string) => !q || s.toLowerCase().includes(q);
    return {
      people: [...people.values()].filter((x) => hit(x.name) || hit(x.email)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 30),
      groups: groups.filter((g) => hit(g.name)).map((g) => ({ groupId: g.id, name: g.name, members: g.members ?? undefined })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 30),
      scope: admin ? 'anyone' : st.sharing.scope,
    };
  });

  return { accessView, teamAllowed, powers };
}
