/** Sign-in connectors set up in the Admin panel and working at once (no restart): Google / GitHub
 *  keys from the panel, and LDAP against an in-process directory server (ldapjs). */
import assert from 'node:assert/strict';
import { createServer, type AddressInfo, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import ldap from 'ldapjs';
import { createApp, defaultConfig } from '../src/app.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';
import { escapeFilter, firstRdn } from '../src/ldap.js';

/* ---------------------------------------------------------------- a small directory */
const BASE = 'dc=bank,dc=vn';
const people: Record<string, { attrs: Record<string, string | string[]>; password: string }> = {
  [`uid=lan,ou=people,${BASE}`]: { password: 'Lan@2026', attrs: { objectclass: ['inetOrgPerson'], uid: 'lan', cn: 'Lan', displayName: 'Nguyễn Thị Lan', mail: 'Lan@Bank.vn', memberOf: [`cn=LOS Team,ou=groups,${BASE}`, `cn=Risk,ou=groups,${BASE}`] } },
  [`uid=minh,ou=people,${BASE}`]: { password: 'Minh@2026', attrs: { objectclass: ['inetOrgPerson'], uid: 'minh', cn: 'Minh', displayName: 'Trần Minh' } },
  [`cn=svc-iso,ou=service,${BASE}`]: { password: 'svc-secret', attrs: { objectclass: ['person'], cn: 'svc-iso' } },
};
const groups: Record<string, Record<string, string | string[]>> = {
  [`cn=Ops,ou=groups,${BASE}`]: { objectclass: ['groupOfNames'], cn: 'Ops', member: [`uid=minh,ou=people,${BASE}`] },
};
let dirSrv: ldap.Server, ldapUrl = '';
const binds: string[] = [];

let http: Server, base = '';
const store = new MemoryStore();
function browser() {
  let cookie = '';
  return async (method: string, path: string, body?: unknown, redirect: RequestRedirect = 'follow') => {
    const res = await fetch(base + path, { method, redirect, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
    if (set.length) cookie = set.join('; ');
    return { status: res.status, location: res.headers.get('location'), body: await res.json().catch(() => null) };
  };
}
const admin = browser();
let losId = '', riskId = '';

before(async () => {
  dirSrv = ldap.createServer();
  dirSrv.bind(BASE, (req: any, res: any, next: any) => {
    const dn = req.dn.toString().replace(/\s+/g, ''), who = Object.keys(people).find((k) => k.replace(/\s+/g, '') === dn);
    binds.push(dn);
    if (!who || people[who].password !== req.credentials) return next(new ldap.InvalidCredentialsError());
    res.end(); return next();
  });
  dirSrv.search(BASE, (req: any, res: any, next: any) => {
    const all = { ...Object.fromEntries(Object.entries(people).map(([dn, p]) => [dn, p.attrs])), ...groups };
    for (const [dn, attrs] of Object.entries(all)) {
      const inScope = req.scope === 'base' ? dn === req.dn.toString() : dn.endsWith(req.dn.toString());
      // send every attribute (the ldapjs server would otherwise blank names it spells differently)
      if (inScope && req.filter.matches(attrs)) res.send({ dn, attributes: attrs }, true);
    }
    res.end(); return next();
  });
  await new Promise<void>((r) => dirSrv.listen(0, '127.0.0.1', () => r()));
  ldapUrl = `ldap://127.0.0.1:${(dirSrv.address() as AddressInfo).port}`;
  http = createServer(createApp(store, new MemoryCache(), defaultConfig({ adminEmails: ['boss@bank.vn'] })));
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  await admin('POST', '/api/auth/register', { email: 'boss@bank.vn', password: 'secret123' });
  losId = (await admin('POST', '/api/admin/groups', { name: 'LOS' })).body.group.id;
  riskId = (await admin('POST', '/api/admin/groups', { name: 'Risk' })).body.group.id;
});
after(async () => { await new Promise<void>((r) => http.close(() => r())); dirSrv.close(); });

const saveSettings = async (fn: (s: any) => void) => {
  const s = (await admin('GET', '/api/admin/settings')).body.settings;
  fn(s);
  const r = await admin('PUT', '/api/admin/settings', { settings: s });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.settings;
};

describe('Google / GitHub keys from the Admin panel', () => {
  it('a provider saved in the panel signs in at once, with its secret kept hidden', async () => {
    assert.deepEqual((await admin('GET', '/api/auth/providers')).body.providers, []);
    const saved = await saveSettings((s) => { s.oauth.google = { enabled: true, clientId: 'gid-123.apps.googleusercontent.com', clientSecret: 'g-secret' }; });
    assert.equal(saved.oauth.google.clientSecret, '••••••••');
    assert.deepEqual((await admin('GET', '/api/auth/providers')).body.providers, ['google']);
    assert.deepEqual((await admin('GET', '/api/config')).body.providers, ['google']);
    const go = await browser()('GET', '/api/auth/oauth/google', undefined, 'manual');
    assert.equal(go.status, 302);
    assert.match(go.location!, /^https:\/\/accounts\.google\.com\/.*client_id=gid-123\.apps\.googleusercontent\.com/);
    // saving the mask back keeps the secret; switching the provider off removes the button
    await saveSettings((s) => { s.oauth.google.enabled = false; });
    assert.deepEqual((await admin('GET', '/api/auth/providers')).body.providers, []);
    assert.equal((await browser()('GET', '/api/auth/oauth/google', undefined, 'manual')).status, 404);
    await saveSettings((s) => { s.oauth.google.enabled = true; });
    assert.deepEqual((await admin('GET', '/api/auth/providers')).body.providers, ['google']);
  });
});

describe('LDAP / Active Directory', () => {
  before(async () => {
    await saveSettings((s) => {
      s.ldap = { ...s.ldap, enabled: true, name: 'Bank AD', url: ldapUrl, bindDn: `cn=svc-iso,ou=service,${BASE}`, bindPassword: 'svc-secret', baseDn: BASE,
        userFilter: '(&(objectClass=inetOrgPerson)(|(uid={username})(mail={username})))', emailDomain: 'bank.vn',
        groupBaseDn: `ou=groups,${BASE}`, groupMap: [{ claim: 'LOS Team', groupId: losId }] };
    });
  });

  it('the filter escaping and DN helpers', () => {
    assert.equal(escapeFilter('a*)(uid=*'), 'a\\2a\\29\\28uid=\\2a');
    assert.equal(firstRdn('CN=LOS Team,OU=Groups,DC=bank'), 'LOS Team');
  });

  it('shows in the public config and keeps the bind password hidden', async () => {
    const cfg = (await browser()('GET', '/api/config')).body;
    assert.deepEqual(cfg.ldap, { enabled: true, name: 'Bank AD', usernameLabel: 'Username', enforce: false });
    assert.equal(JSON.stringify(cfg).includes('svc-secret'), false);
    assert.equal((await admin('GET', '/api/admin/settings')).body.settings.ldap.bindPassword, '••••••••');
  });

  it('signs a person in, creates the account and maps the groups (by name or by mapping)', async () => {
    const b = browser();
    const r = await b('POST', '/api/auth/ldap', { username: 'lan', password: 'Lan@2026' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.user.email, 'lan@bank.vn'); assert.equal(r.body.user.name, 'Nguyễn Thị Lan');
    assert.equal((await b('GET', '/api/auth/me')).body.user.email, 'lan@bank.vn');
    const los = (await admin('GET', `/api/admin/groups/${losId}`)).body.members.map((m: { email: string }) => m.email);
    const risk = (await admin('GET', `/api/admin/groups/${riskId}`)).body.members.map((m: { email: string }) => m.email);
    assert.deepEqual(los, ['lan@bank.vn']); assert.deepEqual(risk, ['lan@bank.vn']);
    // a person without a mail attribute gets one from the e-mail domain; groups found by searching (member=dn)
    const m = await browser()('POST', '/api/auth/ldap', { username: 'minh', password: 'Minh@2026' });
    assert.equal(m.status, 200); assert.equal(m.body.user.email, 'minh@bank.vn');
  });

  it('refuses a wrong password, an empty password and a filter injection', async () => {
    const b = browser();
    assert.equal((await b('POST', '/api/auth/ldap', { username: 'lan', password: 'nope' })).status, 401);
    assert.equal((await b('POST', '/api/auth/ldap', { username: 'lan', password: '' })).status, 422);
    assert.equal((await b('POST', '/api/auth/ldap', { username: '*', password: 'Lan@2026' })).status, 401);
    assert.equal((await b('POST', '/api/auth/ldap', { username: 'lan)(uid=*', password: 'Lan@2026' })).status, 401);
    assert.equal((await b('GET', '/api/auth/me')).status, 401);
  });

  it('the admin check reports each step and the person found, creating nothing', async () => {
    const before = (await admin('GET', '/api/admin/users')).body.users.length;
    const r = (await admin('POST', '/api/admin/ldap/test', { ldap: (await admin('GET', '/api/admin/settings')).body.settings.ldap, username: 'lan', password: 'Lan@2026' })).body;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.steps.map((s: { step: string; ok: boolean }) => s.step + ':' + s.ok), ['connect:true', 'bind:true', 'search:true', 'login:true']);
    assert.ok(r.user.groups.includes('LOS Team'));
    const bad = (await admin('POST', '/api/admin/ldap/test', { ldap: { ...(await admin('GET', '/api/admin/settings')).body.settings.ldap, bindPassword: 'wrong' } })).body;
    assert.equal(bad.ok, false); assert.equal(bad.steps.at(-1).step, 'bind');
    assert.equal((await admin('GET', '/api/admin/users')).body.users.length, before);
  });

  it('directory sign-in only: local passwords are for admins alone', async () => {
    await saveSettings((s) => { s.ldap.enforce = true; });
    await store.createUser({ id: 'u_local', email: 'local@bank.vn', name: 'Local', passwordHash: 'x', createdAt: Date.now() });
    const r = await browser()('POST', '/api/auth/login', { email: 'local@bank.vn', password: 'whatever1' });
    assert.equal(r.status, 403); assert.equal(r.body.code, 'sso_only'); assert.match(r.body.error, /Bank AD/);
    assert.equal((await browser()('POST', '/api/auth/login', { email: 'boss@bank.vn', password: 'secret123' })).status, 200);
    assert.equal((await browser()('POST', '/api/auth/ldap', { username: 'lan', password: 'Lan@2026' })).status, 200);
  });
});
