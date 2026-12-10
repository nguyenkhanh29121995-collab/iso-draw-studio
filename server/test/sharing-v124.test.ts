/** v1.24 sharing inside the organisation: team projects (a project that belongs to a group), people
 *  and whole groups with view / edit / manage, per-page edit locks (REST saves, version restores and
 *  live co-editing), and the admin's switches and rules for all of it. Runs in memory, and against
 *  PostgreSQL when TEST_DATABASE_URL is set (scratch databases are created and dropped). */
import assert from 'node:assert/strict';
import { createServer, type AddressInfo } from 'node:http';
import { after, before, describe, it } from 'node:test';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import pg from 'pg';
import * as sync from 'y-protocols/sync';
import * as Y from 'yjs';
import { WebSocket } from 'ws';
import { changedLockedPages, effectiveRole, keepLockedPages, lockedPagesFor, mayEditPage, restoreLockedPages, scopeOf } from '../src/access.js';
import { createApp, defaultConfig } from '../src/app.js';
import { MemoryCache } from '../src/cache/memory.js';
import { FrameAssembler, splitFrame } from '../src/chunks.js';
import { createCollab } from '../src/collab.js';
import { attachPresence } from '../src/presence.js';
import { MemoryStore } from '../src/store/memory.js';
import { PostgresStore } from '../src/store/postgres.js';
import type { AccessFacts, PageLockRow, Store } from '../src/store/types.js';
import { applyJsonToY, YJsonView, type Json } from '../src/ymodel.js';

const pgAdmin = process.env.TEST_DATABASE_URL;
const stamp = Date.now().toString(36);
const made: string[] = [];
async function freshStore(tag: string): Promise<Store> {
  if (!pgAdmin) return new MemoryStore();
  const name = `isodraw_v124_${tag}_${stamp}`;
  const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); await c.query(`CREATE DATABASE ${name}`); await c.end();
  made.push(name);
  const u = new URL(pgAdmin); u.pathname = '/' + name;
  const s = new PostgresStore(u.toString()); await s.migrate();
  return s;
}
const stores: Store[] = [];
after(async () => {
  for (const s of stores) await s.close().catch(() => undefined);
  if (pgAdmin && made.length) { const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); for (const n of made) await c.query(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`); await c.end(); }
});

const clock = Date.parse('2026-12-04T09:00:00Z');
async function server(store: Store) {
  const http = createServer(createApp(store, new MemoryCache(), defaultConfig({ adminEmails: ['root@s.vn'], now: () => clock })));
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const session = () => {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const text = await res.text();
      let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ } // eslint-disable-line @typescript-eslint/no-explicit-any
      return { status: res.status, body: json, headers: res.headers };
    };
  };
  return { http, base, session, close: () => new Promise<void>((r) => http.close(() => r())) };
}
type Call = ReturnType<Awaited<ReturnType<typeof server>>['session']>;

const page = (id: string, name: string, nodes: unknown[] = []) => ({ id, name, nodes, edges: [], layers: [] });
const doc = (p1 = 'Page 1', p2 = 'Page 2') => ({ schemaVersion: 5, id: 'd', name: 'D', pages: [page('p1', p1), page('p2', p2)] });
const names = (d: { pages: { name: string }[] }) => d.pages.map((p) => p.name);

/* ------------------------------------------------------------------ the rules themselves */
describe('v1.24 access rules', () => {
  const none: AccessFacts = { memberRole: null, groupRoles: [], ownerGroup: null };
  it('the strongest of owner, team, person and groups; Manage acts as edit when switched off', () => {
    const team = { ownerId: 'o', groupId: 'g', groupRole: 'view' as const };
    assert.equal(effectiveRole(team, 'o', none), 'owner');
    assert.equal(effectiveRole(team, 'x', none), null);
    assert.equal(effectiveRole(team, undefined, none), null);
    assert.equal(effectiveRole(team, 'x', { ...none, ownerGroup: { manager: false } }), 'view');
    assert.equal(effectiveRole({ ...team, groupRole: 'edit' }, 'x', { ...none, ownerGroup: { manager: false } }), 'edit');
    assert.equal(effectiveRole(team, 'x', { ...none, ownerGroup: { manager: true } }), 'owner', 'group managers own team projects');
    assert.equal(effectiveRole(team, 'x', { memberRole: 'edit', groupRoles: ['view'], ownerGroup: { manager: false } }), 'edit');
    assert.equal(effectiveRole({ ownerId: 'o' }, 'x', { ...none, groupRoles: ['view', 'manage'] }), 'manage');
    assert.equal(effectiveRole({ ownerId: 'o' }, 'x', { ...none, memberRole: 'manage' }, false), 'edit');
    // a group the project no longer belongs to gives nothing
    assert.equal(effectiveRole({ ownerId: 'o', groupId: null }, 'x', { ...none, ownerGroup: { manager: true } }), null);
    assert.equal(scopeOf({ ...team, facts: none }, 'o'), 'team');
    assert.equal(scopeOf({ ownerId: 'o', facts: none }, 'o'), 'mine');
    assert.equal(scopeOf({ ...team, facts: { ...none, ownerGroup: { manager: false } } }, 'x'), 'team');
    assert.equal(scopeOf({ ownerId: 'o', facts: { ...none, memberRole: 'view' } }, 'x'), 'shared');
  });
  it('page locks: only the chosen people and groups (and owners, managers) change a locked page', () => {
    const lock = (pageId: string, userIds: string[], groupIds: string[] = []): PageLockRow => ({ projectId: 'p', pageId, userIds, groupIds, updatedBy: null, updatedAt: 0 });
    const locks = [lock('a', ['u1']), lock('b', [], ['g1']), lock('c', [])];
    assert.deepEqual(lockedPagesFor(locks, 'u1', new Set(), 'edit'), ['b', 'c']);
    assert.deepEqual(lockedPagesFor(locks, 'u2', new Set(['g1']), 'edit'), ['a', 'c']);
    assert.deepEqual(lockedPagesFor(locks, 'u2', new Set(), 'manage'), []);
    assert.deepEqual(lockedPagesFor(locks, 'u2', new Set(), 'owner'), []);
    assert.deepEqual(lockedPagesFor(locks, 'u2', new Set(), 'view'), [], 'viewers change nothing anyway');
    assert.equal(mayEditPage(locks[2], 'u9', new Set(), 'manage'), true);

    const before = doc('A', 'B') as unknown as Json;
    const changed = { ...doc('A2', 'B2'), pages: [page('p2', 'B2'), page('p1', 'A2'), page('p3', 'New')] } as unknown as Json;
    assert.deepEqual(changedLockedPages(before, changed, ['p2']), ['p2']);
    assert.deepEqual(changedLockedPages(before, changed, new Set(['p9'])), []);
    // the viewport is not an edit
    const panned = { ...doc('A', 'B'), pages: [page('p1', 'A'), { ...page('p2', 'B'), viewport: { x: 5, y: 9, zoom: 2 } }] } as unknown as Json;
    assert.deepEqual(changedLockedPages(before, panned, ['p2']), []);
    // undo: locked page back, the rest (and the new order) stays
    const restored = restoreLockedPages(before, changed, new Set(['p2'])) as unknown as ReturnType<typeof doc>;
    assert.deepEqual(names(restored), ['B', 'A2', 'New']);
    assert.equal(restoreLockedPages(before, changed, new Set(['p9'])), null);
    // a removed locked page comes back at its old place
    const removed = { ...doc(), pages: [page('p1', 'A2')] } as unknown as Json;
    assert.deepEqual(names(restoreLockedPages(before, removed, new Set(['p2'])) as unknown as ReturnType<typeof doc>), ['A2', 'B']);
    assert.deepEqual(names(keepLockedPages(before, removed, new Set(['p2'])) as unknown as ReturnType<typeof doc>), ['A2', 'B']);
    assert.equal(keepLockedPages(before, removed, new Set(['p9'])), removed, 'nothing locked changed: the incoming document as it is');
  });
});

/* ------------------------------------------------------------------ through the API */
describe(`v1.24 sharing through the API (${pgAdmin ? 'PostgreSQL' : 'memory'})`, () => {
  let srv: Awaited<ReturnType<typeof server>>;
  let root: Call, olga: Call, ann: Call, bob: Call, eve: Call, cat: Call, dan: Call, frank: Call;
  const id: Record<string, string> = {};
  let sales = '', ops = '';
  const DEFAULT_RULES = { shareUsers: true, shareUserEdit: true, shareGroups: true, projectManagers: true, groupProjects: true, pageLocks: true, editorsShare: false, shareLinks: true, shareEditLinks: true };
  const rules = async (flags: Record<string, boolean> = {}, sharing: Record<string, string> = {}) => {
    const s = (await root('GET', '/api/admin/settings')).body.settings;
    Object.assign(s.features.collaboration, DEFAULT_RULES, flags);
    s.sharing = { scope: 'anyone', teamCreators: 'members', teamDefaultRole: 'edit', ...sharing };
    const r = await root('PUT', '/api/admin/settings', { settings: s });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  const setMembers = async (gid: string, members: [string, boolean][]) =>
    assert.equal((await root('PUT', `/api/admin/groups/${gid}`, { members: members.map(([u, m]) => ({ userId: id[u], isManager: m })) })).status, 200);
  const list = async (who: Call) => (await who('GET', '/api/projects')).body.projects as { id: string; role: string; scope: string; groupName: string | null }[];
  const save = async (who: Call, pid: string, data: unknown) => {
    const cur = await who('GET', '/api/projects/' + pid);
    return who('PUT', '/api/projects/' + pid, { name: cur.body.name, data, baseVersion: cur.body.version });
  };

  before(async () => {
    const store = await freshStore('api'); stores.push(store);
    srv = await server(store);
    const people: [string, string][] = [['root', 'Root'], ['olga', 'Olga'], ['ann', 'Ann'], ['bob', 'Bob'], ['eve', 'Eve'], ['cat', 'Cat'], ['dan', 'Dan'], ['frank', 'Frank']];
    const calls: Call[] = [];
    for (const [key, name] of people) {
      const s = srv.session();
      const r = await s('POST', '/api/auth/register', { email: `${key}@s.vn`, password: 'secret-123', name });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      id[key] = r.body.user.id; calls.push(s);
    }
    [root, olga, ann, bob, eve, cat, dan, frank] = calls;
    sales = (await root('POST', '/api/admin/groups', { name: 'Sales' })).body.group.id;
    ops = (await root('POST', '/api/admin/groups', { name: 'Ops' })).body.group.id;
    await setMembers(sales, [['ann', true], ['olga', false], ['bob', false], ['eve', false]]);
    await setMembers(ops, [['cat', false]]);
  });
  after(() => srv.close());

  it('team projects: the group gets the project role, its managers own it, it outlives its creator', async () => {
    const mine = await bob('GET', '/api/me/groups');
    assert.deepEqual(mine.body.groups.map((g: { name: string; canMakeTeam: boolean }) => [g.name, g.canMakeTeam]), [['Sales', true]]);
    const made = await bob('POST', '/api/projects', { id: 'team-1', name: 'Quy trình bán hàng', data: doc(), groupId: sales, groupRole: 'view' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.groupName, 'Sales');
    // not a member of that group: no
    assert.equal((await cat('POST', '/api/projects', { id: 'team-x', name: 'X', data: doc(), groupId: sales })).status, 403);
    // members see it under "team" with the group's role; the group's manager owns it
    assert.deepEqual((await list(eve)).filter((p) => p.id === 'team-1').map((p) => [p.role, p.scope, p.groupName]), [['view', 'team', 'Sales']]);
    assert.deepEqual((await list(ann)).filter((p) => p.id === 'team-1').map((p) => [p.role, p.scope]), [['owner', 'team']]);
    assert.equal((await dan('GET', '/api/projects/team-1')).status, 404);
    assert.equal((await save(eve, 'team-1', doc('Eve was here'))).status, 403);
    // the manager makes the group editors
    const role = await ann('PUT', '/api/projects/team-1/team', { groupId: sales, role: 'edit' });
    assert.equal(role.status, 200, JSON.stringify(role.body));
    assert.equal(role.body.team.role, 'edit');
    assert.equal((await save(eve, 'team-1', doc('Eve was here'))).status, 200);
    // a member is not the owner: moving it out of the group or into the trash is the owner's / managers' job
    assert.equal((await eve('PUT', '/api/projects/team-1/team', { groupId: null })).status, 403);
    assert.equal((await eve('DELETE', '/api/projects/team-1')).status, 403);

    // the admin's rule: only group managers make team projects
    await rules({}, { teamCreators: 'managers' });
    assert.equal((await eve('POST', '/api/projects', { id: 'team-2', name: 'T2', data: doc(), groupId: sales })).status, 403);
    assert.equal((await eve('GET', '/api/me/groups')).body.groups[0].canMakeTeam, false);
    const t2 = await ann('POST', '/api/projects', { id: 'team-2', name: 'T2', data: doc(), groupId: sales });
    assert.equal(t2.status, 201);
    assert.equal((await list(eve)).find((p) => p.id === 'team-2')?.role, 'edit', 'the default role for new team projects');
    // team projects switched off: no new ones (existing ones keep working)
    await rules({ groupProjects: false });
    assert.equal((await ann('POST', '/api/projects', { id: 'team-3', name: 'T3', data: doc(), groupId: sales })).status, 403);
    assert.equal((await eve('GET', '/api/projects/team-1')).status, 200);
    await rules();

    // someone leaves the group: the project leaves their list at once
    await setMembers(sales, [['ann', true], ['olga', false], ['bob', false]]);
    assert.equal((await eve('GET', '/api/projects/team-1')).status, 404);
    assert.equal((await list(eve)).some((p) => p.id === 'team-1'), false);
    await setMembers(sales, [['ann', true], ['olga', false], ['bob', false], ['eve', false]]);
    assert.equal((await list(eve)).find((p) => p.id === 'team-1')?.role, 'edit');

    // the creator's account is deleted: the project stays with the team, a manager becomes its owner
    const del = await root('DELETE', '/api/admin/users/' + id.bob);
    assert.equal(del.status, 200); assert.equal(del.body.teamProjects, 1);
    const kept = await ann('GET', '/api/projects/team-1');
    assert.equal(kept.status, 200); assert.equal(kept.body.ownerId, id.ann); assert.equal(kept.body.groupId, sales);
    assert.deepEqual(names(kept.body.data), ['Eve was here', 'Page 2']);
    assert.equal((await eve('GET', '/api/projects/team-1')).status, 200);

    // the manager trashes and restores it
    assert.equal((await ann('DELETE', '/api/projects/team-1')).status, 200);
    assert.equal((await eve('GET', '/api/projects/team-1')).status, 410);
    assert.equal((await ann('POST', '/api/projects/team-1/restore')).status, 200);

    // moved out of the group: the manager keeps it as a personal project, the members lose it
    const out = await ann('PUT', '/api/projects/team-1/team', { groupId: null });
    assert.equal(out.status, 200); assert.equal(out.body.team, null);
    assert.equal((await eve('GET', '/api/projects/team-1')).status, 404);
    assert.deepEqual((await list(ann)).filter((p) => p.id === 'team-1').map((p) => [p.role, p.scope]), [['owner', 'mine']]);
    // and back into it
    assert.equal((await ann('PUT', '/api/projects/team-1/team', { groupId: sales, role: 'view' })).status, 200);
    assert.equal((await list(eve)).find((p) => p.id === 'team-1')?.role, 'view');
    // the audit trail names what happened
    const log = (await root('GET', '/api/admin/audit?limit=200')).body.entries as { action: string }[];
    for (const a of ['project.team_role', 'project.team_leave', 'project.team_set']) assert.ok(log.some((e) => e.action === a), a);
  });

  it('people and whole groups get view, edit or manage; managers share but do not delete', async () => {
    assert.equal((await olga('POST', '/api/projects', { id: 'olga-1', name: 'Kiến trúc', data: doc() })).status, 201);
    // a whole group as editors: its members can edit, people who join later too
    const g = await olga('POST', '/api/projects/olga-1/groups', { groupId: ops, role: 'edit' });
    assert.equal(g.status, 201, JSON.stringify(g.body)); assert.equal(g.body.group.members, 1);
    assert.deepEqual((await list(cat)).filter((p) => p.id === 'olga-1').map((p) => [p.role, p.scope]), [['edit', 'shared']]);
    assert.equal((await save(cat, 'olga-1', doc('Cat'))).status, 200);
    assert.equal((await dan('GET', '/api/projects/olga-1')).status, 404);
    await setMembers(ops, [['cat', false], ['dan', false]]);
    assert.equal((await dan('GET', '/api/projects/olga-1')).body.role, 'edit');
    // the group was told
    const bell = (await dan('GET', '/api/notifications')).body;
    assert.equal(bell.items.length, 0, 'joining a group later is not a share notice');
    assert.equal((await cat('GET', '/api/notifications')).body.items[0]?.kind, 'share');

    // a person with Manage: adds people, makes links, locks pages — does not delete
    const m = await olga('POST', '/api/projects/olga-1/members', { email: 'frank@s.vn', role: 'manage' });
    assert.equal(m.status, 201, JSON.stringify(m.body)); assert.equal(m.body.member.role, 'manage');
    assert.equal((await frank('GET', '/api/projects/olga-1')).body.role, 'manage');
    const acc = await frank('GET', '/api/projects/olga-1/access');
    assert.equal(acc.body.policy.manage, true); assert.equal(acc.body.policy.maxGrant, 'manage');
    assert.deepEqual(acc.body.groups.map((x: { name: string; role: string }) => [x.name, x.role]), [['Ops', 'edit']]);
    assert.equal((await frank('POST', '/api/projects/olga-1/members', { email: 'eve@s.vn', role: 'view' })).status, 201);
    assert.equal((await frank('POST', '/api/projects/olga-1/shares', { role: 'view' })).status, 201);
    assert.equal((await frank('PUT', '/api/projects/olga-1/locks/p2', { userIds: [id.cat] })).status, 200);
    assert.equal((await frank('DELETE', '/api/projects/olga-1/locks/p2')).status, 200);
    assert.equal((await frank('DELETE', '/api/projects/olga-1')).status, 403);
    assert.equal((await frank('PUT', '/api/projects/olga-1/team', { groupId: sales })).status, 403);
    // editors cannot share (until the admin lets them)
    assert.equal((await cat('POST', '/api/projects/olga-1/members', { email: 'ann@s.vn', role: 'view' })).status, 403);
    assert.equal((await cat('GET', '/api/projects/olga-1/access')).body.policy.people, false);
    // the admin switches the Manage role off: managers act as editors
    await rules({ projectManagers: false });
    assert.equal((await frank('GET', '/api/projects/olga-1')).body.role, 'edit');
    assert.equal((await frank('POST', '/api/projects/olga-1/members', { email: 'ann@s.vn', role: 'view' })).status, 403);
    assert.equal((await frank('POST', '/api/projects/olga-1/shares', { role: 'view' })).status, 403);
    assert.equal((await olga('POST', '/api/projects/olga-1/members', { email: 'ann@s.vn', role: 'manage' })).body.member.role, 'edit');
    await rules();
    // removing: the group, a person; leaving by yourself
    assert.equal((await olga('DELETE', `/api/projects/olga-1/groups/${ops}`)).status, 200);
    assert.equal((await cat('GET', '/api/projects/olga-1')).status, 404);
    assert.equal((await olga('DELETE', `/api/projects/olga-1/members/${id.ann}`)).status, 200);
    assert.equal((await ann('GET', '/api/projects/olga-1')).status, 404);
    assert.equal((await eve('DELETE', `/api/projects/olga-1/members/${id.frank}`)).status, 403, 'only managers remove others');
    assert.equal((await eve('DELETE', `/api/projects/olga-1/members/${id.eve}`)).status, 200);
    assert.equal((await eve('GET', '/api/projects/olga-1')).status, 404);
    // @mentions reach everyone who can open it (owner, people, groups, the team)
    assert.equal((await olga('POST', '/api/projects/olga-1/groups', { groupId: ops, role: 'view' })).status, 201);
    const who = (await olga('GET', '/api/projects/olga-1/people')).body.people.map((x: { name: string }) => x.name).sort();
    assert.deepEqual(who, ['Cat', 'Dan', 'Frank', 'Olga']);
    const log = (await root('GET', '/api/admin/audit?limit=200')).body.entries as { action: string }[];
    for (const a of ['project.share_group', 'project.unshare_group', 'project.share_user', 'project.leave', 'project.page_lock', 'project.page_unlock']) assert.ok(log.some((e) => e.action === a), a);
  });

  it("the admin's rules: separate switches for people, groups, edit; who may be added; editors who share", async () => {
    assert.equal((await olga('POST', '/api/projects', { id: 'olga-2', name: 'Rules', data: doc() })).status, 201);
    // people off: no new people (links still work)
    await rules({ shareUsers: false });
    assert.equal((await olga('POST', '/api/projects/olga-2/members', { email: 'dan@s.vn', role: 'view' })).status, 403);
    assert.equal((await olga('POST', '/api/projects/olga-2/shares', { role: 'view' })).status, 201);
    assert.equal((await olga('GET', '/api/projects/olga-2/access')).body.policy.people, false);
    // links off: people still work
    await rules({ shareLinks: false });
    assert.equal((await olga('POST', '/api/projects/olga-2/shares', { role: 'view' })).status, 403);
    assert.equal((await olga('POST', '/api/projects/olga-2/members', { email: 'dan@s.vn', role: 'view' })).status, 201);
    // edit off: people and groups only get view
    await rules({ shareUserEdit: false });
    assert.equal((await olga('POST', '/api/projects/olga-2/members', { email: 'frank@s.vn', role: 'edit' })).body.member.role, 'view');
    assert.equal((await olga('POST', '/api/projects/olga-2/groups', { groupId: ops, role: 'manage' })).body.group.role, 'view');
    assert.equal((await olga('GET', '/api/projects/olga-2/access')).body.policy.maxGrant, 'view');
    // groups off
    await rules({ shareGroups: false });
    assert.equal((await olga('POST', '/api/projects/olga-2/groups', { groupId: sales, role: 'view' })).status, 403);
    // only people who share a group with you (the admin is not limited)
    await rules({}, { scope: 'groups' });
    assert.equal((await olga('POST', '/api/projects/olga-2/members', { email: 'cat@s.vn', role: 'view' })).status, 403);
    assert.equal((await olga('POST', '/api/projects/olga-2/members', { email: 'eve@s.vn', role: 'view' })).status, 201);
    assert.equal((await olga('POST', '/api/projects/olga-2/groups', { groupId: ops, role: 'edit' })).status, 403);
    const targets = (await olga('GET', '/api/share-targets')).body;
    assert.equal(targets.scope, 'groups');
    assert.deepEqual(targets.people.map((x: { name: string }) => x.name), ['Ann', 'Eve']);
    assert.deepEqual(targets.groups.map((x: { name: string }) => x.name), ['Sales']);
    assert.equal((await root('POST', '/api/projects', { id: 'root-1', name: 'R', data: doc() })).status, 201);
    assert.equal((await root('POST', '/api/projects/root-1/members', { email: 'cat@s.vn', role: 'view' })).status, 201);
    // editors who may share: new people up to edit, never manage, and no changes to others
    await rules({ editorsShare: true });
    assert.equal((await olga('POST', '/api/projects/olga-2/members', { email: 'ann@s.vn', role: 'edit' })).status, 201);
    const byEditor = await ann('POST', '/api/projects/olga-2/members', { email: 'cat@s.vn', role: 'manage' });
    assert.equal(byEditor.status, 201, JSON.stringify(byEditor.body)); assert.equal(byEditor.body.member.role, 'edit');
    assert.equal((await ann('POST', '/api/projects/olga-2/members', { email: 'eve@s.vn', role: 'edit' })).status, 409, 'an editor cannot change someone who is already there');
    assert.equal((await ann('DELETE', `/api/projects/olga-2/members/${id.cat}`)).status, 403);
    assert.equal((await ann('POST', '/api/projects/olga-2/shares', { role: 'view' })).status, 403, 'links stay with the owner and managers');
    assert.equal((await ann('GET', '/api/projects/olga-2/access')).body.policy.editorsAdd, true);
    // per group: the admin turns "share with groups" off for Sales only
    assert.equal((await root('PUT', `/api/admin/groups/${sales}`, { overrides: { features: { shareGroups: false } } })).status, 200);
    assert.equal((await olga('POST', '/api/projects/olga-2/groups', { groupId: ops, role: 'view' })).status, 403);
    assert.equal((await root('POST', '/api/projects/root-1/groups', { groupId: ops, role: 'view' })).status, 201);
    assert.equal((await root('PUT', `/api/admin/groups/${sales}`, { overrides: { features: {} } })).status, 200);
    assert.equal((await olga('POST', '/api/projects/olga-2/groups', { groupId: ops, role: 'edit' })).status, 200, 'already there: its role changes');
    await rules();
    // rule "anyone": typing finds people outside my groups too (two letters at least), never a full list
    assert.deepEqual((await olga('GET', '/api/share-targets?q=ca')).body.people.map((x: { name: string }) => x.name), ['Cat']);
    assert.equal((await olga('GET', '/api/share-targets?q=c')).body.people.some((x: { name: string }) => x.name === 'Cat'), false);
    // the public config carries the rules for the dialogs
    const cfg = (await dan('GET', '/api/config')).body;
    assert.deepEqual(cfg.sharing, { scope: 'anyone', teamCreators: 'members', teamDefaultRole: 'edit' });
  });

  it('page locks: chosen people edit a page, other editors see it read-only — saves and restores keep it', async () => {
    assert.equal((await olga('POST', '/api/projects', { id: 'lock-1', name: 'Locks', data: doc('One', 'Two') })).status, 201);
    for (const e of ['dan@s.vn', 'frank@s.vn']) assert.equal((await olga('POST', '/api/projects/lock-1/members', { email: e, role: 'edit' })).status, 201);
    assert.equal((await save(olga, 'lock-1', doc('One v2', 'Two v2'))).status, 200);
    // only owners and managers lock; unknown pages are refused
    assert.equal((await dan('PUT', '/api/projects/lock-1/locks/p2', { userIds: [id.dan] })).status, 403);
    assert.equal((await olga('PUT', '/api/projects/lock-1/locks/nope', { userIds: [id.frank] })).status, 404);
    const set = await olga('PUT', '/api/projects/lock-1/locks/p2', { userIds: [id.frank, 'u_missing'] });
    assert.equal(set.status, 200); assert.deepEqual(set.body.lock.userIds, [id.frank]);
    assert.deepEqual((await dan('GET', '/api/projects/lock-1')).body.lockedPages, ['p2']);
    assert.deepEqual((await frank('GET', '/api/projects/lock-1')).body.lockedPages, []);
    assert.deepEqual((await olga('GET', '/api/projects/lock-1')).body.lockedPages, []);
    const view = (await dan('GET', '/api/projects/lock-1/access')).body;
    assert.deepEqual(view.locks.map((l: { pageId: string; canEdit: boolean; editors: string[] }) => [l.pageId, l.canEdit, l.editors]), [['p2', false, ['Frank']]]);
    // Dan's save that changes the locked page is refused; his own page goes through
    const no = await save(dan, 'lock-1', doc('One v2', 'Dan'));
    assert.equal(no.status, 403); assert.deepEqual(no.body.pages, ['p2']);
    assert.equal((await save(dan, 'lock-1', { ...doc('One v2'), pages: [page('p1', 'One v2')] })).status, 403, 'removing it is a change too');
    assert.equal((await save(dan, 'lock-1', doc('Dan', 'Two v2'))).status, 200);
    // the viewport of a locked page is not an edit
    const panned = { ...doc('Dan'), pages: [page('p1', 'Dan'), { ...page('p2', 'Two v2'), viewport: { x: 1, y: 2, zoom: 3 } }] };
    assert.equal((await save(dan, 'lock-1', panned)).status, 200);
    assert.equal((await save(frank, 'lock-1', doc('Dan', 'Frank'))).status, 200);
    // restoring an old version: Dan's pages go back, the locked one stays as it is
    const versions = (await dan('GET', '/api/projects/lock-1/versions')).body.versions as { id: string; label: string }[];
    const created = versions.find((v) => v.label === 'Created')!;
    const back = await dan('POST', `/api/projects/lock-1/versions/${created.id}/restore`);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.deepEqual(names((await olga('GET', '/api/projects/lock-1')).body.data), ['One', 'Frank']);
    // by group
    assert.equal((await olga('POST', '/api/projects/lock-1/members', { email: 'eve@s.vn', role: 'edit' })).status, 201);
    assert.equal((await olga('PUT', '/api/projects/lock-1/locks/p1', { groupIds: [sales] })).status, 200);
    assert.deepEqual((await eve('GET', '/api/projects/lock-1')).body.lockedPages, ['p2']);
    assert.deepEqual((await dan('GET', '/api/projects/lock-1')).body.lockedPages.sort(), ['p1', 'p2']);
    // the admin switches page locks off: nothing is enforced (the locks stay for later)
    await rules({ pageLocks: false });
    assert.deepEqual((await dan('GET', '/api/projects/lock-1')).body.lockedPages, []);
    assert.equal((await save(dan, 'lock-1', doc('One', 'Dan again'))).status, 200);
    assert.equal((await olga('PUT', '/api/projects/lock-1/locks/p1', { userIds: [] })).status, 403);
    await rules();
    assert.deepEqual((await dan('GET', '/api/projects/lock-1')).body.lockedPages.sort(), ['p1', 'p2']);
    // unlocked
    assert.equal((await olga('DELETE', '/api/projects/lock-1/locks/p2')).status, 200);
    assert.deepEqual((await dan('GET', '/api/projects/lock-1')).body.lockedPages, ['p1']);
  });

  it('a backup carries team projects, groups added and page locks; a restore brings them back', async () => {
    const dump = (await root('GET', '/api/admin/backup')).body;
    assert.equal(dump.projects.find((p: { id: string }) => p.id === 'team-1').groupId, sales);
    assert.ok(dump.projectGroups.some((x: { projectId: string; groupId: string }) => x.projectId === 'olga-2' && x.groupId === ops));
    assert.ok(dump.pageLocks.some((x: { projectId: string; pageId: string; groupIds: string[] }) => x.projectId === 'lock-1' && x.pageId === 'p1' && x.groupIds[0] === sales));
    assert.ok(dump.members.some((x: { projectId: string; role: string }) => x.projectId === 'olga-1' && x.role === 'manage'));
    const store2 = await freshStore('restore'); stores.push(store2);
    const two = await server(store2);
    try {
      const admin2 = two.session();
      assert.equal((await admin2('POST', '/api/auth/register', { email: 'root@s.vn', password: 'other-pass-1', name: 'R2' })).status, 201);
      const r = await admin2('POST', '/api/admin/backup/restore', { dump });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const eve2 = two.session(), frank2 = two.session(), dan2 = two.session();
      for (const [s, who] of [[eve2, 'eve'], [frank2, 'frank'], [dan2, 'dan']] as const) assert.equal((await s('POST', '/api/auth/login', { email: `${who}@s.vn`, password: 'secret-123' })).status, 200);
      assert.equal((await eve2('GET', '/api/projects/team-1')).body.role, 'view');
      // page 1 is locked to the Sales group: Eve is in it, Dan is not
      assert.deepEqual((await eve2('GET', '/api/projects/lock-1')).body.lockedPages, []);
      assert.deepEqual((await dan2('GET', '/api/projects/lock-1')).body.lockedPages, ['p1']);
      assert.equal((await frank2('GET', '/api/projects/olga-1')).body.role, 'manage');
    } finally { await two.close(); }
  });
});

/* ------------------------------------------------------------------ live co-editing */
type Block = { id: string; kind: string; type: string; text: { title: string }; style: { fill: string }; transform: { x: number; y: number } };
type Doc = { id: string; name: string; pages: { id: string; name: string; nodes: Block[]; edges: unknown[] }[] };
const block = (bid: string, x: number): Block => ({ id: bid, kind: 'shape', type: 'process', text: { title: bid }, style: { fill: '#ffffff' }, transform: { x, y: 0 } });
const until = async (cond: () => boolean, what: string, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('Timed out: ' + what); await new Promise((r) => setTimeout(r, 10)); }
};
const syncMsg = (write: (e: encoding.Encoder) => void) => { const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); write(e); return encoding.toUint8Array(e); };
class Editor {
  doc = new Y.Doc(); view = new YJsonView(this.doc);
  hello?: { collab: boolean; canEdit?: boolean; role?: string; lockedPages?: string[] };
  notices: string[] = []; synced = false; closed = false;
  pieces = new FrameAssembler();
  /** every value the node `n2` had in this browser */
  seen: number[] = [];
  constructor(readonly ws: WebSocket) {
    const out = (f: Uint8Array) => { for (const piece of splitFrame(f)) ws.send(piece); };
    this.doc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') out(syncMsg((e) => sync.writeUpdate(e, u))); });
    this.doc.on('afterTransaction', () => { const n = this.node('n2'); if (n) this.seen.push(n.transform.x); });
    ws.on('close', () => { this.closed = true; });
    ws.on('message', (raw, binary) => {
      if (!binary) {
        const m = JSON.parse(raw.toString());
        if (m.type === 'hello') { this.hello = m; if (m.collab) out(syncMsg((e) => sync.writeSyncStep1(e, this.doc))); }
        if (m.type === 'notice') this.notices.push(m.text);
        return;
      }
      const whole = this.pieces.push(new Uint8Array(raw as Buffer));
      if (!whole) return;
      const d = decoding.createDecoder(whole);
      decoding.readVarUint(d);
      const reply = encoding.createEncoder(); encoding.writeVarUint(reply, 0);
      const kind = sync.readSyncMessage(d, reply, this.doc, 'remote');
      if (encoding.length(reply) > 1) out(encoding.toUint8Array(reply));
      if (kind === sync.messageYjsSyncStep2) this.synced = true;
    });
  }
  get json() { return this.view.json() as unknown as Doc; }
  node(nid: string) { for (const p of this.json.pages ?? []) for (const n of p.nodes ?? []) if (n.id === nid) return n; return undefined; }
  edit(fn: (d: Doc) => Doc) { const prev = this.json; applyJsonToY(this.doc, prev as unknown as Json, fn(prev) as unknown as Json, 'local'); }
}
const move = (d: Doc, nid: string, x: number): Doc => ({ ...d, pages: d.pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => n.id === nid ? { ...n, transform: { ...n.transform, x } } : n) })) });
const xOf = (e: Editor, nid: string) => e.node(nid)?.transform.x;

it('live co-editing: a change to a locked page is undone for everyone at once, the chosen editor\'s goes through', async () => {
  const store = new MemoryStore();
  const cfg = defaultConfig({ collab: createCollab(store, { appendDelayMs: 20, idleMs: 60 }) });
  let notify: (pid: string, version: number) => void = () => undefined;
  const http = createServer(createApp(store, new MemoryCache(), cfg, (pid, version) => notify(pid, version)));
  notify = attachPresence(http, store, cfg).publish;
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const sockets: WebSocket[] = [];
  const connect = (cookie: string) => new Promise<Editor>((resolve, reject) => {
    const ws = new WebSocket(base.replace('http:', 'ws:') + '/api/projects/live-lock/presence?cv=2', { headers: { Cookie: cookie, Origin: base } });
    const ed = new Editor(ws); sockets.push(ws);
    ws.once('open', () => resolve(ed)); ws.once('error', reject);
  });
  const account = async (name: string) => {
    const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email: `${name.toLowerCase()}@live.vn`, password: 'password123' }) });
    const body = await r.json() as { user: { id: string } };
    return { cookie: r.headers.get('set-cookie')!.split(';')[0], id: body.user.id };
  };
  const call = (cookie: string, path: string, method = 'GET', body?: unknown) => fetch(base + path, { method, headers: { Cookie: cookie, 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    const alice = await account('Alice'), bob = await account('Bob'), carol = await account('Carol');
    const start: Doc = { id: 'live-lock', name: 'Live', pages: [{ id: 'pg1', name: 'One', nodes: [block('n1', 0)], edges: [] }, { id: 'pg2', name: 'Two', nodes: [block('n2', 0)], edges: [] }] };
    assert.equal((await call(alice.cookie, '/api/projects', 'POST', { id: 'live-lock', name: 'Live', data: start })).status, 201);
    for (const e of ['bob@live.vn', 'carol@live.vn']) assert.equal((await call(alice.cookie, '/api/projects/live-lock/members', 'POST', { email: e, role: 'edit' })).status, 201);
    assert.equal((await call(alice.cookie, '/api/projects/live-lock/locks/pg2', 'PUT', { userIds: [carol.id] })).status, 200);

    const a = await connect(alice.cookie), b = await connect(bob.cookie), c = await connect(carol.cookie);
    await until(() => a.synced && b.synced && c.synced && !!b.node('n2'), 'everyone synced');
    assert.deepEqual(b.hello?.lockedPages, ['pg2']);
    assert.deepEqual(c.hello?.lockedPages, []);
    assert.equal(b.hello?.role, 'edit');

    // Bob moves a block on the locked page: his browser gets the undo, nobody else ever sees the move
    b.edit((d) => move(d, 'n2', 999));
    await until(() => b.notices.length === 1 && xOf(b, 'n2') === 0, 'Bob gets the undo');
    assert.match(b.notices[0], /locked/);
    // his own page is his
    b.edit((d) => move(d, 'n1', 50));
    await until(() => xOf(a, 'n1') === 50 && xOf(c, 'n1') === 50, 'Bob\'s edit on his page reaches everyone');
    assert.equal(a.seen.includes(999), false, 'Alice never saw the locked change');
    assert.equal(c.seen.includes(999), false, 'Carol never saw the locked change');
    // removing the locked page is undone too
    b.edit((d) => ({ ...d, pages: d.pages.filter((p) => p.id !== 'pg2') }));
    await until(() => b.notices.length === 2 && b.json.pages.some((p) => p.id === 'pg2'), 'the page comes back for Bob');
    assert.deepEqual(a.json.pages.map((p) => p.id), ['pg1', 'pg2']);
    // Carol was chosen: her change goes through
    c.edit((d) => move(d, 'n2', 7));
    await until(() => xOf(a, 'n2') === 7 && xOf(b, 'n2') === 7, 'Carol\'s edit reaches everyone');
    // the owner unlocks the page: the project's sockets reconnect (and check again), Bob may now edit it
    assert.equal((await call(alice.cookie, '/api/projects/live-lock/locks/pg2', 'DELETE')).status, 200);
    await until(() => a.closed && b.closed && c.closed, 'the sockets are asked to reconnect');
    const a2 = await connect(alice.cookie), b2 = await connect(bob.cookie), c2 = await connect(carol.cookie);
    await until(() => a2.synced && b2.synced && c2.synced && !!b2.node('n2'), 'everyone back');
    assert.deepEqual(b2.hello?.lockedPages, []);
    b2.edit((d) => move(d, 'n2', 11));
    await until(() => xOf(a2, 'n2') === 11 && xOf(c2, 'n2') === 11, 'Bob\'s edit on the unlocked page');
    // someone taken off the project is disconnected at once, and cannot come back
    assert.equal((await call(alice.cookie, `/api/projects/live-lock/members/${carol.id}`, 'DELETE')).status, 200);
    await until(() => c2.closed, 'Carol is disconnected');
    const again = await connect(carol.cookie).then(() => null, (e: Error) => e);
    assert.ok(again instanceof Error, 'the socket is refused');
    // the room saved what happened
    const a3 = await connect(alice.cookie);
    await until(() => a3.synced && xOf(a3, 'n2') === 11 && xOf(a3, 'n1') === 50, 'the room kept the edits');
  } finally {
    for (const s of sockets) s.terminate();
    await new Promise<void>((r) => http.close(() => r()));
    await cfg.collab?.close();
  }
});
