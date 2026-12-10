/** v1.22 admin: paged Users list with filters / sorting / CSV and honest storage numbers, a complete
 *  audit trail (sign-ins, failures, sharing, exports), forced password change, auditor / support roles,
 *  a read-only look at projects, API tokens, webhooks, SIEM forwarding, SCIM provisioning, branding
 *  pictures, broadcasts, personal-data exports, the storage warning and the server / room registry. */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createServer, type AddressInfo, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';
import { createApp, defaultConfig } from '../src/app.js';
import { blobKey } from '../src/blobs.js';
import { MemoryCache } from '../src/cache/memory.js';
import { parseFilter } from '../src/routes/scim.js';
import { MemoryStore } from '../src/store/memory.js';
import { PostgresStore } from '../src/store/postgres.js';
import type { Store } from '../src/store/types.js';

const pgAdmin = process.env.TEST_DATABASE_URL, dbName = 'isodraw_v122_' + Date.now().toString(36);
let clock = Date.parse('2026-12-03T09:00:00Z');
let store: Store = new MemoryStore();
const cache = new MemoryCache();
let app: Server, hookSrv: Server, base = '';
const hooks: { headers: Record<string, string | string[] | undefined>; body: string }[] = [];

before(async () => {
  if (pgAdmin) {
    const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); await c.query(`CREATE DATABASE ${dbName}`); await c.end();
    const u = new URL(pgAdmin); u.pathname = '/' + dbName;
    store = new PostgresStore(u.toString()); await store.migrate();
  }
  hookSrv = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    hooks.push({ headers: req.headers, body });
    res.statusCode = req.url === '/fail' ? 400 : 200; res.end('ok');
  });
  await new Promise<void>((r) => hookSrv.listen(0, '127.0.0.1', r));
  app = createServer(createApp(store, cache, defaultConfig({ adminEmails: ['root@v.vn'], now: () => clock })));
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((r) => app.close(() => r())); await new Promise<void>((r) => hookSrv.close(() => r()));
  if (pgAdmin) { await store.close(); const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); await c.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`); await c.end(); }
});

function session(ua = 'test-agent') {
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', 'User-Agent': ua, ...(cookie ? { Cookie: cookie } : {}), ...extra }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const buf = Buffer.from(await res.arrayBuffer()), text = buf.toString('utf8');
    let json: any = null; try { json = JSON.parse(text); } catch { /* csv, image */ } // eslint-disable-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: json, text, buf, headers: res.headers };
  };
  return Object.assign(call, { cookie: () => cookie });
}
/** a call with an API token: no cookie, no X-Requested-With */
const bearer = async (token: string, method: string, path: string, body?: unknown, ct = 'application/json') => {
  const res = await fetch(base + path, { method, headers: { Authorization: 'Bearer ' + token, ...(body !== undefined ? { 'Content-Type': ct } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* empty */ } // eslint-disable-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: json, headers: res.headers };
};
const doc = (n: string) => ({ name: n, pages: [{ id: 'p1', name: 'P', nodes: [], edges: [], layers: [] }] });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | Promise<T>, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) return v; await wait(25); }
}
const root = session('Root browser');
const ids: Record<string, string> = {};
async function settingsPatch(fn: (s: any) => void) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const s = (await root('GET', '/api/admin/settings')).body.settings; fn(s);
  const r = await root('PUT', '/api/admin/settings', { settings: s }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.settings;
}

describe('v1.22 admin', () => {
  before(async () => {
    await root('POST', '/api/auth/register', { email: 'root@v.vn', password: 'secret123', name: 'Root' });
    for (const [k, email, name] of [['ann', 'ann@v.vn', 'Ann'], ['bao', 'bao@v.vn', 'Bao'], ['cuc', 'cuc@v.vn', 'Cúc'], ['aud', 'aud@v.vn', 'Auditor'], ['sup', 'sup@v.vn', 'Support']]) {
      const r = await root('POST', '/api/admin/users', { email, name, password: 'pass-' + k + '-123', invite: false });
      assert.equal(r.status, 201); ids[k] = r.body.user.id;
    }
  });

  it('users list: one page at a time, filters with counts, sorting, last activity and CSV', async () => {
    clock += 60_000; // Ann is the most recent one to sign in
    const ann = session(); assert.equal((await ann('POST', '/api/auth/login', { email: 'ann@v.vn', password: 'pass-ann-123' })).status, 200);
    await root('POST', `/api/admin/users/${ids.cuc}/disable`, { disabled: true });
    const page = await root('GET', '/api/admin/users?limit=2&offset=0&sort=name');
    assert.equal(page.status, 200);
    assert.equal(page.body.users.length, 2); assert.equal(page.body.total, 6);
    assert.deepEqual(page.body.users.map((u: { name: string }) => u.name), ['Ann', 'Auditor']);
    const next = await root('GET', '/api/admin/users?limit=2&offset=2&sort=name');
    assert.deepEqual(next.body.users.map((u: { name: string }) => u.name), ['Bao', 'Cúc']);
    assert.equal(page.body.counts.locked, 1); assert.equal(page.body.counts.staff, 1); // root (ADMIN_EMAILS)
    assert.equal(page.body.counts.never, 4); // created by the admin, never signed in
    // v1.28: "accounts" = everyone but guest accounts (the Admin panel's default list)
    assert.equal(page.body.counts.accounts, page.body.counts.all - page.body.counts.guests);
    const accounts = await root('GET', '/api/admin/users?limit=50&status=accounts');
    assert.equal(accounts.status, 200);
    assert.equal(accounts.body.total, page.body.counts.accounts);
    assert.ok(accounts.body.users.every((u: { guest?: boolean; email: string }) => !u.email.endsWith('@guest.invalid')));
    const locked = await root('GET', '/api/admin/users?limit=50&status=locked');
    assert.deepEqual(locked.body.users.map((u: { email: string }) => u.email), ['cuc@v.vn']);
    const searched = await root('GET', '/api/admin/users?limit=50&q=BAO');
    assert.deepEqual(searched.body.users.map((u: { email: string }) => u.email), ['bao@v.vn']);
    const recent = await root('GET', '/api/admin/users?limit=1&sort=lastSeen');
    assert.equal(recent.body.users[0].email, 'ann@v.vn'); assert.ok(recent.body.users[0].lastSeenAt);
    // inactive: nobody has been away 90 days yet; then the clock moves on
    assert.equal((await root('GET', '/api/admin/users?limit=50&status=inactive')).body.total, 0);
    // the light list for pickers still has everyone
    assert.equal((await root('GET', '/api/admin/users')).body.users.length, 6);
    const csv = await root('GET', '/api/admin/users.csv?status=locked');
    assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type') ?? '', /text\/csv/);
    assert.match(csv.text, /cuc@v\.vn/); assert.doesNotMatch(csv.text, /ann@v\.vn/);
  });

  it('storage numbers include pictures (as the quota does) and the overview breaks them down', async () => {
    const bao = session(); await bao('POST', '/api/auth/login', { email: 'bao@v.vn', password: 'pass-bao-123' });
    const p = await bao('POST', '/api/projects', { data: doc('Bao 1'), name: 'Bao 1' }); assert.equal(p.status, 201); ids.baoProject = p.body.id;
    const dataUrl = 'data:image/png;base64,' + Buffer.alloc(3000, 7).toString('base64');
    assert.equal((await bao('PUT', '/api/blobs/' + blobKey(dataUrl), { dataUrl })).status, 201);
    const row = (await root('GET', '/api/admin/users?limit=50&q=bao')).body.users[0];
    assert.equal(row.projects, 1);
    assert.ok(row.bytes > dataUrl.length, `${row.bytes} should count the picture (${dataUrl.length})`);
    const bySize = await root('GET', '/api/admin/users?limit=1&sort=storage');
    assert.equal(bySize.body.users[0].email, 'bao@v.vn');
    const st = (await root('GET', '/api/admin/storage')).body;
    assert.ok(st.stats.blobBytes >= dataUrl.length); assert.ok(st.stats.versionBytes > 0);
    assert.equal(st.stats.bytes, st.stats.projectBytes + st.stats.blobBytes + st.stats.versionBytes);
    assert.ok(Array.isArray(st.tables) && st.tables.length > 0);
  });

  it('audits sign-ins, failures, sharing, trash and exports; groups failed sign-ins', async () => {
    const x = session();
    assert.equal((await x('POST', '/api/auth/login', { email: 'bao@v.vn', password: 'wrong-one-1' })).status, 401);
    assert.equal((await x('POST', '/api/auth/login', { email: 'bao@v.vn', password: 'wrong-two-2' })).status, 401);
    assert.equal((await x('POST', '/api/auth/login', { email: 'ghost@v.vn', password: 'whatever12' })).status, 401);
    assert.equal((await x('POST', '/api/auth/login', { email: 'cuc@v.vn', password: 'pass-cuc-123' })).status, 403); // locked
    const bao = session(); await bao('POST', '/api/auth/login', { email: 'bao@v.vn', password: 'pass-bao-123' });
    assert.equal((await bao('POST', `/api/projects/${ids.baoProject}/shares`, { role: 'view' })).status, 201);
    assert.equal((await bao('POST', `/api/projects/${ids.baoProject}/export-log`, { format: 'png', file: 'Bao-1.png' })).status, 200);
    assert.equal((await bao('POST', `/api/projects/${ids.baoProject}/export-log`, {})).status, 422);
    const audit = (await root('GET', '/api/admin/audit?limit=200')).body.entries as { action: string; target: string; actorEmail: string | null; detail: any }[]; // eslint-disable-line @typescript-eslint/no-explicit-any
    const has = (a: string, t?: string) => audit.find((e) => e.action === a && (t === undefined || e.target === t));
    assert.ok(has('auth.login', 'bao@v.vn')?.actorEmail === 'bao@v.vn');
    assert.equal(has('auth.login', 'bao@v.vn')?.detail.method, 'password');
    assert.equal(audit.filter((e) => e.action === 'auth.login_failed' && e.target === 'bao@v.vn').length, 2);
    assert.equal(has('auth.login_failed', 'ghost@v.vn')?.detail.reason, 'unknown-account');
    assert.equal(has('auth.login_failed', 'cuc@v.vn')?.detail.reason, 'locked');
    assert.ok(has('share.create', 'Bao 1')); assert.ok(has('project.export', 'Bao 1'));
    assert.ok(has('project.create', 'Bao 1'));
    const s = (await root('GET', '/api/admin/signins?hours=24')).body;
    assert.equal(s.failedByAccount[0].key, 'bao@v.vn'); assert.equal(s.failedByAccount[0].n, 2);
    assert.ok(s.failed >= 4); assert.ok(s.signedIn >= 2);
    // the owner's own trash and logout land in the log too
    assert.equal((await bao('DELETE', `/api/projects/${ids.baoProject}`)).status, 200);
    assert.equal((await bao('POST', `/api/projects/${ids.baoProject}/restore`)).status, 200);
    await bao('POST', '/api/auth/logout');
    const after = (await root('GET', '/api/admin/audit?limit=20')).body.entries as { action: string }[];
    for (const a of ['project.trash', 'project.restore', 'auth.logout']) assert.ok(after.some((e) => e.action === a), a);
  });

  it('a temporary password: nothing else until the person picks their own', async () => {
    const made = await root('POST', '/api/admin/users', { email: 'temp@v.vn', name: 'Temp', password: 'temp-pass-1', invite: false, mustChangePassword: true });
    assert.equal(made.status, 201); ids.temp = made.body.user.id;
    const t = session();
    const login = await t('POST', '/api/auth/login', { email: 'temp@v.vn', password: 'temp-pass-1' });
    assert.equal(login.status, 200); assert.equal(login.body.user.mustChangePassword, true);
    const blocked = await t('GET', '/api/projects');
    assert.equal(blocked.status, 403); assert.equal(blocked.body.code, 'must_change_password');
    assert.equal((await t('GET', '/api/auth/me')).status, 200); // still allowed
    assert.equal((await t('POST', '/api/auth/password', { current: 'temp-pass-1', next: 'temp-pass-1' })).status, 400); // the same one
    const ch = await t('POST', '/api/auth/password', { current: 'temp-pass-1', next: 'my-own-pass-2' });
    assert.equal(ch.status, 200); assert.equal(ch.body.user.mustChangePassword, undefined);
    assert.equal((await t('GET', '/api/projects')).status, 200);
    // an admin resetting the password can ask again; the list shows it
    assert.equal((await root('PUT', `/api/admin/users/${ids.temp}`, { password: 'again-pass-3', mustChangePassword: true })).status, 200);
    assert.equal((await root('GET', '/api/admin/users?limit=50&status=mustChange')).body.users[0].email, 'temp@v.vn');
  });

  it('roles: auditor looks, support helps people, neither changes settings', async () => {
    assert.equal((await root('PUT', `/api/admin/users/${ids.aud}`, { role: 'auditor' })).status, 200);
    assert.equal((await root('PUT', `/api/admin/users/${ids.sup}`, { role: 'support' })).status, 200);
    const aud = session(), sup = session();
    assert.equal((await aud('POST', '/api/auth/login', { email: 'aud@v.vn', password: 'pass-aud-123' })).body.user.staff, 'auditor');
    await sup('POST', '/api/auth/login', { email: 'sup@v.vn', password: 'pass-sup-123' });
    // auditor: reads everything but backups, changes nothing
    for (const p of ['/api/admin/settings', '/api/admin/users?limit=5', '/api/admin/audit', '/api/admin/stats', '/api/admin/projects']) assert.equal((await aud('GET', p)).status, 200, p);
    assert.equal((await aud('GET', '/api/admin/backup')).status, 403);
    const put = await aud('PUT', '/api/admin/settings', { settings: (await aud('GET', '/api/admin/settings')).body.settings });
    assert.equal(put.status, 403); assert.equal(put.body.code, 'role');
    assert.equal((await aud('POST', `/api/admin/users/${ids.ann}/disable`, { disabled: true })).status, 403);
    // support: lock, password, two-factor, devices — not roles, settings, deletion or other staff
    assert.equal((await sup('POST', `/api/admin/users/${ids.ann}/disable`, { disabled: true })).status, 200);
    assert.equal((await sup('POST', `/api/admin/users/${ids.ann}/disable`, { disabled: false })).status, 200);
    assert.equal((await sup('PUT', `/api/admin/users/${ids.ann}`, { password: 'helped-pass-4', mustChangePassword: true })).status, 200);
    assert.equal((await sup('PUT', `/api/admin/users/${ids.ann}`, { role: 'admin' })).status, 403);
    assert.equal((await sup('DELETE', `/api/admin/users/${ids.ann}`)).status, 403);
    assert.equal((await sup('POST', `/api/admin/users/${ids.aud}/disable`, { disabled: true })).status, 400); // staff
    assert.equal((await sup('POST', '/api/admin/users/bulk', { ids: [ids.bao], action: 'signOut' })).body.done, 1);
    assert.equal((await sup('POST', '/api/admin/users/bulk', { ids: [ids.bao], action: 'addToGroup', groupId: 'x' })).status, 403);
    // support may look at a diagram to help; it is logged
    const look = await sup('GET', `/api/admin/projects/${ids.baoProject}/content`);
    assert.equal(look.status, 200); assert.equal(look.body.name, 'Bao 1'); assert.equal(look.body.owner.email, 'bao@v.vn'); assert.ok(Array.isArray(look.body.data.pages));
    assert.equal((await aud('GET', `/api/admin/projects/${ids.baoProject}/content`)).status, 403);
    const logged = (await root('GET', '/api/admin/audit?action=project.admin_view')).body.entries[0];
    assert.equal(logged.actorEmail, 'sup@v.vn');
  });

  it('API tokens: read / admin scopes, no cookie, revocation is immediate', async () => {
    const made = await root('POST', '/api/admin/tokens', { name: 'Grafana', scope: 'read', expiresInDays: 30 });
    assert.equal(made.status, 201); assert.match(made.body.token, /^idt_/);
    const read = made.body.token as string;
    assert.equal((await bearer(read, 'GET', '/api/admin/stats')).status, 200);
    assert.equal((await bearer(read, 'GET', '/api/metrics')).status, 200);
    assert.equal((await bearer(read, 'POST', `/api/admin/users/${ids.ann}/disable`, { disabled: true })).status, 403);
    assert.equal((await bearer(read, 'GET', '/api/projects')).status, 403); // the app API is for people
    const adminTok = (await root('POST', '/api/admin/tokens', { name: 'Script', scope: 'admin' })).body.token as string;
    assert.equal((await bearer(adminTok, 'POST', `/api/admin/users/${ids.ann}/disable`, { disabled: false })).status, 200);
    const e = (await root('GET', '/api/admin/audit?limit=5')).body.entries.find((x: { action: string }) => x.action === 'user.unlock');
    assert.equal(e.detail.via, 'token:Script');
    const list = (await root('GET', '/api/admin/tokens')).body.tokens;
    assert.ok(list.every((t: Record<string, unknown>) => !('tokenHash' in t) && !('token' in t)));
    assert.ok(list.find((t: { name: string; lastUsedAt: number }) => t.name === 'Grafana').lastUsedAt);
    await root('DELETE', '/api/admin/tokens/' + made.body.id);
    assert.equal((await bearer(read, 'GET', '/api/admin/stats')).status, 401);
    assert.equal((await bearer('idt_' + 'x'.repeat(40), 'GET', '/api/admin/stats')).status, 401);
  });

  it('webhooks: signed deliveries for the chosen categories, and a test send', async () => {
    const port = (hookSrv.address() as AddressInfo).port;
    const made = await root('POST', '/api/admin/webhooks', { name: 'HR system', url: `http://127.0.0.1:${port}/hook`, events: ['user'] });
    assert.equal(made.status, 201); const secret = made.body.secret as string; assert.match(secret, /^whsec_/);
    assert.equal((await root('POST', '/api/admin/webhooks', { name: 'bad', url: 'http://evil.example/x', events: ['user'] })).status, 422);
    hooks.length = 0;
    await root('POST', `/api/admin/users/${ids.bao}/disable`, { disabled: true });
    await root('POST', `/api/admin/users/${ids.bao}/disable`, { disabled: false });
    await root('POST', '/api/admin/groups', { name: 'Ignored by the hook' }); // category "group": not subscribed
    await until(() => hooks.length >= 2);
    await wait(100);
    assert.deepEqual(hooks.map((h) => JSON.parse(h.body).event), ['user.lock', 'user.unlock']);
    const h = hooks[0];
    assert.equal(h.headers['x-isodraw-signature'], 'sha256=' + createHmac('sha256', secret).update(h.body).digest('hex'));
    assert.equal(JSON.parse(h.body).target, 'bao@v.vn');
    const test = await root('POST', `/api/admin/webhooks/${made.body.id}/test`);
    assert.equal(test.body.ok, true);
    const listed = (await root('GET', '/api/admin/webhooks')).body.webhooks[0];
    assert.equal(listed.lastStatus, 200); assert.equal(listed.secret, undefined);
    assert.equal((await root('DELETE', `/api/admin/webhooks/${made.body.id}`)).status, 200);
  });

  it('SIEM: audit entries as RFC 5424 syslog over UDP; an HTTP collector can be tested', async () => {
    const lines: string[] = [];
    const udp = createSocket('udp4'); udp.on('message', (m) => lines.push(m.toString()));
    await new Promise<void>((r) => udp.bind(0, '127.0.0.1', () => r()));
    const port = udp.address().port;
    await settingsPatch((s) => { s.integrations.siem = { ...s.integrations.siem, enabled: true, kind: 'syslog', protocol: 'udp', host: '127.0.0.1', port, categories: ['user'] }; });
    await root('POST', `/api/admin/users/${ids.bao}/disable`, { disabled: true });
    await root('POST', `/api/admin/users/${ids.bao}/disable`, { disabled: false });
    await until(() => lines.some((l) => l.includes(' user.unlock ')));
    udp.close();
    const lock = lines.find((l) => l.includes(' user.lock '))!;
    assert.match(lock, /^<108>1 \d{4}-\d\d-\d\dT[\d:.]+Z \S+ \S+ \d+ user\.lock - \{/);
    assert.equal(JSON.parse(lock.slice(lock.indexOf('{'))).target, 'bao@v.vn');
    assert.ok(!lines.some((l) => l.includes(' settings.update '))); // not in the chosen categories
    const hp = (hookSrv.address() as AddressInfo).port;
    const t = await root('POST', '/api/admin/integrations/siem/test', { siem: { kind: 'http', url: `http://127.0.0.1:${hp}/collector`, authHeader: 'Splunk abc' } });
    assert.equal(t.body.ok, true);
    const got = hooks.at(-1)!; assert.equal(got.headers.authorization, 'Splunk abc'); assert.equal(JSON.parse(got.body).sourcetype, 'isodraw:audit');
    const bad = await root('POST', '/api/admin/integrations/siem/test', { siem: { kind: 'http', url: `http://127.0.0.1:${hp}/fail` } });
    assert.equal(bad.body.ok, false);
    await settingsPatch((s) => { s.integrations.siem.enabled = false; });
  });

  it('SCIM 2.0: Entra-style create, update, deactivate, groups; ADMIN_EMAILS untouched', async () => {
    const tok = (await root('POST', '/api/admin/tokens', { name: 'Entra ID', scope: 'scim' })).body.token as string;
    assert.equal((await bearer(tok, 'GET', '/api/scim/v2/Users')).status, 403); // switched off
    assert.equal((await bearer(tok, 'GET', '/api/admin/stats')).status, 403); // a SCIM token is for SCIM only
    await settingsPatch((s) => { s.integrations.scim.enabled = true; });
    const scim = (m: string, p: string, b?: unknown) => bearer(tok, m, '/api/scim/v2' + p, b, 'application/scim+json');
    const created = await scim('POST', '/Users', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'Hoa@V.vn', externalId: 'aad-1', active: true, name: { givenName: 'Hoa', familyName: 'Lê' }, emails: [{ value: 'hoa@v.vn', primary: true }] });
    assert.equal(created.status, 201); assert.match(created.headers.get('content-type') ?? '', /scim\+json/);
    assert.equal(created.body.userName, 'hoa@v.vn'); assert.equal(created.body.displayName, 'Hoa Lê');
    assert.equal((await scim('POST', '/Users', { userName: 'hoa@v.vn' })).status, 409);
    const found = await scim('GET', '/Users?filter=' + encodeURIComponent('userName eq "hoa@v.vn"'));
    assert.equal(found.body.totalResults, 1); assert.equal(found.body.Resources[0].externalId, 'aad-1');
    assert.equal((await scim('GET', '/Users?filter=' + encodeURIComponent('externalId eq "aad-1"'))).body.Resources[0].id, created.body.id);
    // the person signs in (a session to end), then Entra deactivates them
    await root('PUT', `/api/admin/users/${created.body.id}`, { password: 'hoa-pass-123' });
    const hoa = session(); assert.equal((await hoa('POST', '/api/auth/login', { email: 'hoa@v.vn', password: 'hoa-pass-123' })).status, 200);
    const off = await scim('PATCH', `/Users/${created.body.id}`, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
    assert.equal(off.status, 200); assert.equal(off.body.active, false);
    assert.equal((await hoa('GET', '/api/auth/me')).status, 401); // signed out at once
    const renamed = await scim('PATCH', `/Users/${created.body.id}`, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'replace', value: { displayName: 'Hoa L.', active: true } }] });
    assert.equal(renamed.body.displayName, 'Hoa L.'); assert.equal(renamed.body.active, true);
    // groups
    const g = await scim('POST', '/Groups', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'], displayName: 'Risk', members: [{ value: created.body.id }] });
    assert.equal(g.status, 201); assert.equal(g.body.members.length, 1);
    const add = await scim('PATCH', `/Groups/${g.body.id}`, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'Add', path: 'members', value: [{ value: ids.ann }] }] });
    assert.equal(add.body.members.length, 2);
    const rm = await scim('PATCH', `/Groups/${g.body.id}`, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'Remove', path: `members[value eq "${ids.ann}"]` }] });
    assert.deepEqual(rm.body.members.map((m: { value: string }) => m.value), [created.body.id]);
    assert.equal((await scim('GET', '/Groups?filter=' + encodeURIComponent('displayName eq "risk"'))).body.totalResults, 1);
    assert.equal((await scim('GET', `/Groups/${g.body.id}?excludedAttributes=members`)).body.members, undefined);
    // removing a person locks them (projects kept); ADMIN_EMAILS accounts are not the directory's
    assert.equal((await scim('DELETE', `/Users/${created.body.id}`)).status, 204);
    assert.equal((await scim('GET', `/Users/${created.body.id}`)).body.active, false);
    const rootId = (await root('GET', '/api/auth/me')).body.user.id;
    const prot = await scim('PATCH', `/Users/${rootId}`, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'replace', path: 'active', value: false }] });
    assert.equal(prot.status, 403); assert.equal(prot.body.schemas[0], 'urn:ietf:params:scim:api:messages:2.0:Error');
    assert.equal((await scim('GET', '/Users?filter=' + encodeURIComponent('title sw "x"'))).status, 400);
    assert.equal((await scim('GET', '/ServiceProviderConfig')).body.patch.supported, true);
    const log = (await root('GET', '/api/admin/audit?action=user.scim')).body.entries.map((e: { action: string }) => e.action);
    for (const a of ['user.scim_create', 'user.scim_lock', 'user.scim_unlock', 'user.scim_update']) assert.ok(log.includes(a), a);
    assert.deepEqual(parseFilter('emails[type eq "work"].value eq "a@b.c"'), { attr: 'emails.value', value: 'a@b.c' });
  });

  it('branding: logo and tab icon served by address, bad values dropped, SVG sandboxed', async () => {
    const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64');
    const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');
    const saved = await settingsPatch((s) => { Object.assign(s.branding, { logo: png, favicon: svg, color: '#1F6FEB', termsUrl: 'https://bank.vn/terms', privacyUrl: 'javascript:alert(1)', signInNote: 'Use your bank e-mail' }); });
    assert.equal(saved.branding.color, '#1f6feb'); assert.equal(saved.branding.privacyUrl, '');
    const cfg = (await session()('GET', '/api/config')).body.branding;
    assert.match(cfg.logo, /^\/api\/branding\/logo\?v=/); assert.equal(cfg.termsUrl, 'https://bank.vn/terms'); assert.equal(cfg.signInNote, 'Use your bank e-mail');
    const img = await session()('GET', cfg.logo);
    assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png'); assert.equal(img.buf[1], 0x50);
    assert.match(img.headers.get('cache-control') ?? '', /immutable/);
    const ico = await session()('GET', cfg.favicon);
    assert.match(ico.headers.get('content-security-policy') ?? '', /sandbox/);
    const audit = (await root('GET', '/api/admin/audit?action=settings.update&limit=1')).body.entries[0];
    assert.ok(JSON.stringify(audit.detail).length < 3000); // the picture is not copied into the log
    await settingsPatch((s) => { s.branding.logo = 'data:text/html;base64,PGgxPg=='; });
    assert.equal((await session()('GET', '/api/config')).body.branding.logo, '');
    assert.equal((await session()('GET', '/api/branding/logo')).status, 404);
  });

  it('messages to many people: count first, then in the app', async () => {
    const dry = await root('POST', '/api/admin/broadcast', { audience: 'all', dryRun: true });
    assert.ok(dry.body.people >= 5);
    assert.equal((await root('POST', '/api/admin/broadcast', { audience: 'all', subject: '', message: 'x' })).status, 422);
    const g = (await root('POST', '/api/admin/groups', { name: 'Sales' })).body.group.id;
    await root('PUT', `/api/admin/groups/${g}`, { members: [{ userId: ids.ann }, { userId: ids.bao }] });
    const sent = await root('POST', '/api/admin/broadcast', { audience: 'group', groupId: g, subject: 'Upgrade tonight', message: 'The app is read-only from 22:00 to 22:30.', inApp: true, email: false });
    assert.equal(sent.status, 200); assert.equal(sent.body.people, 2);
    const ann = session(); await ann('POST', '/api/auth/login', { email: 'ann@v.vn', password: 'helped-pass-4' });
    await ann('POST', '/api/auth/password', { current: 'helped-pass-4', next: 'ann-own-pass-5' });
    const notes = (await ann('GET', '/api/notifications?limit=10')).body.items;
    const n = notes.find((x: { kind: string }) => x.kind === 'broadcast');
    assert.equal(n.data.subject, 'Upgrade tonight'); assert.equal(n.data.from, 'Root');
    assert.ok((await root('GET', '/api/admin/audit?action=broadcast.send')).body.entries.length);
  });

  it('a person\'s data as one file — no secrets — and their own copy', async () => {
    const x = await root('GET', `/api/admin/users/${ids.bao}/export`);
    assert.equal(x.status, 200); assert.match(x.headers.get('content-disposition') ?? '', /personal-data-bao-v\.vn/);
    assert.equal(x.body.format, 'isodraw-personal-data'); assert.equal(x.body.account.email, 'bao@v.vn');
    assert.equal(x.body.projects[0].name, 'Bao 1'); assert.ok(x.body.projects[0].document.pages);
    assert.ok(x.body.activity.some((e: { action: string }) => e.action === 'auth.login'));
    assert.doesNotMatch(x.text, /passwordHash|password_hash|totpSecret|tokenHash/);
    assert.equal((await session()('GET', `/api/admin/users/${ids.bao}/export`)).status, 401);
    const bao = session(); await bao('POST', '/api/auth/login', { email: 'bao@v.vn', password: 'pass-bao-123' });
    const mine = await bao('GET', '/api/me/export');
    assert.equal(mine.status, 200); assert.equal(mine.body.account.email, 'bao@v.vn');
    assert.equal((await bao('GET', `/api/admin/users/${ids.bao}/export`)).status, 403);
  });

  it('tells people when their storage is nearly full (once), and servers / rooms are listed', async () => {
    await settingsPatch((s) => { s.limits.maxStorageMBPerUser = 1; s.limits.storageWarnPercent = 50; });
    const cuc = session();
    await root('POST', `/api/admin/users/${ids.cuc}/disable`, { disabled: false });
    await cuc('POST', '/api/auth/login', { email: 'cuc@v.vn', password: 'pass-cuc-123' });
    const big = 'data:image/png;base64,' + Buffer.alloc(450_000, 3).toString('base64'); // ~600 kB of 1 MB
    assert.equal((await cuc('PUT', '/api/blobs/' + blobKey(big), { dataUrl: big })).status, 201);
    const note = await until(async () => ((await cuc('GET', '/api/notifications?limit=10')).body.items as { kind: string; data: { percent: number } }[]).find((x) => x.kind === 'quota'));
    assert.ok(note && note.data.percent >= 50, 'quota notification');
    await settingsPatch((s) => { s.limits.maxStorageMBPerUser = 0; });
    const inst = (await root('GET', '/api/admin/instances')).body.instances;
    assert.equal(inst.length, 1); assert.ok(inst[0].host && inst[0].version);
    // a second server on the same cache shows up within a heartbeat
    const second = createServer(createApp(store, cache, defaultConfig({ adminEmails: ['root@v.vn'], now: () => clock })));
    await new Promise<void>((r) => second.listen(0, '127.0.0.1', r));
    try { assert.equal((await until(async () => ((await root('GET', '/api/admin/instances')).body.instances as unknown[]).length === 2)), true); }
    finally { await new Promise<void>((r) => second.close(() => r())); }
    assert.deepEqual((await root('GET', '/api/admin/rooms')).body.rooms, []);
    assert.equal((await root('POST', '/api/admin/rooms/nope/save')).status, 404);
  });
});
