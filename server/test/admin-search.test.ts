/** v1.36: the admin search boxes (people, projects, audit) find the same things in memory and in
 *  PostgreSQL — where they now go through one combined expression each (migration 017) — and take
 *  % and _ literally. Runs against PostgreSQL when TEST_DATABASE_URL is set. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { MemoryStore } from '../src/store/memory.js';
import { PostgresStore } from '../src/store/postgres.js';
import type { Store } from '../src/store/types.js';

const pgAdmin = process.env.TEST_DATABASE_URL, dbName = 'isodraw_search_' + Date.now().toString(36);
let store: Store = new MemoryStore();
const now = Date.parse('2026-12-08T10:00:00Z');

before(async () => {
  if (pgAdmin) {
    const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); await c.query(`CREATE DATABASE ${dbName}`); await c.end();
    const u = new URL(pgAdmin); u.pathname = '/' + dbName;
    store = new PostgresStore(u.toString()); await store.migrate();
  }
  const people = [['u1', 'lan.nguyen@ex.vn', 'Nguyễn Lan'], ['u2', 'minh_tran@ex.vn', 'Trần Minh'], ['u3', 'bao@ex.vn', 'Bảo 100%']];
  for (const [id, email, name] of people) await store.createUser({ id, email, name, passwordHash: 'x', createdAt: now });
  const projects = [['p1', 'u1', 'Kiến trúc API'], ['p2', 'u2', 'Sơ đồ mạng'], ['p3', 'u3', 'Luồng thanh toán']];
  for (const [id, ownerId, name] of projects) await store.createProject({ id, ownerId, name, data: { pages: [] }, pages: 1, version: 1, createdAt: now, updatedAt: now, updatedBy: ownerId, deletedAt: null });
  await store.addAudit({ at: now, actorId: 'u1', actorEmail: 'lan.nguyen@ex.vn', action: 'project.save', target: 'p1', detail: null, ip: null } as never);
  await store.addAudit({ at: now + 1, actorId: 'u2', actorEmail: 'minh_tran@ex.vn', action: 'project.share', target: 'p2', detail: null, ip: null } as never);
});
after(async () => {
  if (pgAdmin) { await store.close(); const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); await c.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`); await c.end(); }
});

const people = async (q: string) => (await store.adminUserPage({ q, limit: 50, offset: 0, now, inactiveDays: 90 })).rows.map((r) => r.id).sort();
const projects = async (q: string) => (await store.adminListProjects({ q, limit: 50, offset: 0 })).rows.map((r) => r.id).sort();
const audit = async (q: string) => (await store.listAudit({ q, limit: 50 })).map((r) => r.target).sort();

test('people: by name or email, any case', async () => {
  assert.deepEqual(await people('LAN'), ['u1']);
  assert.deepEqual(await people('ex.vn'), ['u1', 'u2', 'u3']);
  assert.deepEqual(await people('trần'), ['u2']);
});

test('% and _ are literal, not wildcards', async () => {
  assert.deepEqual(await people('_'), ['u2']);
  assert.deepEqual(await people('100%'), ['u3']);
  assert.deepEqual(await projects('_'), ['p2']);         // through the owner's email
  assert.deepEqual(await audit('_'), ['p2']);
});

test('projects: by name, by the owner\'s name or email, by exact id', async () => {
  assert.deepEqual(await projects('kiến trúc'), ['p1']);
  assert.deepEqual(await projects('Bảo'), ['p3']);
  assert.deepEqual(await projects('minh_tran@'), ['p2']);
  assert.deepEqual(await projects('p3'), ['p3']);
});

test('audit: by who or what', async () => {
  assert.deepEqual(await audit('lan.nguyen'), ['p1']);
  assert.deepEqual(await audit('p2'), ['p2']);
});

// v1.37: the share search looks each side up through its index; it still matches the project name and the owner's or
// creator's email (not their names), and % / _ stay literal
test('shares: by project name, owner or creator email', async () => {
  await store.createShare({ id: 's1', projectId: 'p1', token: 't1', role: 'view', createdBy: 'u2', expiresAt: null, createdAt: now });
  await store.createShare({ id: 's2', projectId: 'p3', token: 't2', role: 'edit', createdBy: 'u3', expiresAt: null, createdAt: now + 1 });
  const shares = async (q: string) => (await store.adminListShares({ q, limit: 50, offset: 0, now })).rows.map((r) => r.id).sort();
  assert.deepEqual(await shares('kiến'), ['s1']);
  assert.deepEqual(await shares('minh_tran'), ['s1']);     // creator's email
  assert.deepEqual(await shares('lan.nguyen'), ['s1']);    // owner's email
  assert.deepEqual(await shares('bao@'), ['s2']);
  assert.deepEqual(await shares('_'), ['s1']);
  assert.deepEqual(await shares('Trần'), []);              // a creator's name is not searched
});

test('memberships of only the given people', async () => {
  await store.saveGroup({ id: 'g1', name: 'LOS', data: {}, createdAt: now });
  await store.setGroupMembers('g1', [{ userId: 'u1', isManager: true }, { userId: 'u2', isManager: false }]);
  assert.deepEqual((await store.allMemberships(['u2', 'u3'])).map((m) => m.userId), ['u2']);
  assert.deepEqual((await store.allMemberships()).map((m) => m.userId).sort(), ['u1', 'u2']);
});

test('admin projects: ordered by change, size and name with or without the trash', async () => {
  const ids = async (sort: 'updated' | 'size' | 'name', trashed?: boolean) => (await store.adminListProjects({ sort, trashed, limit: 50, offset: 0 })).rows.map((r) => r.id);
  await store.createProject({ id: 'p4', ownerId: 'u1', name: 'a trashed one', data: { pages: [{ big: 'x'.repeat(5000) }] }, pages: 1, version: 1, createdAt: now, updatedAt: now + 10, updatedBy: 'u1', deletedAt: null });
  await store.setDeleted('p4', now + 20);
  assert.equal((await ids('updated'))[0], 'p4');
  assert.equal((await ids('size'))[0], 'p4');
  assert.equal((await ids('name'))[0], 'p4');
  assert.ok(!(await ids('updated', false)).includes('p4'));
  assert.deepEqual(await ids('updated', true), ['p4']);
  assert.equal((await store.adminListProjects({ trashed: false, limit: 50, offset: 0 })).total, 3);
});
