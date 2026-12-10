/** v1.21 security and operations: secrets sealed at rest, password rules, idle sign-out, admin
 *  addresses, LDAP clean-up, SAML sign-in, automatic backups (folder and S3) and alerts. */
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type AddressInfo, type Server, type IncomingMessage } from 'node:http';
import { inflateRawSync, gunzipSync } from 'node:zlib';
import { after, before, describe, it } from 'node:test';
import ldap from 'ldapjs';
import { SignedXml } from 'xml-crypto';
import { createApp, defaultConfig, type AppConfig } from '../src/app.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';
import { secretBox } from '../src/secrets.js';
import { ipAllowed } from '../src/settings.js';
import { backupSlot } from '../src/ops.js';
import { signV4 } from '../src/backupStore.js';
import { collectBackup } from '../src/backup.js';

const FIX = join(import.meta.dirname, 'fixtures');
const IDP_KEY = readFileSync(join(FIX, 'saml-idp.key'), 'utf8');
const IDP_CERT = readFileSync(join(FIX, 'saml-idp.crt'), 'utf8');

/* ---------------------------------------------------------------- harness */
type Call = (method: string, path: string, body?: unknown, extra?: { redirect?: RequestRedirect; headers?: Record<string, string>; raw?: string }) =>
  Promise<{ status: number; location: string | null; body: any; headers: Headers }>;
async function server(cfgOver: Partial<AppConfig> = {}, store = new MemoryStore()) {
  let clock = Date.now();
  const cfg = defaultConfig({ adminEmails: ['boss@bank.vn'], now: () => clock, ...cfgOver });
  const http = createServer(createApp(store, new MemoryCache(), cfg));
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const browser = (): Call => {
    let cookie = '';
    return async (method, path, body, extra = {}) => {
      const res = await fetch(base + path, { method, redirect: extra.redirect ?? 'manual',
        headers: { ...(extra.raw === undefined ? { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw' } : { 'Content-Type': 'application/x-www-form-urlencoded' }), Cookie: cookie, ...extra.headers },
        body: extra.raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(';'); const [k, v] = pair.split('=');
        const jar = new Map(cookie ? cookie.split('; ').map((x) => x.split('=') as [string, string]) : []);
        if (v) jar.set(k, v); else jar.delete(k);
        cookie = [...jar].map(([a, b]) => `${a}=${b}`).join('; ');
      }
      return { status: res.status, location: res.headers.get('location'), body: await res.json().catch(() => null), headers: res.headers };
    };
  };
  const admin = browser();
  const reg = await admin('POST', '/api/auth/register', { email: 'boss@bank.vn', password: 'secret123' });
  if (reg.status === 409) assert.equal((await admin('POST', '/api/auth/login', { email: 'boss@bank.vn', password: 'secret123' })).status, 200); // same store, second server
  else assert.equal(reg.status, 201);
  const save = async (fn: (s: any) => void, who = admin) => {
    const s = (await who('GET', '/api/admin/settings')).body.settings;
    fn(s);
    return who('PUT', '/api/admin/settings', { settings: s });
  };
  return { http, base, store, browser, admin, save, tick: (ms: number) => { clock += ms; }, close: () => new Promise<void>((r) => http.close(() => r())) };
}

/* ---------------------------------------------------------------- secrets */
describe('secrets typed into the Admin panel', () => {
  it('are sealed in the database with SECRETS_KEY, readable by the server, masked for the browser', async () => {
    const t = await server({ secretsKey: 'correct horse battery staple' });
    const r = await t.save((s) => { s.ldap = { ...s.ldap, enabled: true, url: 'ldap://127.0.0.1:1', bindDn: 'cn=svc', bindPassword: 'p@ss-123', baseDn: 'dc=x' }; s.alerts.webhook = 'https://hooks.example.com/T1/abc'; });
    assert.equal(r.status, 200);
    assert.equal(r.body.settings.ldap.bindPassword, '••••••••');
    const raw = await t.store.getSettings() as any;
    assert.match(raw.ldap.bindPassword, /^enc:v1:/);
    assert.match(raw.alerts.webhook, /^enc:v1:/);
    assert.ok(!JSON.stringify(raw).includes('p@ss-123'));
    // the history rows are sealed too, and every backup only holds ciphertext
    const hist = await t.store.listSettingsHistory(5) as any[];
    assert.ok(hist.every((h) => !JSON.stringify(h.data ?? {}).includes('p@ss-123')));
    assert.ok(!JSON.stringify(await collectBackup(t.store, Date.now())).includes('p@ss-123'));
    // the panel shows the state
    const jobs = (await t.admin('GET', '/api/admin/jobs')).body;
    assert.equal(jobs.secrets.enabled, true);
    assert.deepEqual(jobs.secrets.unreadable, []);
    // saving again without retyping keeps the secret
    await t.save((s) => { s.branding.appName = 'Bank Draw'; });
    const box = secretBox('correct horse battery staple');
    assert.equal(box.open((await t.store.getSettings() as any).ldap.bindPassword), 'p@ss-123');
    await t.close();
  });
  it('a wrong key reads nothing and says so; no key keeps clear text', async () => {
    const store = new MemoryStore();
    const a = await server({ secretsKey: 'key-one' }, store);
    await a.save((s) => { s.oauth.google = { enabled: true, clientId: 'gid', clientSecret: 'g-secret' }; });
    await a.close();
    const b = await server({ secretsKey: 'key-two' }, store);
    const jobs = (await b.admin('GET', '/api/admin/jobs')).body;
    assert.deepEqual(jobs.secrets.unreadable, ['oauth.google.clientSecret']);
    assert.deepEqual((await b.admin('GET', '/api/auth/providers')).body.providers, []); // no usable secret: Google is not offered
    await b.close();
    const plain = await server();
    await plain.save((s) => { s.ldap.bindPassword = 'clear'; });
    assert.equal((await plain.store.getSettings() as any).ldap.bindPassword, 'clear');
    assert.equal((await plain.admin('GET', '/api/admin/jobs')).body.secrets.enabled, false);
    await plain.close();
  });
  it('clear-text secrets are sealed on the first start with a key', async () => {
    const store = new MemoryStore();
    await store.saveSettings({ ldap: { bindPassword: 'old-clear' } }, 'x', Date.now());
    const t = await server({ secretsKey: 'k' }, store);
    await new Promise((r) => setTimeout(r, 50));
    assert.match((await store.getSettings() as any).ldap.bindPassword, /^enc:v1:/);
    await t.close();
  });
});

/* ---------------------------------------------------------------- password rules */
describe('password rules', () => {
  it('apply to sign-up, password change and accounts made by an admin', async () => {
    const t = await server();
    await t.save((s) => { s.security.password = { minLength: 12, mixedCase: true, digit: true, symbol: true }; });
    const cfg = (await t.admin('GET', '/api/config')).body;
    assert.deepEqual(cfg.password, { minLength: 12, mixedCase: true, digit: true, symbol: true });
    const u = t.browser();
    const tries: [string, RegExp][] = [['short1!A', /at least 12/], ['longenough123!', /upper-case/], ['LongEnoughPass!', /letters and numbers/], ['LongEnough1234', /symbol/]];
    for (const [pw, why] of tries) {
      const r = await u('POST', '/api/auth/register', { email: `p${pw.length}${pw[0]}@x.vn`, password: pw });
      assert.equal(r.status, 422, pw); assert.match(r.body.error, why);
    }
    assert.equal((await u('POST', '/api/auth/register', { email: 'ok@x.vn', password: 'Long-Enough-1234' })).status, 201);
    assert.equal((await t.admin('POST', '/api/admin/users', { email: 'made@x.vn', password: 'weakpass1' })).status, 422);
    await t.close();
  });
});

/* ---------------------------------------------------------------- idle sign-out */
describe('idle sign-out', () => {
  it('ends a session after the idle minutes; real activity keeps it', async () => {
    const t = await server();
    await t.save((s) => { s.security.idleMinutes = 15; });
    const u = t.browser();
    await u('POST', '/api/auth/register', { email: 'idle@x.vn', password: 'idlepass1' });
    assert.equal((await u('GET', '/api/auth/me')).status, 200);
    t.tick(10 * 60e3); await u('POST', '/api/auth/activity', {});
    // a read 10 minutes after the activity: still signed in — but reads do not count as activity
    t.tick(10 * 60e3); assert.equal((await u('GET', '/api/auth/me')).status, 200, 'active 10 minutes ago');
    t.tick(7 * 60e3);
    const r = await u('GET', '/api/auth/me');
    assert.equal(r.status, 401);
    assert.equal(r.headers.get('x-isodraw-signed-out'), 'idle');
    await t.close();
  });
});

/* ---------------------------------------------------------------- admin addresses */
describe('admin addresses', () => {
  it('ranges match IPv4, IPv6 and mapped addresses', () => {
    assert.ok(ipAllowed('', '1.2.3.4'));
    assert.ok(ipAllowed('10.0.0.0/8 203.0.113.7', '10.20.30.40'));
    assert.ok(ipAllowed('10.0.0.0/8', '::ffff:10.1.1.1'));
    assert.ok(!ipAllowed('10.0.0.0/8', '11.0.0.1'));
    assert.ok(ipAllowed('2001:db8::/32 ::1', '::1'));
    assert.ok(ipAllowed('2001:db8::/32', '2001:db8:abcd::5'));
    assert.ok(!ipAllowed('2001:db8::/32', '2001:dead::1'));
  });
  it('refuse a list that leaves the admin out, then keep other networks away', async () => {
    const t = await server({ trustProxy: true });
    const from = (ip: string) => ({ headers: { 'X-Forwarded-For': ip } });
    let s = (await t.admin('GET', '/api/admin/settings', undefined, from('198.51.100.9'))).body.settings;
    s.security.adminIps = '10.0.0.0/8';
    const refused = await t.admin('PUT', '/api/admin/settings', { settings: s }, from('198.51.100.9'));
    assert.equal(refused.status, 422); assert.equal(refused.body.code, 'admin_ip_self');
    s = (await t.admin('GET', '/api/admin/settings', undefined, from('10.1.2.3'))).body.settings;
    s.security.adminIps = '10.0.0.0/8';
    assert.equal((await t.admin('PUT', '/api/admin/settings', { settings: s }, from('10.1.2.3'))).status, 200);
    const blocked = await t.admin('GET', '/api/admin/users', undefined, from('198.51.100.9'));
    assert.equal(blocked.status, 403); assert.equal(blocked.body.code, 'admin_ip');
    assert.equal((await t.admin('GET', '/api/admin/users', undefined, from('10.9.9.9'))).status, 200);
    await t.close();
  });
});

/* ---------------------------------------------------------------- LDAP clean-up */
describe('LDAP clean-up', () => {
  const BASE = 'dc=bank,dc=vn';
  const people: Record<string, { password: string; attrs: Record<string, string | string[]> }> = {
    [`uid=lan,ou=people,${BASE}`]: { password: 'Lan@2026', attrs: { objectclass: ['inetOrgPerson'], uid: 'lan', cn: 'Lan', mail: 'lan@bank.vn' } },
    [`uid=minh,ou=people,${BASE}`]: { password: 'Minh@2026', attrs: { objectclass: ['inetOrgPerson'], uid: 'minh', cn: 'Minh', mail: 'minh@bank.vn' } },
    [`uid=hoa,ou=people,${BASE}`]: { password: 'Hoa@2026', attrs: { objectclass: ['user'], uid: 'hoa', cn: 'Hoa', mail: 'hoa@bank.vn', userAccountControl: '512' } },
    [`cn=svc,ou=service,${BASE}`]: { password: 'svc-secret', attrs: { objectclass: ['person'], cn: 'svc' } },
  };
  let dir: ldap.Server, url = '';
  before(async () => {
    dir = ldap.createServer();
    dir.bind(BASE, (req: any, res: any, next: any) => {
      const dn = req.dn.toString().replace(/\s+/g, ''), who = Object.keys(people).find((k) => k.replace(/\s+/g, '') === dn);
      if (!who || people[who].password !== req.credentials) return next(new ldap.InvalidCredentialsError());
      res.end(); return next();
    });
    dir.search(BASE, (req: any, res: any, next: any) => {
      const want = req.dn.toString().replace(/\s+/g, '');
      const base = req.scope === 'base' || req.scope === 0; // ldapjs reports the scope as a number
      if (base && !Object.keys(people).some((k) => k.replace(/\s+/g, '') === want)) return next(new ldap.NoSuchObjectError());
      for (const [dn, p] of Object.entries(people)) {
        const inScope = base ? dn.replace(/\s+/g, '') === want : dn.endsWith(req.dn.toString());
        // a base lookup with (objectClass=*) always matches on a real server (the ldapjs filter is case-sensitive)
        if (inScope && (base || req.filter.matches(p.attrs))) res.send({ dn, attributes: p.attrs }, true);
      }
      res.end(); return next();
    });
    await new Promise<void>((r) => dir.listen(0, '127.0.0.1', () => r()));
    url = `ldap://127.0.0.1:${(dir.address() as AddressInfo).port}`;
  });
  after(() => dir.close());

  it('locks people whose entry is gone or disabled, signs them out, and refuses a mass lock', async () => {
    const t = await server();
    await t.save((s) => { s.ldap = { ...s.ldap, enabled: true, url, bindDn: `cn=svc,ou=service,${BASE}`, bindPassword: 'svc-secret', baseDn: BASE, userFilter: '(uid={username})', groupsAttr: '', deprovision: true }; });
    const sessions: Record<string, Call> = {};
    for (const [u, pw] of [['lan', 'Lan@2026'], ['minh', 'Minh@2026'], ['hoa', 'Hoa@2026']]) {
      sessions[u] = t.browser();
      assert.equal((await sessions[u]('POST', '/api/auth/ldap', { username: u, password: pw })).status, 200, u);
    }
    // Minh leaves the company, Hoa's AD account is disabled
    const minh = people[`uid=minh,ou=people,${BASE}`]; delete people[`uid=minh,ou=people,${BASE}`];
    people[`uid=hoa,ou=people,${BASE}`].attrs.userAccountControl = '514';
    const dry = (await t.admin('POST', '/api/admin/ldap/sync', { dryRun: true })).body;
    assert.deepEqual(dry.locked.map((x: any) => x.email).sort(), ['hoa@bank.vn', 'minh@bank.vn']);
    assert.equal((await sessions.minh('GET', '/api/auth/me')).status, 200, 'a dry run changes nothing');
    const run = (await t.admin('POST', '/api/admin/ldap/sync', {})).body;
    assert.equal(run.ok, true); assert.equal(run.checked, 3);
    assert.deepEqual(Object.fromEntries(run.locked.map((x: any) => [x.email, x.why])), { 'minh@bank.vn': 'gone', 'hoa@bank.vn': 'disabled' });
    assert.equal((await sessions.minh('GET', '/api/auth/me')).status, 401);
    assert.equal((await sessions.hoa('GET', '/api/auth/me')).status, 401);
    assert.equal((await sessions.lan('GET', '/api/auth/me')).status, 200);
    // a wrong base DN would make everyone look gone: nothing is locked
    people[`uid=minh,ou=people,${BASE}`] = minh;
    await t.save((s) => { s.ldap.baseDn = 'ou=elsewhere,' + BASE; });
    const lots = await t.store.listIdentities('ldap');
    for (let i = 0; i < 6; i++) await t.store.linkIdentity('ldap', `uid=ghost${i},ou=people,${BASE}`, lots[0].userId, Date.now());
    const guarded = (await t.admin('POST', '/api/admin/ldap/sync', {})).body;
    assert.equal(guarded.ok, false); assert.match(guarded.skipped, /nothing was locked/);
    assert.equal((await sessions.lan('GET', '/api/auth/me')).status, 200);
    await t.close();
  });
});

/* ---------------------------------------------------------------- SAML */
describe('SAML sign-in', () => {
  const certBody = IDP_CERT.replace(/-----[A-Z ]+-----|\s/g, '');
  function response(o: { inResponseTo: string; acs: string; audience: string; email: string; groups?: string[]; issuer?: string; sign?: boolean; notOnOrAfter?: string }) {
    const now = new Date(), later = o.notOnOrAfter ?? new Date(now.getTime() + 5 * 60e3).toISOString(), at = now.toISOString();
    const issuer = o.issuer ?? 'https://idp.bank.vn';
    const aid = '_a' + Math.random().toString(16).slice(2), rid = '_r' + Math.random().toString(16).slice(2);
    const xml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${rid}" Version="2.0" IssueInstant="${at}" Destination="${o.acs}" InResponseTo="${o.inResponseTo}">`
      + `<saml:Issuer>${issuer}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>`
      + `<saml:Assertion ID="${aid}" Version="2.0" IssueInstant="${at}"><saml:Issuer>${issuer}</saml:Issuer>`
      + `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${o.email}</saml:NameID>`
      + `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${later}" Recipient="${o.acs}" InResponseTo="${o.inResponseTo}"/></saml:SubjectConfirmation></saml:Subject>`
      + `<saml:Conditions NotBefore="${new Date(now.getTime() - 60e3).toISOString()}" NotOnOrAfter="${later}"><saml:AudienceRestriction><saml:Audience>${o.audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions>`
      + `<saml:AuthnStatement AuthnInstant="${at}" SessionIndex="${aid}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>`
      + `<saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>${o.email}</saml:AttributeValue></saml:Attribute>`
      + `<saml:Attribute Name="displayName"><saml:AttributeValue>Nguyễn Văn SAML</saml:AttributeValue></saml:Attribute>`
      + `<saml:Attribute Name="groups">${(o.groups ?? []).map((g) => `<saml:AttributeValue>${g}</saml:AttributeValue>`).join('')}</saml:Attribute></saml:AttributeStatement>`
      + `</saml:Assertion></samlp:Response>`;
    if (o.sign === false) return Buffer.from(xml).toString('base64');
    const sig = new SignedXml({ privateKey: IDP_KEY, publicCert: IDP_CERT, signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256', canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#' });
    sig.addReference({ xpath: "//*[local-name(.)='Assertion']", digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256', transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'] });
    sig.computeSignature(xml, { location: { reference: "//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']", action: 'after' } });
    return Buffer.from(sig.getSignedXml()).toString('base64');
  }
  const requestId = (location: string) => {
    const xml = inflateRawSync(Buffer.from(new URL(location).searchParams.get('SAMLRequest')!, 'base64')).toString('utf8');
    return /ID="([^"]+)"/.exec(xml)![1];
  };

  it('signs people in from a signed response, maps groups, and refuses forged, unsigned or replayed ones', async () => {
    const t = await server({ publicUrl: 'https://draw.bank.vn' });
    const gid = (await t.admin('POST', '/api/admin/groups', { name: 'Credit' })).body.group.id;
    const r = await t.save((s) => { s.saml = { ...s.saml, enabled: true, name: 'ADFS', entryPoint: 'https://idp.bank.vn/sso', idpIssuer: 'https://idp.bank.vn', idpCert: IDP_CERT, groupMap: [{ claim: 'credit-team', groupId: gid }] }; });
    assert.equal(r.status, 200); assert.equal(r.body.settings.saml.idpCert, certBody);
    assert.deepEqual((await t.admin('GET', '/api/config')).body.saml, { enabled: true, name: 'ADFS', enforce: false });
    const meta = await fetch(t.base + '/api/auth/saml/metadata').then((x) => x.text());
    assert.match(meta, /AssertionConsumerService[^>]+Location="https:\/\/draw\.bank\.vn\/api\/auth\/saml\/acs"/);
    const acs = 'https://draw.bank.vn/api/auth/saml/acs', audience = 'https://draw.bank.vn/api/auth/saml/metadata';

    const u = t.browser();
    const start = await u('GET', '/api/auth/saml/start');
    assert.equal(start.status, 302); assert.match(start.location!, /^https:\/\/idp\.bank\.vn\/sso\?SAMLRequest=/);
    const id = requestId(start.location!);
    // unsigned: refused
    let post = await u('POST', '/api/auth/saml/acs', undefined, { raw: 'SAMLResponse=' + encodeURIComponent(response({ inResponseTo: id, acs, audience, email: 'an@bank.vn', sign: false })) });
    assert.equal(post.location, '/?oauth=sso-failed');
    // signed by someone else's key: refused
    const forged = response({ inResponseTo: id, acs, audience, email: 'an@bank.vn' }).replace(/./, (c) => c);
    const tampered = Buffer.from(Buffer.from(forged, 'base64').toString('utf8').replace('an@bank.vn</saml:NameID>', 'boss@bank.vn</saml:NameID>')).toString('base64');
    post = await u('POST', '/api/auth/saml/acs', undefined, { raw: 'SAMLResponse=' + encodeURIComponent(tampered) });
    assert.equal(post.location, '/?oauth=sso-failed');
    // the real thing
    const good = response({ inResponseTo: id, acs, audience, email: 'An@Bank.vn', groups: ['credit-team', 'other'] });
    post = await u('POST', '/api/auth/saml/acs', undefined, { raw: 'SAMLResponse=' + encodeURIComponent(good) });
    assert.equal(post.status, 303); assert.equal(post.location, '/?oauth=ok');
    const me = (await u('GET', '/api/auth/me')).body.user;
    assert.equal(me.email, 'an@bank.vn'); assert.equal(me.name, 'Nguyễn Văn SAML');
    const g = (await t.admin('GET', `/api/admin/groups/${gid}`)).body;
    assert.ok(g.members.some((m: any) => m.email === 'an@bank.vn'));
    // the same response again (replay), or one that answers no request: refused
    const v = t.browser();
    post = await v('POST', '/api/auth/saml/acs', undefined, { raw: 'SAMLResponse=' + encodeURIComponent(good) });
    assert.equal(post.location, '/?oauth=sso-failed');
    post = await v('POST', '/api/auth/saml/acs', undefined, { raw: 'SAMLResponse=' + encodeURIComponent(response({ inResponseTo: '_never-asked', acs, audience, email: 'x@bank.vn' })) });
    assert.equal(post.location, '/?oauth=sso-failed');
    // another audience: refused
    const id2 = requestId((await v('GET', '/api/auth/saml/start')).location!);
    post = await v('POST', '/api/auth/saml/acs', undefined, { raw: 'SAMLResponse=' + encodeURIComponent(response({ inResponseTo: id2, acs, audience: 'https://other.app', email: 'x@bank.vn' })) });
    assert.equal(post.location, '/?oauth=sso-failed');
    await t.close();
  });
});

/* ---------------------------------------------------------------- backups */
describe('automatic backups', () => {
  it('slots follow the schedule', () => {
    const d = (s: string) => new Date(s).getTime();
    assert.equal(backupSlot(d('2026-12-03T05:30:00'), 24, 2), d('2026-12-03T02:00:00'));
    assert.equal(backupSlot(d('2026-12-03T01:30:00'), 24, 2), d('2026-12-02T02:00:00'));
    assert.equal(backupSlot(d('2026-12-03T05:30:00'), 6, 2), d('2026-12-03T02:00:00'));
    assert.equal(backupSlot(d('2026-12-03T09:00:00'), 6, 2), d('2026-12-03T08:00:00'));
    const weekly = backupSlot(d('2026-12-03T05:30:00'), 168, 2);
    assert.ok(weekly <= d('2026-12-03T05:30:00') && weekly > d('2026-12-03T05:30:00') - 7 * 86400e3);
  });
  it('write to a folder, are read back and checked, and only the newest are kept', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'isobk-'));
    const t = await server({ backupDir: dir });
    await t.save((s) => { s.backup = { ...s.backup, enabled: true, target: 'folder', folder: 'daily', keep: 2 }; });
    for (let i = 0; i < 3; i++) {
      const run = (await t.admin('POST', '/api/admin/backups/run', {})).body;
      assert.equal(run.ok, true, run.error); assert.equal(run.verified, true); assert.equal(run.counts.users, 1);
      t.tick(1000);
    }
    const files = readdirSync(join(dir, 'daily'));
    assert.equal(files.length, 2);
    const dump = JSON.parse(gunzipSync(readFileSync(join(dir, 'daily', files[0]))).toString());
    assert.equal(dump.format, 'isodraw-backup');
    const list = (await t.admin('GET', '/api/admin/backups')).body;
    assert.equal(list.items.length, 2);
    assert.equal((await t.admin('POST', '/api/admin/backups/verify', { name: list.items[0].name })).body.ok, true);
    assert.equal((await t.admin('POST', '/api/admin/backups/verify', { name: '../../etc/passwd' })).status, 400);
    // a folder name cannot climb out of BACKUP_DIR
    await t.save((s) => { s.backup.folder = '../../tmp'; });
    assert.equal((await t.admin('GET', '/api/admin/settings')).body.settings.backup.folder, 'tmp');
    await t.close();
  });
  it('signs S3 requests (AWS test vector) and stores, lists and prunes in a bucket', async () => {
    const v = signV4({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', headers: { range: 'bytes=0-9' },
      payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', accessKey: 'AKIAIOSFODNN7EXAMPLE',
      secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', amzDate: '20130524T000000Z' });
    assert.match(v.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
    // a tiny S3: PUT / GET / DELETE objects, ListObjectsV2; checks every request is signed
    const objects = new Map<string, Buffer>(); const seen: string[] = [];
    const s3: Server = createServer(async (req: IncomingMessage, res) => {
      const auth = String(req.headers.authorization ?? '');
      if (!/^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/ap-southeast-1\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/.test(auth)) { res.writeHead(403); res.end('<Error><Code>SignatureDoesNotMatch</Code></Error>'); return; }
      const u = new URL(req.url!, 'http://x'); seen.push(req.method + ' ' + u.pathname);
      const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
      if (req.method === 'PUT') { objects.set(decodeURIComponent(u.pathname), Buffer.concat(chunks)); res.end(); return; }
      if (req.method === 'DELETE') { objects.delete(decodeURIComponent(u.pathname)); res.writeHead(204); res.end(); return; }
      if (u.searchParams.get('list-type') === '2') {
        const prefix = '/isobk/' + (u.searchParams.get('prefix') ?? '');
        const rows = [...objects].filter(([k]) => k.startsWith(prefix)).map(([k, b]) => `<Contents><Key>${k.slice(7)}</Key><Size>${b.length}</Size><LastModified>2026-12-03T00:00:00.000Z</LastModified></Contents>`);
        res.end(`<ListBucketResult>${rows.join('')}<IsTruncated>false</IsTruncated></ListBucketResult>`); return;
      }
      const b = objects.get(decodeURIComponent(u.pathname)); if (!b) { res.writeHead(404); res.end(); return; }
      res.end(b);
    });
    await new Promise<void>((r) => s3.listen(0, '127.0.0.1', r));
    const endpoint = `http://127.0.0.1:${(s3.address() as AddressInfo).port}`;
    const t = await server();
    await t.save((s) => { s.backup = { ...s.backup, enabled: true, target: 's3', keep: 1, s3: { endpoint, region: 'ap-southeast-1', bucket: 'isobk', prefix: 'isodraw', accessKey: 'AK', secretKey: 'SK', pathStyle: true } }; });
    const one = (await t.admin('POST', '/api/admin/backups/run', {})).body;
    assert.equal(one.ok, true, one.error); assert.match(one.where, /^s3:\/\/isobk\/isodraw\//);
    t.tick(2000);
    const two = (await t.admin('POST', '/api/admin/backups/run', {})).body;
    assert.equal(two.ok, true, two.error); assert.equal(two.removed, 1);
    assert.deepEqual([...objects.keys()], ['/isobk/isodraw/' + two.name]);
    assert.ok(seen.some((x) => x.startsWith('DELETE ')));
    // wrong keys: the run reports the S3 error
    await t.save((s) => { s.backup.s3.accessKey = 'WRONG'; });
    const bad = (await t.admin('POST', '/api/admin/backups/run', {})).body;
    assert.equal(bad.ok, false); assert.match(bad.error, /S3 PUT 403 SignatureDoesNotMatch/);
    await t.close(); s3.close();
  });
});

/* ---------------------------------------------------------------- alerts */
describe('alerts', () => {
  it('a test reaches the webhook; Teams gets a card, Slack-style hooks get text', async () => {
    const got: { path: string; body: any }[] = [];
    const hook: Server = createServer(async (req, res) => { const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer); got.push({ path: req.url!, body: JSON.parse(Buffer.concat(chunks).toString()) }); res.end('ok'); });
    await new Promise<void>((r) => hook.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(hook.address() as AddressInfo).port}/services/T1`;
    const t = await server();
    assert.equal((await t.admin('POST', '/api/admin/alerts/test', {})).body.ok, false, 'nothing to send to yet');
    await t.save((s) => { s.alerts = { ...s.alerts, enabled: true, webhook: url }; });
    const r = (await t.admin('POST', '/api/admin/alerts/test', {})).body;
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(got.length, 1); assert.match(got[0].body.text, /Test alert/);
    const now = (await t.admin('GET', '/api/admin/alerts/check')).body.now;
    assert.equal(now.db_down, null); assert.equal(now.cache_down, null); assert.equal(now.errors, null);
    await t.close(); hook.close();
  });
});
