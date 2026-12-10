/** Company sign-in (OpenID Connect) against a fake provider: discovery, PKCE, signed ID token,
 *  account creation and linking, group mapping, enforcement and the masked client secret. */
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer, type AddressInfo, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp, defaultConfig } from '../src/app.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
let idp: Server, app: Server, idpBase = '', base = '';
const codes = new Map<string, { nonce: string; challenge: string; claims: Record<string, unknown> }>();
let nextClaims: Record<string, unknown> = {};
let tamper = false;
const jwt = (claims: Record<string, unknown>) => {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const s = sign('sha256', Buffer.from(h + '.' + p), privateKey).toString('base64url');
  return `${h}.${p}.${tamper ? s.slice(0, -4) + 'AAAA' : s}`;
};
const store = new MemoryStore(), cache = new MemoryCache();

before(async () => {
  idp = createServer(async (req, res) => {
    const u = new URL(req.url!, idpBase);
    const out = (code: number, body: unknown, headers: Record<string, string> = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (u.pathname === '/realm/.well-known/openid-configuration') return out(200, { issuer: idpBase + '/realm', authorization_endpoint: idpBase + '/auth', token_endpoint: idpBase + '/token', jwks_uri: idpBase + '/jwks' });
    if (u.pathname === '/jwks') return out(200, { keys: [jwk] });
    if (u.pathname === '/auth') {
      const code = 'c' + Math.random().toString(36).slice(2);
      codes.set(code, { nonce: u.searchParams.get('nonce')!, challenge: u.searchParams.get('code_challenge')!, claims: nextClaims });
      res.writeHead(302, { Location: `${u.searchParams.get('redirect_uri')}?code=${code}&state=${u.searchParams.get('state')}` }); return res.end();
    }
    if (u.pathname === '/token') {
      let body = ''; for await (const ch of req) body += ch;
      const f = new URLSearchParams(body), c = codes.get(f.get('code')!);
      if (!c || createHash('sha256').update(f.get('code_verifier')!).digest('base64url') !== c.challenge || f.get('client_secret') !== 'shh') return out(400, { error: 'invalid_grant' });
      return out(200, { access_token: 'at', id_token: jwt({ iss: idpBase + '/realm', aud: 'iso-draw', exp: Math.floor(Date.now() / 1000) + 300, nonce: c.nonce, ...c.claims }) });
    }
    out(404, {});
  });
  await new Promise<void>((r) => idp.listen(0, '127.0.0.1', r));
  idpBase = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;
  app = createServer(createApp(store, cache, defaultConfig({ adminEmails: ['boss@bank.vn'] })));
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});
after(async () => { await new Promise<void>((r) => app.close(() => r())); await new Promise<void>((r) => idp.close(() => r())); });

function browser() {
  const jar = new Map<string, string>();
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const keep = (res: Response) => { for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) jar.set(k, v); else jar.delete(k); } };
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', Cookie: cookie() }, body: body === undefined ? undefined : JSON.stringify(body) });
    keep(res); return { status: res.status, body: await res.json().catch(() => null) };
  };
  /** the whole redirect dance, like a browser: app → provider → app */
  const ssoSignIn = async () => {
    let res = await fetch(base + '/api/auth/oidc/start', { redirect: 'manual', headers: { Cookie: cookie() } }); keep(res);
    const toIdp = res.headers.get('location')!;
    res = await fetch(toIdp, { redirect: 'manual' });
    const back = new URL(res.headers.get('location')!);
    res = await fetch(base + back.pathname + back.search, { redirect: 'manual', headers: { Cookie: cookie() } }); keep(res);
    return { location: res.headers.get('location'), toIdp };
  };
  return { api, ssoSignIn };
}

describe('company sign-in (OpenID Connect)', () => {
  const boss = browser();
  let losGroup = '';
  before(async () => {
    await boss.api('POST', '/api/auth/register', { email: 'boss@bank.vn', password: 'secret123' });
    losGroup = (await boss.api('POST', '/api/admin/groups', { name: 'LOS' })).body.group.id;
    const s = (await boss.api('GET', '/api/admin/settings')).body.settings;
    s.sso = { ...s.sso, enabled: true, name: 'Keycloak', issuer: idpBase + '/realm', clientId: 'iso-draw', clientSecret: 'shh', groupMap: [{ claim: 'grp-los-123', groupId: losGroup }], syncGroups: true };
    assert.equal((await boss.api('PUT', '/api/admin/settings', { settings: s })).status, 200);
  });

  it('the secret never comes back to the browser, and saving the mask keeps it', async () => {
    const s = (await boss.api('GET', '/api/admin/settings')).body.settings;
    assert.equal(s.sso.clientSecret, '••••••••');
    s.sso.name = 'Keycloak';
    await boss.api('PUT', '/api/admin/settings', { settings: s });
    const cfg = (await boss.api('GET', '/api/config')).body;
    assert.deepEqual(cfg.sso, { enabled: true, name: 'Keycloak', enforce: false });
    assert.equal(JSON.stringify(cfg).includes('shh'), false);
  });

  it('signs a new person in, with PKCE and nonce, and puts them in the mapped group', async () => {
    nextClaims = { sub: 'kc-1', email: 'Lan@Bank.vn', name: 'Nguyễn Lan', groups: ['/grp-los-123', 'other'] };
    const b = browser();
    const r = await b.ssoSignIn();
    assert.match(r.toIdp, /code_challenge_method=S256/); assert.match(r.toIdp, /nonce=/);
    assert.equal(r.location, '/?oauth=ok');
    const me = (await b.api('GET', '/api/auth/me')).body.user;
    assert.equal(me.email, 'lan@bank.vn'); assert.equal(me.name, 'Nguyễn Lan'); assert.equal(me.verified, true);
    const members = (await boss.api('GET', `/api/admin/groups/${losGroup}`)).body.members;
    assert.deepEqual(members.map((m: { email: string }) => m.email), ['lan@bank.vn']);
    // the next sign-in without the group claim takes them out (syncGroups)
    nextClaims = { sub: 'kc-1', email: 'lan@bank.vn', groups: [] };
    assert.equal((await browser().ssoSignIn()).location, '/?oauth=ok');
    assert.equal((await boss.api('GET', `/api/admin/groups/${losGroup}`)).body.members.length, 0);
  });

  it('refuses a forged token and a missing state', async () => {
    tamper = true;
    nextClaims = { sub: 'kc-2', email: 'evil@bank.vn' };
    assert.equal((await browser().ssoSignIn()).location, '/?oauth=sso-failed');
    tamper = false;
    const res = await fetch(base + '/api/auth/oidc/callback?code=x&state=y', { redirect: 'manual' });
    assert.equal(res.headers.get('location'), '/?oauth=sso-failed');
    assert.equal(await store.getUserByEmail('evil@bank.vn'), null);
  });

  it('enforced: passwords only for admins', async () => {
    const s = (await boss.api('GET', '/api/admin/settings')).body.settings;
    s.sso.enforce = true;
    await boss.api('PUT', '/api/admin/settings', { settings: s });
    const u = browser();
    await store.createUser({ id: 'u_pw', email: 'pw@bank.vn', name: 'Pw', passwordHash: 'x', createdAt: Date.now() });
    const r = await u.api('POST', '/api/auth/login', { email: 'pw@bank.vn', password: 'whatever1' });
    assert.equal(r.status, 403); assert.equal(r.body.code, 'sso_only');
    assert.equal((await u.api('POST', '/api/auth/register', { email: 'new@bank.vn', password: 'secret123' })).status, 403);
    assert.equal((await browser().api('POST', '/api/auth/login', { email: 'boss@bank.vn', password: 'secret123' })).status, 200);
  });
});
