/** v1.20 admin operations: projects, share links, people, devices, view-as, AI limits, settings
 *  history, audit CSV, health, maintenance and the test email. */
import assert from 'node:assert/strict';
import { createServer, type AddressInfo, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp, defaultConfig } from '../src/app.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';
import { PostgresStore } from '../src/store/postgres.js';
import type { Store } from '../src/store/types.js';
import pg from 'pg';

// against PostgreSQL when TEST_DATABASE_URL is set (a scratch database), else in memory
const pgAdmin = process.env.TEST_DATABASE_URL, dbName = 'isodraw_ops_' + Date.now().toString(36);
let clock = Date.parse('2026-12-03T09:00:00Z');
let store: Store = new MemoryStore();
const cache = new MemoryCache();
let app: Server, fakeAi: Server, base = '', aiModel = '';

before(async () => {
  if (pgAdmin) {
    const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); await c.query(`CREATE DATABASE ${dbName}`); await c.end();
    const u = new URL(pgAdmin); u.pathname = '/' + dbName;
    store = new PostgresStore(u.toString()); await store.migrate();
  }
  fakeAi = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    aiModel = JSON.parse(body).model;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: 'flowchart LR\n  a --> b' } }], usage: { prompt_tokens: 120, completion_tokens: 30 } }));
  });
  await new Promise<void>((r) => fakeAi.listen(0, '127.0.0.1', r));
  app = createServer(createApp(store, cache, defaultConfig({ adminEmails: ['root@ops.vn'], now: () => clock,
    ai: { provider: 'openai', apiKey: 'k', baseUrl: `http://127.0.0.1:${(fakeAi.address() as AddressInfo).port}` } })));
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((r) => app.close(() => r())); await new Promise<void>((r) => fakeAi.close(() => r()));
  if (pgAdmin) { await store.close(); const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); await c.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`); await c.end(); }
});

function session(ua = 'test-agent') {
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', 'User-Agent': ua, ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* csv */ } // eslint-disable-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: json, text, headers: res.headers };
  };
  return Object.assign(call, { cookie: () => cookie });
}
const doc = (n: string) => ({ name: n, pages: [{ id: 'p1', name: 'P', nodes: [], edges: [], layers: [] }] });
const admin = session('Admin browser');
let alice = '', bob = '';

describe('admin operations', () => {
  before(async () => {
    await admin('POST', '/api/auth/register', { email: 'root@ops.vn', password: 'secret123', name: 'Root' });
  });

  it('creates and invites people; the invite link sets their password', async () => {
    const r = await admin('POST', '/api/admin/users', { email: 'Alice@ops.vn', name: 'Alice', invite: true });
    assert.equal(r.status, 201); assert.match(r.body.link, /\?reset=/); assert.equal(r.body.mailed, false); // console mailer: the link comes back
    alice = r.body.user.id;
    const token = new URL(r.body.link).searchParams.get('reset');
    const a = session();
    assert.equal((await a('POST', '/api/auth/reset', { token, password: 'alice-pass1' })).status, 200);
    assert.equal((await a('GET', '/api/auth/me')).body.user.email, 'alice@ops.vn');
    // a direct account with a password; duplicates are refused
    const d = await admin('POST', '/api/admin/users', { email: 'bob@ops.vn', name: 'Bob', password: 'bob-pass12', invite: false });
    assert.equal(d.status, 201); bob = d.body.user.id;
    assert.equal((await admin('POST', '/api/admin/users', { email: 'bob@ops.vn' })).status, 409);
  });

  it('imports a CSV list into groups and runs bulk actions', async () => {
    const r = await admin('POST', '/api/admin/users/import', { rows: [{ email: 'c1@ops.vn', name: 'C One', group: 'LOS' }, { email: 'c2@ops.vn', group: 'LOS' }, { email: 'bob@ops.vn', group: 'LOS' }, { email: 'bad' }], createGroups: true });
    assert.deepEqual(r.body.results.map((x: { status: string }) => x.status), ['invited', 'invited', 'exists', 'error']);
    const groups = (await admin('GET', '/api/admin/groups')).body.groups;
    const los = groups.find((g: { name: string }) => g.name === 'LOS');
    assert.equal(los.members, 3);
    const c1 = (await store.getUserByEmail('c1@ops.vn'))!.id, c2 = (await store.getUserByEmail('c2@ops.vn'))!.id;
    assert.equal((await admin('POST', '/api/admin/users/bulk', { ids: [c1, c2], action: 'lock' })).body.done, 2);
    assert.equal((await store.getUserById(c1))!.disabled, true);
    await admin('POST', '/api/admin/users/bulk', { ids: [c1, c2], action: 'unlock' });
    assert.equal((await admin('POST', '/api/admin/users/bulk', { ids: [c1], action: 'removeFromGroup', groupId: los.id })).body.done, 1);
  });

  it('lists a person’s devices and ends one of them', async () => {
    const phone = session('Phone Safari'), laptop = session('Laptop Chrome');
    await phone('POST', '/api/auth/login', { email: 'bob@ops.vn', password: 'bob-pass12' });
    await laptop('POST', '/api/auth/login', { email: 'bob@ops.vn', password: 'bob-pass12' });
    const list = (await admin('GET', `/api/admin/users/${bob}/sessions`)).body.sessions;
    assert.equal(list.length, 2);
    const ph = list.find((s: { userAgent: string }) => s.userAgent === 'Phone Safari');
    assert.ok(ph.ip && ph.createdAt && ph.id.length === 16);
    assert.equal((await phone('GET', '/api/projects')).status, 200); // cached now
    assert.equal((await admin('DELETE', `/api/admin/users/${bob}/sessions/${ph.id}`)).status, 200);
    assert.equal((await phone('GET', '/api/projects')).status, 401);
    assert.equal((await laptop('GET', '/api/projects')).status, 200);
    await admin('POST', `/api/admin/users/${bob}/sessions/end-all`);
    assert.equal((await laptop('GET', '/api/projects')).status, 401);
  });

  it('sees every project, transfers, trashes, restores and purges', async () => {
    const a = session(); await a('POST', '/api/auth/login', { email: 'alice@ops.vn', password: 'alice-pass1' });
    await a('POST', '/api/projects', { id: 'ops-p1', name: 'Loan flow', data: doc('Loan flow') });
    await a('POST', '/api/projects', { id: 'ops-p2', name: 'Core banking', data: doc('Core banking') });
    const all = (await admin('GET', '/api/admin/projects?q=loan')).body;
    assert.equal(all.total, 1); assert.equal(all.rows[0].ownerEmail, 'alice@ops.vn'); assert.ok(all.rows[0].bytes > 0);
    // transfer to Bob, Alice stays as an editor
    assert.equal((await admin('POST', '/api/admin/projects/ops-p1/transfer', { toUserId: bob, keepOldAs: 'edit' })).status, 200);
    assert.equal((await store.getProject('ops-p1'))!.ownerId, bob);
    assert.equal(await store.getMemberRole('ops-p1', alice), 'edit');
    assert.equal((await a('GET', '/api/projects')).body.projects.find((p: { id: string }) => p.id === 'ops-p1').role, 'edit');
    // trash → restore → trash → purge
    await admin('POST', '/api/admin/projects/ops-p2/trash');
    assert.equal((await admin('GET', '/api/admin/projects?trash=1')).body.total, 1);
    await admin('POST', '/api/admin/projects/ops-p2/restore');
    assert.equal((await admin('DELETE', '/api/admin/projects/ops-p2')).status, 409);
    await admin('POST', '/api/admin/projects/ops-p2/trash');
    assert.equal((await admin('DELETE', '/api/admin/projects/ops-p2')).status, 200);
    assert.equal(await store.getProject('ops-p2'), null);
  });

  it('lists share links and revokes expired ones; deleting a person can hand their projects over', async () => {
    const leaver = (await admin('POST', '/api/admin/users', { email: 'leaver@ops.vn', password: 'leave-pass1', invite: false })).body.user.id;
    const l = session(); await l('POST', '/api/auth/login', { email: 'leaver@ops.vn', password: 'leave-pass1' });
    await l('POST', '/api/projects', { id: 'ops-p3', name: 'Handover', data: doc('Handover') });
    await store.setUserFlags(leaver, { verifiedAt: clock });
    const s1 = await l('POST', '/api/projects/ops-p3/shares', { role: 'view' });
    assert.equal(s1.status, 201);
    await l('POST', '/api/projects/ops-p3/shares', { role: 'view', expiresInDays: 1 });
    let shares = (await admin('GET', '/api/admin/shares?q=handover')).body;
    assert.equal(shares.total, 2); assert.match(shares.rows[0].url, /\?share=/);
    clock += 2 * 86400e3; // one link expires
    assert.equal((await admin('GET', '/api/admin/shares?expired=1')).body.total, 1);
    assert.equal((await admin('POST', '/api/admin/shares/revoke', { expired: true })).body.revoked, 1);
    shares = (await admin('GET', '/api/admin/shares?q=handover')).body;
    assert.equal(shares.total, 1);
    // delete the leaver, projects (and the remaining link) go to Bob
    assert.equal((await admin('DELETE', `/api/admin/users/${leaver}?transferTo=${bob}`)).body.transferred, 1);
    assert.equal((await store.getProject('ops-p3'))!.ownerId, bob);
    assert.equal((await admin('GET', '/api/admin/shares?q=handover')).body.total, 1);
  });

  it('view as user: effective switches, limits and usage', async () => {
    const s = structuredClone((await admin('GET', '/api/admin/settings')).body.settings);
    s.features.collaboration.comments = false; s.ai.perMonth = 1; s.ai.model = 'gpt-test';
    await admin('PUT', '/api/admin/settings', { settings: s });
    const e = (await admin('GET', `/api/admin/users/${alice}/effective`)).body;
    assert.equal(e.features.comments, false); assert.equal(e.limits.aiPerMonth, 1);
    assert.equal(e.usage.projects, 0); assert.ok(Array.isArray(e.groups));
  });

  it('AI: the admin’s model, a monthly cap per person and token usage', async () => {
    const a = session(); await a('POST', '/api/auth/login', { email: 'alice@ops.vn', password: 'alice-pass1' });
    assert.equal((await a('POST', '/api/ai/diagram', { prompt: 'user calls api' })).status, 200);
    assert.equal(aiModel, 'gpt-test');
    const second = await a('POST', '/api/ai/diagram', { prompt: 'again please' });
    assert.equal(second.status, 429); assert.equal(second.body.code, 'ai_quota');
    // a personal cap above the global one
    await admin('PUT', `/api/admin/users/${alice}/settings`, { overrides: { features: {}, limits: { aiPerMonth: 5 } } });
    assert.equal((await a('POST', '/api/ai/diagram', { prompt: 'third time' })).status, 200);
    const ai = (await admin('GET', '/api/admin/ai')).body;
    assert.equal(ai.summary[0].email, 'alice@ops.vn'); assert.equal(ai.summary[0].requests, 2); assert.equal(ai.summary[0].inputTokens, 240);
    assert.equal(ai.recent[0].model, 'gpt-test');
  });

  it('settings history: every save kept, any version restored', async () => {
    const h = (await admin('GET', '/api/admin/settings/history')).body.history;
    assert.ok(h.length >= 2); // the state before the first change, then the change
    const first = h[h.length - 1];
    const entry = (await admin('GET', `/api/admin/settings/history/${first.id}`)).body.entry;
    assert.equal(entry.data.features.collaboration.comments, true);
    assert.equal((await admin('POST', `/api/admin/settings/history/${first.id}/restore`)).status, 200);
    assert.equal((await admin('GET', '/api/admin/settings')).body.settings.features.collaboration.comments, true);
    assert.equal((await admin('GET', '/api/admin/settings/history')).body.history.length, h.length + 1);
  });

  it('audit: date filter and CSV export', async () => {
    const all = (await admin('GET', '/api/admin/audit?limit=500')).body.entries;
    assert.ok(all.some((e: { action: string }) => e.action === 'project.transfer'));
    const none = (await admin('GET', `/api/admin/audit?from=${clock + 86400e3}`)).body.entries;
    assert.equal(none.length, 0);
    const csv = await admin('GET', '/api/admin/audit.csv?action=project.');
    assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type')!, /text\/csv/);
    assert.match(csv.text, /time \(UTC\),actor,action/); assert.match(csv.text, /project\.transfer/);
  });

  it('health: database, cache, activity, errors', async () => {
    const h = (await admin('GET', '/api/admin/health')).body;
    assert.equal(h.db.ok, true); assert.equal(h.cache.kind, 'memory'); assert.equal(h.mail, 'console');
    assert.ok(h.activity.activeUsers.d30 >= 2); assert.ok(Array.isArray(h.clientErrors));
    const u = session(); await u('POST', '/api/auth/login', { email: 'alice@ops.vn', password: 'alice-pass1' });
    assert.equal((await u('GET', '/api/admin/health')).status, 403);
  });

  it('maintenance: people can look but not change; admins still can', async () => {
    const a = session(); await a('POST', '/api/auth/login', { email: 'alice@ops.vn', password: 'alice-pass1' });
    const s = structuredClone((await admin('GET', '/api/admin/settings')).body.settings);
    s.maintenance = { enabled: true, message: 'Nâng cấp hệ thống 22h–23h', startsAt: clock + 3600e3, endsAt: 0 };
    await admin('PUT', '/api/admin/settings', { settings: s });
    // scheduled: not active yet, the clients get the time for the countdown
    let cfg = (await a('GET', '/api/config')).body;
    assert.equal(cfg.maintenance.active, false); assert.equal(cfg.maintenance.startsAt, clock + 3600e3);
    assert.equal((await a('POST', '/api/projects', { id: 'ops-m1', name: 'Before', data: doc('x') })).status, 201);
    clock += 2 * 3600e3;
    // the config carries Date.now()-based "active"; the gate itself uses the server clock
    const w = await a('POST', '/api/projects', { id: 'ops-m2', name: 'During', data: doc('x') });
    assert.equal(w.status, 503); assert.equal(w.body.code, 'maintenance'); assert.match(w.body.error, /Nâng cấp/);
    assert.equal((await a('GET', '/api/projects')).status, 200);
    assert.equal((await a('POST', '/api/auth/logout')).status, 200);
    assert.equal((await admin('POST', '/api/projects', { id: 'ops-m3', name: 'Admin', data: doc('x') })).status, 201);
    s.maintenance.enabled = false;
    await admin('PUT', '/api/admin/settings', { settings: s });
    cfg = (await a('GET', '/api/config')).body;
    assert.equal(cfg.maintenance.enabled, false);
  });

  it('sends a test email (console mailer reports itself)', async () => {
    const r = await admin('POST', '/api/admin/mail/test', {});
    assert.equal(r.body.ok, true); assert.equal(r.body.kind, 'console');
    assert.equal((await admin('POST', '/api/admin/mail/test', { to: 'nope' })).status, 422);
  });
});
