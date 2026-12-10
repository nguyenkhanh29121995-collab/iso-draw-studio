import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createServer as createTcpServer, type AddressInfo, type Server as TcpServer } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp, defaultConfig } from '../src/app.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';
import { base32Encode, hotp, totpAt, verifyTotp } from '../src/totp.js';

let server: Server, base = '', clock = Date.parse('2026-11-28T10:00:00Z');
const store = new MemoryStore(), cache = new MemoryCache();

before(async () => {
  server = createServer(createApp(store, cache, defaultConfig({ now: () => clock, autoVersionMinutes: 10 })));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => new Promise<void>((r) => server.close(() => r())));

/** tiny client with its own cookie jar */
function client() {
  let cookie = '';
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, {
      method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
}
const doc = (title = 'A') => ({ schemaVersion: 5, id: 'd', name: title, pages: [{ id: 'p1', name: 'Page 1', nodes: [], edges: [], layers: [] }] });

describe('auth', () => {
  it('registers, reads me, logs out and back in', async () => {
    const a = client();
    assert.equal((await a('GET', '/api/auth/me')).status, 401);
    const r = await a('POST', '/api/auth/register', { email: 'An@Example.com', password: 'secret123', name: 'An' });
    assert.equal(r.status, 201); assert.equal(r.body.user.email, 'an@example.com');
    assert.equal((await a('GET', '/api/auth/me')).body.user.name, 'An');
    assert.equal((await a('POST', '/api/auth/logout')).status, 200);
    assert.equal((await a('GET', '/api/auth/me')).status, 401);
    assert.equal((await a('POST', '/api/auth/login', { email: 'an@example.com', password: 'wrong-pass1' })).status, 401);
    assert.equal((await a('POST', '/api/auth/login', { email: 'AN@example.com', password: 'secret123' })).status, 200);
    assert.equal((await a('GET', '/api/auth/me')).status, 200);
    // password hash never leaves the server
    assert.equal(JSON.stringify((await a('GET', '/api/auth/me')).body).includes('scrypt'), false);
  });
  it('validates input and rejects duplicates', async () => {
    const a = client();
    assert.equal((await a('POST', '/api/auth/register', { email: 'bad', password: 'secret123' })).status, 422);
    assert.equal((await a('POST', '/api/auth/register', { email: 'x@y.io', password: 'short' })).status, 422);
    assert.equal((await a('POST', '/api/auth/register', { email: 'x@y.io', password: 'onlyletters' })).status, 422);
    assert.equal((await a('POST', '/api/auth/register', { email: 'an@example.com', password: 'secret123' })).status, 409);
  });
  it('creates a guest session that syncs projects, and upgrades it on register', async () => {
    const g = client();
    const r = await g('POST', '/api/auth/guest');
    assert.equal(r.status, 201); assert.equal(r.body.user.guest, true); assert.equal(r.body.user.name, 'Guest');
    // same cookie → same guest, not a second account
    const again = await g('POST', '/api/auth/guest');
    assert.equal(again.body.user.id, r.body.user.id);
    // guests can save projects
    const made = await g('POST', '/api/projects', { id: 'guest-p1', name: 'Guest work', data: doc('Guest work') });
    assert.equal(made.status, 201);
    // registering upgrades the guest in place: the project stays, email/name change
    const up = await g('POST', '/api/auth/register', { email: 'guest-up@example.com', password: 'secret123', name: 'Thu' });
    assert.equal(up.status, 201); assert.equal(up.body.user.id, r.body.user.id); assert.equal(up.body.user.guest, false);
    const me = await g('GET', '/api/auth/me');
    assert.equal(me.body.user.email, 'guest-up@example.com'); assert.equal(me.body.user.guest, false);
    const list = await g('GET', '/api/projects');
    assert.equal(list.body.projects.some((p: { id: string }) => p.id === 'guest-p1'), true);
    // and they can sign back in with the new credentials
    await g('POST', '/api/auth/logout');
    assert.equal((await g('POST', '/api/auth/login', { email: 'guest-up@example.com', password: 'secret123' })).status, 200);
  });
  it('blocks state-changing calls without the CSRF header', async () => {
    const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 403);
    const f = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'isodraw' }, body: 'a=1' });
    assert.equal(f.status, 415);
  });
  it('rate-limits repeated failed logins for one email', async () => {
    const a = client(); let last = 0;
    for (let i = 0; i < 12; i++) last = (await a('POST', '/api/auth/login', { email: 'victim@example.com', password: 'nope12345' })).status;
    assert.equal(last, 429);
  });
});

describe('projects', () => {
  const owner = client(), other = client();
  let id = '';
  before(async () => {
    await owner('POST', '/api/auth/register', { email: 'owner@example.com', password: 'secret123', name: 'Owner' });
    await other('POST', '/api/auth/register', { email: 'other@example.com', password: 'secret123', name: 'Other' });
  });
  it('creates, lists (cached) and reads with ETag', async () => {
    const c = await owner('POST', '/api/projects', { name: 'Shop', data: doc('Shop') });
    assert.equal(c.status, 201); id = c.body.id;
    const l1 = await owner('GET', '/api/projects'); assert.equal(l1.body.projects[0].name, 'Shop'); assert.equal(l1.body.cached, undefined);
    const l2 = await owner('GET', '/api/projects'); assert.equal(l2.body.cached, true);
    const g = await owner('GET', '/api/projects/' + id);
    assert.equal(g.body.version, 1); assert.equal(g.body.role, 'owner');
    const etag = g.headers.get('etag')!;
    assert.equal((await owner('GET', '/api/projects/' + id, undefined, { 'If-None-Match': etag })).status, 304);
  });
  it('rejects invalid documents and hides projects from strangers', async () => {
    assert.equal((await owner('POST', '/api/projects', { name: 'x', data: { nope: 1 } })).status, 422);
    assert.equal((await other('GET', '/api/projects/' + id)).status, 404);
    assert.equal((await client()('GET', '/api/projects/' + id)).status, 401);
    assert.equal((await other('PUT', '/api/projects/' + id, { data: doc(), baseVersion: 1 })).status, 404);
  });
  it('saves with optimistic concurrency and invalidates caches', async () => {
    const s = await owner('PUT', '/api/projects/' + id, { name: 'Shop v2', data: doc('v2'), baseVersion: 1 });
    assert.equal(s.status, 200); assert.equal(s.body.version, 2);
    const stale = await owner('PUT', '/api/projects/' + id, { data: doc('stale'), baseVersion: 1 });
    assert.equal(stale.status, 409); assert.equal(stale.body.currentVersion, 2);
    const l = await owner('GET', '/api/projects'); assert.equal(l.body.projects[0].name, 'Shop v2'); assert.equal(l.body.cached, undefined);
    assert.equal((await owner('GET', '/api/projects/' + id)).body.data.name, 'v2');
  });
  it('keeps version snapshots (auto every N minutes, manual with label) and restores', async () => {
    let v = await owner('GET', `/api/projects/${id}/versions`);
    assert.equal(v.body.versions.length, 1); // "Created"; v2 came < 10 min later
    clock += 11 * 60e3;
    await owner('PUT', '/api/projects/' + id, { data: doc('v3'), baseVersion: 2 });
    clock += 1000;
    await owner('POST', `/api/projects/${id}/versions`, { label: 'Before review' });
    v = await owner('GET', `/api/projects/${id}/versions`);
    assert.deepEqual(v.body.versions.map((x: { label: string | null }) => x.label), ['Before review', null, 'Created']);
    assert.equal(v.body.versions[0].authorName, 'Owner');
    const first = v.body.versions[2];
    const r = await owner('POST', `/api/projects/${id}/versions/${first.id}/restore`);
    assert.equal(r.status, 200); assert.equal(r.body.version, 4);
    assert.equal((await owner('GET', '/api/projects/' + id)).body.data.name, 'Shop');
  });
  it('shares: view links work signed out, edit links add a member who can save', async () => {
    const view = await owner('POST', `/api/projects/${id}/shares`, { role: 'view' });
    assert.equal(view.status, 201); assert.match(view.body.url, /\?share=/);
    const anon = await client()('GET', '/api/share/' + view.body.token);
    assert.equal(anon.status, 200); assert.equal(anon.body.role, 'view'); assert.equal(anon.body.signedIn, false);
    // viewer can read but not write
    await other('GET', '/api/share/' + view.body.token);
    assert.equal((await other('GET', '/api/projects/' + id)).body.role, 'view');
    assert.equal((await other('PUT', '/api/projects/' + id, { data: doc(), baseVersion: 4 })).status, 403);
    // edit link upgrades the membership
    const edit = await owner('POST', `/api/projects/${id}/shares`, { role: 'edit', expiresInDays: 7 });
    assert.equal((await other('GET', '/api/share/' + edit.body.token)).body.role, 'edit');
    const ed = await other('PUT', '/api/projects/' + id, { data: doc('by other'), baseVersion: 4 });
    assert.equal(ed.body.version, 5, JSON.stringify(ed.body));
    assert.ok((await other('GET', '/api/projects')).body.projects.some((p: { id: string; role: string }) => p.id === id && p.role === 'edit'));
    // only the owner manages links; revoking works; expiry is enforced
    assert.equal((await other('GET', `/api/projects/${id}/shares`)).status, 403);
    const list = await owner('GET', `/api/projects/${id}/shares`);
    assert.equal(list.body.shares.length, 2); assert.equal(list.body.members[0].name, 'Other');
    assert.equal((await owner('DELETE', `/api/projects/${id}/shares/${view.body.id}`)).status, 200);
    assert.equal((await client()('GET', '/api/share/' + view.body.token)).status, 404);
    clock += 8 * 86400e3;
    assert.equal((await client()('GET', '/api/share/' + edit.body.token)).status, 410);
  });
  it('shares online cursors only with authorized project members and expires them', async () => {
    const endpoint = `/api/projects/${id}/presence`;
    assert.equal((await client()('POST', endpoint, { client: 'anonymous', pageId: 'p1' })).status, 401);
    assert.equal((await owner('POST', endpoint, { client: 'owner-tab', pageId: 'p1', x: 20, y: 40 })).status, 200);
    const result = await other('POST', endpoint, { client: 'other-tab', pageId: 'p1' });
    assert.equal(result.status, 200);
    assert.equal(result.body.version, 5);
    assert.deepEqual(result.body.peers.map((peer: { name: string; x: number; y: number }) => [peer.name, peer.x, peer.y]), [['Owner', 20, 40]]);
    clock += 13000;
    assert.equal((await other('POST', endpoint, { client: 'other-tab', pageId: 'p1' })).body.peers.length, 0);
  });
  it('trash: soft delete, restore, purge (owner only)', async () => {
    assert.equal((await other('DELETE', '/api/projects/' + id)).status, 403);
    assert.equal((await owner('DELETE', '/api/projects/' + id)).status, 200);
    assert.equal((await owner('GET', '/api/projects')).body.projects.length, 0);
    assert.equal((await owner('GET', '/api/projects?trash=1')).body.projects.length, 1);
    assert.equal((await other('GET', '/api/projects/' + id)).status, 410);
    assert.equal((await owner('POST', `/api/projects/${id}/restore`)).status, 200);
    assert.equal((await owner('GET', '/api/projects')).body.projects.length, 1);
    assert.equal((await owner('DELETE', `/api/projects/${id}/purge`)).status, 409);
    await owner('DELETE', '/api/projects/' + id);
    assert.equal((await owner('DELETE', `/api/projects/${id}/purge`)).status, 200);
    assert.equal((await owner('GET', '/api/projects/' + id)).status, 404);
    assert.equal(store.versions.filter((v) => v.projectId === id).length, 0);
  });
  it('reports health and 404/405 for unknown routes', async () => {
    const h = await client()('GET', '/api/health');
    assert.equal(h.body.db, true); assert.equal(h.body.cache, true);
    assert.equal((await client()('GET', '/api/nope')).status, 404);
    assert.equal((await owner('PUT', '/api/health', {})).status, 405);
  });
});

describe('cache', () => {
  it('expires entries and evicts least-recently-used', async () => {
    let t = 0; const c = new MemoryCache(2, () => t);
    await c.set('a', '1', 10); await c.set('b', '2', 10);
    await c.get('a'); await c.set('c', '3', 10); // evicts b (least recently used)
    assert.equal(await c.get('b'), null); assert.equal(await c.get('a'), '1');
    t = 11_000; assert.equal(await c.get('a'), null);
    assert.equal(await c.incr('n', 5), 1); assert.equal(await c.incr('n', 5), 2);
  });
});

describe('oauth sign-in', () => {
  let fake: Server, fakeBase = '', app: Server, appBase = '';
  const profile: { id: string; name: string; email: string | null } = { id: 'gh-1', name: 'Octo Cat', email: 'octo@example.com' };
  const oStore = new MemoryStore(), oCache = new MemoryCache();

  before(async () => {
    fake = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/token') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ access_token: 'tok-1' })); return; }
      if (req.url === '/user') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(profile)); return; }
      if (req.url === '/emails') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify([{ email: 'fallback@example.com', primary: true, verified: true }])); return; }
      res.statusCode = 404; res.end('{}');
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    fakeBase = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    app = createServer(createApp(oStore, oCache, defaultConfig({
      oauth: { github: { clientId: 'cid', clientSecret: 'sec', authUrl: fakeBase + '/auth', tokenUrl: fakeBase + '/token', userUrl: fakeBase + '/user', emailsUrl: fakeBase + '/emails' } }
    })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    appBase = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  after(async () => { await new Promise<void>((r) => app.close(() => r())); await new Promise<void>((r) => fake.close(() => r())); });

  /** cookie-jar fetch that never follows redirects */
  function jarClient() {
    const jar = new Map<string, string>();
    const hit = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(appBase + path, {
        method, redirect: 'manual',
        headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'X-Requested-With': 'isodraw', ...(jar.size ? { Cookie: [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ') } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      for (const line of res.headers.getSetCookie?.() ?? []) { const [kv] = line.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i), kv.slice(i + 1)); }
      const text = await res.text();
      let parsed = null; try { parsed = text ? JSON.parse(text) : null; } catch { /* redirects have no body */ }
      return { status: res.status, body: parsed, location: res.headers.get('location') ?? '' };
    };
    return hit;
  }
  const runFlow = async (hit: ReturnType<typeof jarClient>) => {
    const start = await hit('GET', '/api/auth/oauth/github');
    assert.equal(start.status, 302);
    const state = new URL(start.location).searchParams.get('state');
    assert.ok(state, 'authorize URL carries a state');
    const done = await hit('GET', `/api/auth/oauth/github/callback?code=abc&state=${state}`);
    assert.equal(done.status, 302); assert.equal(done.location, '/?oauth=ok');
  };

  it('lists configured providers', async () => {
    const hit = jarClient();
    assert.deepEqual((await hit('GET', '/api/auth/providers')).body, { providers: ['github'] });
  });
  it('signs in via the provider, then recognises the same identity again', async () => {
    const a = jarClient();
    await runFlow(a);
    const me1 = await a('GET', '/api/auth/me');
    assert.equal(me1.body.user.email, 'octo@example.com'); assert.equal(me1.body.user.guest, false);
    const b = jarClient(); // a fresh "browser", same GitHub identity
    await runFlow(b);
    assert.equal((await b('GET', '/api/auth/me')).body.user.id, me1.body.user.id);
  });
  it('rejects a callback whose state does not match', async () => {
    const a = jarClient();
    await a('GET', '/api/auth/oauth/github');
    const done = await a('GET', '/api/auth/oauth/github/callback?code=abc&state=wrong');
    assert.equal(done.status, 302); assert.equal(done.location, '/?oauth=failed');
  });
  it('upgrades a guest in place, keeping its projects', async () => {
    const a = jarClient();
    assert.equal((await a('POST', '/api/auth/guest')).status, 201);
    assert.equal((await a('POST', '/api/projects', { id: 'oauth-p1', name: 'Guest drawing', data: doc('Guest drawing') })).status, 201);
    profile.id = 'gh-2'; profile.email = 'new-person@example.com'; profile.name = 'New Person';
    await runFlow(a);
    const me = await a('GET', '/api/auth/me');
    assert.equal(me.body.user.email, 'new-person@example.com'); assert.equal(me.body.user.guest, false);
    const list = await a('GET', '/api/projects');
    assert.equal(list.body.projects.some((p: { id: string }) => p.id === 'oauth-p1'), true);
  });
});

describe('password reset', () => {
  let smtp: TcpServer, app: Server, appBase = '';
  const inbox: string[] = [];
  const store2 = new MemoryStore(), cache2 = new MemoryCache();

  before(async () => {
    smtp = createTcpServer((sock) => {
      let data = '', inData = false;
      sock.write('220 fake ESMTP\r\n');
      sock.on('data', (d) => {
        data += d.toString();
        let i;
        while ((i = data.indexOf('\r\n')) >= 0) {
          const line = data.slice(0, i); data = data.slice(i + 2);
          if (inData) {
            if (line === '.') { inData = false; sock.write('250 queued\r\n'); }
            else inbox.push(line.startsWith('..') ? line.slice(1) : line);
            continue;
          }
          const cmd = line.toUpperCase();
          if (cmd.startsWith('EHLO')) sock.write('250-fake\r\n250 OK\r\n');
          else if (cmd.startsWith('MAIL') || cmd.startsWith('RCPT')) sock.write('250 OK\r\n');
          else if (cmd.startsWith('DATA')) { inData = true; sock.write('354 go\r\n'); }
          else if (cmd.startsWith('QUIT')) { sock.write('221 bye\r\n'); sock.end(); }
          else sock.write('250 OK\r\n');
        }
      });
    });
    await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
    const smtpPort = (smtp.address() as AddressInfo).port;
    app = createServer(createApp(store2, cache2, defaultConfig({ smtpUrl: `smtp://127.0.0.1:${smtpPort}?tls=none` })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    appBase = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  after(async () => { await new Promise<void>((r) => app.close(() => r())); await new Promise<void>((r) => smtp.close(() => r())); });

  const hit = async (method: string, path: string, body?: unknown, cookie?: string) => {
    const res = await fetch(appBase + path, {
      method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json().catch(() => null), cookies: res.headers.getSetCookie?.() ?? [] };
  };

  it('emails a working one-time reset link and signs the user in with the new password', async () => {
    await hit('POST', '/api/auth/register', { email: 'maya@example.com', password: 'oldpass12', name: 'Maya' });
    const forgot = await hit('POST', '/api/auth/forgot', { email: 'maya@example.com' });
    assert.equal(forgot.status, 200); assert.equal(forgot.body.delivery, 'smtp');
    const link = inbox.find((l) => l.includes('/?reset='));
    assert.ok(link, 'reset link was emailed');
    const token = link!.split('?reset=')[1].split(/\s/)[0].trim();
    const reset = await hit('POST', '/api/auth/reset', { token, password: 'newpass34' });
    assert.equal(reset.status, 200); assert.equal(reset.body.user.email, 'maya@example.com');
    // token is single-use
    assert.equal((await hit('POST', '/api/auth/reset', { token, password: 'again5678' })).status, 400);
    // old password out, new password in
    assert.equal((await hit('POST', '/api/auth/login', { email: 'maya@example.com', password: 'oldpass12' })).status, 401);
    assert.equal((await hit('POST', '/api/auth/login', { email: 'maya@example.com', password: 'newpass34' })).status, 200);
  });
  it('answers the same for unknown emails and lets a signed-in user change their password', async () => {
    assert.equal((await hit('POST', '/api/auth/forgot', { email: 'nobody@example.com' })).status, 200);
    const reg = await hit('POST', '/api/auth/register', { email: 'linh@example.com', password: 'firstpw12', name: 'Linh' });
    const sid = reg.cookies.map((x: string) => x.split(';')[0]).join('; ');
    assert.equal((await hit('POST', '/api/auth/password', { current: 'wrongpw00', next: 'secondpw34' }, sid)).status, 403);
    assert.equal((await hit('POST', '/api/auth/password', { current: 'firstpw12', next: 'secondpw34' }, sid)).status, 200);
    assert.equal((await hit('POST', '/api/auth/login', { email: 'linh@example.com', password: 'secondpw34' })).status, 200);
  });
});

describe('email verification + admin', () => {
  let smtp: TcpServer, app: Server, appBase = '';
  const inbox: string[] = [];
  const store3 = new MemoryStore(), cache3 = new MemoryCache();

  before(async () => {
    smtp = createTcpServer((sock) => {
      let data = '', inData = false;
      sock.write('220 fake ESMTP\r\n');
      sock.on('data', (d) => {
        data += d.toString(); let i;
        while ((i = data.indexOf('\r\n')) >= 0) {
          const line = data.slice(0, i); data = data.slice(i + 2);
          if (inData) { if (line === '.') { inData = false; sock.write('250 queued\r\n'); } else inbox.push(line); continue; }
          const cmd = line.toUpperCase();
          if (cmd.startsWith('EHLO')) sock.write('250-fake\r\n250 OK\r\n');
          else if (cmd.startsWith('DATA')) { inData = true; sock.write('354 go\r\n'); }
          else if (cmd.startsWith('QUIT')) { sock.write('221 bye\r\n'); sock.end(); }
          else sock.write('250 OK\r\n');
        }
      });
    });
    await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
    app = createServer(createApp(store3, cache3, defaultConfig({
      smtpUrl: `smtp://127.0.0.1:${(smtp.address() as AddressInfo).port}?tls=none`,
      adminEmails: ['boss@example.com']
    })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    appBase = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  after(async () => { await new Promise<void>((r) => app.close(() => r())); await new Promise<void>((r) => smtp.close(() => r())); });

  function session() {
    const jar = new Map<string, string>();
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(appBase + path, {
        method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(jar.size ? { Cookie: [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ') } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      for (const line of res.headers.getSetCookie?.() ?? []) { const [kv] = line.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i), kv.slice(i + 1)); }
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  }
  const lastToken = (kind: string) => {
    const line = [...inbox].reverse().find((l) => l.includes('/?' + kind + '='));
    return line ? line.split('?' + kind + '=')[1].split(/\s/)[0].trim() : null;
  };

  it('locks sharing until the emailed link is opened', async () => {
    const a = session();
    const reg = await a('POST', '/api/auth/register', { email: 'van@example.com', password: 'secret123', name: 'Vân' });
    assert.equal(reg.body.verification, 'sent'); assert.equal(reg.body.user.verified, false);
    await a('POST', '/api/projects', { id: 'v-p1', name: 'Mine', data: doc('Mine') });
    const blocked = await a('POST', '/api/projects/v-p1/shares', { role: 'view' });
    assert.equal(blocked.status, 403);
    const token = lastToken('verify');
    assert.ok(token, 'verification mail arrived');
    const ok = await a('POST', '/api/auth/verify', { token });
    assert.equal(ok.status, 200); assert.equal(ok.body.user.verified, true);
    assert.equal((await a('POST', '/api/projects/v-p1/shares', { role: 'view' })).status, 201);
  });

  it('emails a share invite with a working link', async () => {
    const a = session();
    await a('POST', '/api/auth/register', { email: 'inviter@example.com', password: 'secret123', name: 'Inviter' });
    await a('POST', '/api/projects', { id: 'inv-p1', name: 'Team map', data: doc('Team map') });
    // unverified → blocked
    assert.equal((await a('POST', '/api/projects/inv-p1/invite', { email: 'friend@example.com', role: 'edit' })).status, 403);
    const token = lastToken('verify'); await a('POST', '/api/auth/verify', { token });
    const sent = await a('POST', '/api/projects/inv-p1/invite', { email: 'friend@example.com', role: 'edit', message: 'Xem giúp mình nhé' });
    assert.equal(sent.status, 201); assert.equal(sent.body.delivery, 'smtp');
    const link = [...inbox].reverse().find((l) => l.includes('/?share='));
    assert.ok(link, 'invite mail carries the share link');
    assert.ok(inbox.some((l) => l.includes('Team map')), 'mail names the project');
    // the mailed link resolves to a real share token
    const shareToken = link!.split('?share=')[1].split(/\s/)[0];
    assert.ok(shareToken.length >= 20);
    assert.equal((await a('POST', '/api/projects/inv-p1/invite', { email: 'not-an-email' })).status, 400);
  });

  it('admin sees stats and can disable a user, which blocks their sign-in', async () => {
    const boss = session(), mallory = session();
    await boss('POST', '/api/auth/register', { email: 'boss@example.com', password: 'secret123', name: 'Boss' });
    const bossToken = lastToken('verify'); await boss('POST', '/api/auth/verify', { token: bossToken });
    await mallory('POST', '/api/auth/register', { email: 'mallory@example.com', password: 'secret123', name: 'Mallory' });
    // non-admin is refused
    assert.equal((await mallory('GET', '/api/admin/stats')).status, 403);
    const stats = await boss('GET', '/api/admin/stats');
    assert.equal(stats.status, 200); assert.ok(stats.body.stats.users >= 3);
    const users = await boss('GET', '/api/admin/users');
    const m = users.body.users.find((u: { email: string }) => u.email === 'mallory@example.com');
    assert.ok(m && m.disabled === false);
    // disable → login refused; self-disable refused
    assert.equal((await boss('POST', `/api/admin/users/${m.id}/disable`, { disabled: true })).status, 200);
    assert.equal((await session()('POST', '/api/auth/login', { email: 'mallory@example.com', password: 'secret123' })).status, 403);
    const me = users.body.users.find((u: { email: string }) => u.email === 'boss@example.com');
    assert.equal((await boss('POST', `/api/admin/users/${me.id}/disable`, { disabled: true })).status, 400);
    // re-enable → login works again
    await boss('POST', `/api/admin/users/${m.id}/disable`, { disabled: false });
    assert.equal((await session()('POST', '/api/auth/login', { email: 'mallory@example.com', password: 'secret123' })).status, 200);
  });
});

describe('metrics + security headers', () => {
  it('serves /api/metrics with the token, refuses without, and sets security headers', async () => {
    const store5 = new MemoryStore(), cache5 = new MemoryCache();
    const app = createServer(createApp(store5, cache5, defaultConfig({ metricsToken: 'scrape-me' })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    try {
      assert.equal((await fetch(base + '/api/metrics')).status, 403);
      const ok = await fetch(base + '/api/metrics', { headers: { 'X-Metrics-Token': 'scrape-me' } });
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.ok(body.requests >= 1); assert.ok(typeof body.rssBytes === 'number');
      const prom = await fetch(base + '/api/metrics?format=prometheus&token=scrape-me');
      assert.match(await prom.text(), /isodraw_requests_total \d+/);
      // security headers on a page response
      const page = await fetch(base + '/api/health');
      assert.equal(page.headers.get('x-frame-options'), 'DENY');
      assert.equal(page.headers.get('referrer-policy'), 'same-origin');
    } finally { await new Promise<void>((r) => app.close(() => r())); }
  });
});

describe('ai diagram generation', () => {
  let fakeAi: Server, app: Server, appBase = '';
  const store4 = new MemoryStore(), cache4 = new MemoryCache();
  let lastPrompt = '', dbmlReply = '';

  before(async () => {
    fakeAi = createServer(async (req, res) => {
      let body = ''; for await (const chunk of req) body += chunk;
      lastPrompt = JSON.parse(body).messages?.at(-1)?.content ?? '';
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: dbmlReply || 'Sure! Here you go:\n```mermaid\nflowchart LR\n  u[User] --> api[API]\n  api --> db[(Postgres)]\n```\nHope that helps!' } }] }));
    });
    await new Promise<void>((r) => fakeAi.listen(0, '127.0.0.1', r));
    app = createServer(createApp(store4, cache4, defaultConfig({
      ai: { provider: 'openai', apiKey: 'test-key', baseUrl: `http://127.0.0.1:${(fakeAi.address() as AddressInfo).port}` }
    })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    appBase = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  after(async () => { await new Promise<void>((r) => app.close(() => r())); await new Promise<void>((r) => fakeAi.close(() => r())); });

  const hit = async (method: string, path: string, body?: unknown, cookie?: string) => {
    const res = await fetch(appBase + path, {
      method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json().catch(() => null), cookies: res.headers.getSetCookie?.() ?? [] };
  };

  it('reports enabled and returns clean mermaid for signed-in users only', async () => {
    assert.deepEqual((await hit('GET', '/api/ai/status')).body, { enabled: true, provider: 'openai' });
    assert.equal((await hit('POST', '/api/ai/diagram', { prompt: 'users call an api backed by postgres' })).status, 401);
    const g = await hit('POST', '/api/auth/guest');
    const sid = g.cookies.map((x: string) => x.split(';')[0]).join('; ');
    const r = await hit('POST', '/api/ai/diagram', { prompt: 'users call an api backed by postgres' }, sid);
    assert.equal(r.status, 200);
    assert.ok(r.body.mermaid.startsWith('flowchart LR'), 'fences and chatter stripped');
    assert.ok(r.body.mermaid.includes('db[(Postgres)]'));
    assert.ok(!r.body.mermaid.includes('```'));
    assert.equal(lastPrompt, 'users call an api backed by postgres');
    assert.equal((await hit('POST', '/api/ai/diagram', { prompt: 'x' }, sid)).status, 400);
  });

  it('revises DBML for database pages and returns only the code', async () => {
    assert.equal((await hit('POST', '/api/ai/dbml', { prompt: 'add a created_at column', dbml: 'Table users { id int }' })).status, 401);
    const g = await hit('POST', '/api/auth/guest');
    const sid = g.cookies.map((x: string) => x.split(';')[0]).join('; ');
    dbmlReply = 'Here is the updated schema:\n```dbml\nTable users {\n  id int [pk]\n  created_at timestamp\n}\n```\nLet me know!';
    const r = await hit('POST', '/api/ai/dbml', { prompt: 'add a created_at column', dbml: 'Table users { id int }' }, sid);
    assert.equal(r.status, 200);
    assert.equal(r.body.dbml, 'Table users {\n  id int [pk]\n  created_at timestamp\n}\n');
    assert.ok(lastPrompt.includes('Table users { id int }') && lastPrompt.includes('Request: add a created_at column'), 'the current code goes with the request');
    assert.equal((await hit('POST', '/api/ai/dbml', { prompt: 'x', dbml: '' }, sid)).status, 400);
    assert.equal((await hit('POST', '/api/ai/dbml', { prompt: 'make it bigger', dbml: 'x'.repeat(130_000) }, sid)).status, 413);
    dbmlReply = 'Sorry, I cannot help with that.';
    assert.equal((await hit('POST', '/api/ai/dbml', { prompt: 'add a created_at column', dbml: '' }, sid)).status, 502);
    dbmlReply = '';
  });
});

describe('admin settings (DB-backed app configuration)', () => {
  let app: Server, appBase = '';
  const store5 = new MemoryStore(), cache5 = new MemoryCache();
  before(async () => {
    app = createServer(createApp(store5, cache5, defaultConfig({ adminEmails: ['root@example.com'] })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    appBase = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => app.close(() => r())));

  function session() {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(appBase + path, {
        method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  }

  it('reads defaults, saves changes, and serves them from /api/config', async () => {
    const admin = session();
    assert.equal((await admin('POST', '/api/auth/register', { email: 'root@example.com', password: 'secret123', name: 'Root' })).status, 201);
    const g = await admin('GET', '/api/admin/settings');
    assert.equal(g.status, 200);
    assert.equal(g.body.settings.features.account.signup, true);
    assert.equal(g.body.env.admins[0], 'root@example.com');

    const next = structuredClone(g.body.settings);
    next.features.account.signup = false;
    next.features.account.guests = false;
    next.features.collaboration.shareLinks = false;
    next.limits.maxProjectsPerUser = 1;
    next.branding.announcement = 'Maintenance tonight';
    const put = await admin('PUT', '/api/admin/settings', { settings: next });
    assert.equal(put.status, 200);
    assert.equal(put.body.settings.features.account.signup, false);

    const pub = await session()('GET', '/api/config');
    assert.equal(pub.status, 200);
    assert.equal(pub.body.features.signup, false);
    assert.equal(pub.body.branding.announcement, 'Maintenance tonight');
  });

  it('enforces the flags: signup, guests, share links and project limit', async () => {
    const stranger = session();
    assert.equal((await stranger('POST', '/api/auth/register', { email: 'new@example.com', password: 'secret123' })).status, 403);
    assert.equal((await stranger('POST', '/api/auth/guest')).status, 403);

    const admin = session();
    assert.equal((await admin('POST', '/api/auth/login', { email: 'root@example.com', password: 'secret123' })).status, 200);
    assert.equal((await admin('POST', '/api/projects', { data: doc('One') })).status, 201);
    const second = await admin('POST', '/api/projects', { data: doc('Two') });
    assert.equal(second.status, 403); // maxProjectsPerUser = 1
    const list = await admin('GET', '/api/projects');
    const pid = list.body.projects[0].id;
    assert.equal((await admin('POST', `/api/projects/${pid}/shares`, { role: 'view' })).status, 403); // shareLinks off

    // non-admin cannot write settings
    assert.equal((await stranger('PUT', '/api/admin/settings', { settings: {} })).status, 401);
  });

  it('sanitizes bad values instead of storing them', async () => {
    const admin = session();
    assert.equal((await admin('POST', '/api/auth/login', { email: 'root@example.com', password: 'secret123' })).status, 200);
    const put = await admin('PUT', '/api/admin/settings', { settings: { limits: { maxProjectsPerUser: -5, versionsKeep: 999999 }, defaults: { language: 'xx' }, branding: { appName: '   ' } } });
    assert.equal(put.status, 200);
    assert.equal(put.body.settings.limits.maxProjectsPerUser, 0);
    assert.equal(put.body.settings.limits.versionsKeep, 10000);
    assert.equal(put.body.settings.defaults.language, 'auto');
    assert.equal(put.body.settings.branding.appName, 'Iso Draw Studio');
    // restore permissive settings for isolation
    await admin('PUT', '/api/admin/settings', { settings: {} });
  });
});

describe('feature tree semantics', () => {
  let app: Server, appBase = '';
  const store6 = new MemoryStore(), cache6 = new MemoryCache();
  before(async () => {
    app = createServer(createApp(store6, cache6, defaultConfig({ adminEmails: ['root2@example.com'] })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    appBase = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => app.close(() => r())));
  function session() {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(appBase + path, {
        method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  }

  it('a group master switch turns every child off; edit links can be forced to view', async () => {
    const admin = session();
    assert.equal((await admin('POST', '/api/auth/register', { email: 'root2@example.com', password: 'secret123', name: 'Root' })).status, 201);
    const g = await admin('GET', '/api/admin/settings');
    const next = structuredClone(g.body.settings);
    next.features.presentation.enabled = false;      // group off…
    next.features.presentation.tour = true;          // …even though the child stays checked
    next.features.collaboration.shareEditLinks = false;
    next.features.account.passwordReset = false;
    next.features.history.trash = false;
    assert.equal((await admin('PUT', '/api/admin/settings', { settings: next })).status, 200);

    const pub = await admin('GET', '/api/config');
    assert.equal(pub.body.features.tour, false);     // flattened: group AND child
    assert.equal(pub.body.features.timeline, false);
    assert.equal(pub.body.features.signup, true);

    // edit-role share links silently downgrade to view
    assert.equal((await admin('POST', '/api/projects', { data: doc('P') })).status, 201);
    const pid = (await admin('GET', '/api/projects')).body.projects[0].id;
    const share = await admin('POST', `/api/projects/${pid}/shares`, { role: 'edit' });
    assert.equal(share.status, 201);
    assert.equal(share.body.role, 'view');

    // password reset + trash respect their flags
    assert.equal((await session()('POST', '/api/auth/forgot', { email: 'root2@example.com' })).status, 403);
    assert.equal((await admin('DELETE', `/api/projects/${pid}`)).status, 403);
  });
});

describe('per-user overrides and admin user management', () => {
  let app: Server, appBase = '';
  const store7 = new MemoryStore(), cache7 = new MemoryCache();
  before(async () => {
    app = createServer(createApp(store7, cache7, defaultConfig({ adminEmails: ['boss3@example.com'] })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    appBase = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => app.close(() => r())));
  function session() {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(appBase + path, {
        method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  }

  it('turns a feature off for one user only; global stays the ceiling', async () => {
    const admin = session(), user = session();
    assert.equal((await admin('POST', '/api/auth/register', { email: 'boss3@example.com', password: 'secret123' })).status, 201);
    assert.equal((await user('POST', '/api/auth/register', { email: 'mem@example.com', password: 'secret123' })).status, 201);
    const uid = (await user('GET', '/api/auth/me')).body.user.id;

    // off-list: no share links + personal project limit 1
    const put = await admin('PUT', `/api/admin/users/${uid}/settings`, { overrides: { features: { shareLinks: false }, limits: { maxProjects: 1 } } });
    assert.equal(put.status, 200);
    assert.equal(put.body.effective.shareLinks, false);

    // the user's /api/config reflects it; the admin's own stays on
    assert.equal((await user('GET', '/api/config')).body.features.shareLinks, false);
    assert.equal((await admin('GET', '/api/config')).body.features.shareLinks, true);

    // enforcement: user cannot create a share link; admin can
    assert.equal((await user('POST', '/api/projects', { data: doc('U1') })).status, 201);
    const pid = (await user('GET', '/api/projects')).body.projects[0].id;
    assert.equal((await user('POST', `/api/projects/${pid}/shares`, { role: 'view' })).status, 403);
    // personal limit bites at the second project
    assert.equal((await user('POST', '/api/projects', { data: doc('U2') })).status, 403);

    // overrides can only disable: attempting to enable a globally-off feature is ignored
    const g = await admin('GET', '/api/admin/settings');
    const next = structuredClone(g.body.settings); next.features.ai.enabled = false;
    await admin('PUT', '/api/admin/settings', { settings: next });
    await admin('PUT', `/api/admin/users/${uid}/settings`, { overrides: { features: {}, limits: {} } });
    assert.equal((await user('GET', '/api/config')).body.features.diagramGeneration, false);
  });

  it('shape library switches: global master/group/shape, per-user layers that can turn shapes on', async () => {
    const admin = session(), user = session();
    assert.equal((await admin('POST', '/api/auth/login', { email: 'boss3@example.com', password: 'secret123' })).status, 200);
    assert.equal((await user('POST', '/api/auth/register', { email: 'shapes@example.com', password: 'secret123' })).status, 201);
    const uid = (await user('GET', '/api/auth/me')).body.user.id;
    // defaults: everything on, no layers
    assert.deepEqual((await user('GET', '/api/config')).body.shapes, { enabled: true, off: [], layers: [] });

    // global: a whole group and one shape off; junk keys are dropped, duplicates merged, sorted
    const g = await admin('GET', '/api/admin/settings');
    const next = structuredClone(g.body.settings);
    next.shapes = { enabled: true, off: ['s:server', 'g:Kubernetes', 's:server', '*', 'x:bad', 42, 'g:' + 'x'.repeat(200)] };
    const put = await admin('PUT', '/api/admin/settings', { settings: next });
    assert.equal(put.status, 200);
    assert.deepEqual(put.body.settings.shapes, { enabled: true, off: ['g:Kubernetes', 's:server'] });
    assert.deepEqual((await user('GET', '/api/config')).body.shapes, { enabled: true, off: ['g:Kubernetes', 's:server'], layers: [] });

    // per user: the Kubernetes group back on for this user, the database shape off; bad values dropped
    const ov = await admin('PUT', `/api/admin/users/${uid}/settings`, { overrides: { features: {}, shapes: { 'g:Kubernetes': true, 's:database': false, 's:x': 'yes', 'nope': true }, limits: {} } });
    assert.equal(ov.status, 200);
    assert.deepEqual(ov.body.overrides.shapes, { 'g:Kubernetes': true, 's:database': false });
    assert.deepEqual((await user('GET', '/api/config')).body.shapes.layers, [{ 'g:Kubernetes': true, 's:database': false }]);
    // the admin's own config is untouched by that user's layer
    assert.deepEqual((await admin('GET', '/api/config')).body.shapes.layers, []);
    const info = await admin('GET', `/api/admin/users/${uid}/settings`);
    assert.deepEqual(info.body.shapes, { enabled: true, off: ['g:Kubernetes', 's:server'], layers: [] });

    // a user group's layer comes first, the user's own last; among groups an Off beats an On
    const g1 = (await admin('POST', '/api/admin/groups', { name: 'Arch' })).body.group.id;
    const g2 = (await admin('POST', '/api/admin/groups', { name: 'Interns' })).body.group.id;
    assert.equal((await admin('PUT', `/api/admin/groups/${g1}`, { overrides: { features: {}, shapes: { 's:queue': true, '*': true }, limits: {} }, members: [{ userId: uid, isManager: false }] })).status, 200);
    assert.equal((await admin('PUT', `/api/admin/groups/${g2}`, { overrides: { features: {}, shapes: { 's:queue': false }, limits: {} }, members: [{ userId: uid, isManager: false }] })).status, 200);
    const layers = (await user('GET', '/api/config')).body.shapes.layers;
    assert.deepEqual(layers, [{ 's:queue': false, '*': true }, { 'g:Kubernetes': true, 's:database': false }]);

    // saves: a NEW block with a switched-off shape is refused (422), existing ones are kept
    const withNodes = (types: [string, string][]) => ({ ...doc('S'), pages: [{ id: 'p1', name: 'Page 1', layers: [], edges: [], nodes: types.map(([id, type]) => ({ id, type, kind: 'shape' })) }] });
    // for this user: queue off (their groups), database off (their own switch); server and Kubernetes
    // are off globally but switched back on by the group's '*' / their own 'g:Kubernetes'
    const bad = await user('POST', '/api/projects', { id: 'shapes-p1', data: withNodes([['a', 'process'], ['b', 'queue'], ['c', 'server']]) });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.code, 'shapes_disabled');
    assert.deepEqual(bad.body.shapes, ['queue']);
    const ok = await user('POST', '/api/projects', { id: 'shapes-p1', data: withNodes([['a', 'process'], ['k', 'k8spod']]) });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const add = await user('PUT', '/api/projects/shapes-p1', { baseVersion: 1, data: withNodes([['a', 'process'], ['k', 'k8spod'], ['d', 'database']]) });
    assert.equal(add.status, 422);
    assert.deepEqual(add.body.shapes, ['database']);
    // a block that is already there keeps saving even after its shape is switched off
    await admin('PUT', `/api/admin/users/${uid}/settings`, { overrides: { features: {}, shapes: { 'g:Kubernetes': false }, limits: {} } });
    const keep = await user('PUT', '/api/projects/shapes-p1', { baseVersion: 1, data: withNodes([['a', 'process'], ['k', 'k8spod']]) });
    assert.equal(keep.status, 200, JSON.stringify(keep.body));

    // master off is stored and reported
    next.shapes = { enabled: false, off: [] };
    await admin('PUT', '/api/admin/settings', { settings: next });
    assert.equal((await user('GET', '/api/config')).body.shapes.enabled, false);
    await admin('PUT', '/api/admin/settings', { settings: { ...next, shapes: { enabled: true, off: [] } } });
  });

  it('organisation templates & libraries: admin publishes, user groups decide who sees them', async () => {
    const admin = session(), user = session();
    assert.equal((await admin('POST', '/api/auth/login', { email: 'boss3@example.com', password: 'secret123' })).status, 200);
    assert.equal((await user('POST', '/api/auth/register', { email: 'orguser@example.com', password: 'secret123' })).status, 201);
    const uid = (await user('GET', '/api/auth/me')).body.user.id;
    const before = (await user('GET', '/api/config')).body.orgAt;
    const gid = (await admin('POST', '/api/admin/groups', { name: 'Design team' })).body.group.id;
    // validation
    assert.equal((await admin('POST', '/api/admin/org-assets', { kind: 'template', name: 'x', data: { nope: 1 } })).status, 422);
    assert.equal((await admin('POST', '/api/admin/org-assets', { kind: 'library', name: 'x', data: { items: [] } })).status, 422);
    assert.equal((await user('POST', '/api/admin/org-assets', { kind: 'template', name: 'x', data: { page: { nodes: [], edges: [] } } })).status, 403);
    const tpl = await admin('POST', '/api/admin/org-assets', { kind: 'template', name: 'Loan journey', description: 'Standard', data: { page: { name: 'Loan', nodes: [{ id: 'n1' }], edges: [] } } });
    assert.equal(tpl.status, 200);
    const lib = await admin('POST', '/api/admin/org-assets', { kind: 'library', name: 'Team blocks', data: { items: [{ id: 'i1', name: 'A', nodes: [], edges: [] }] }, groupIds: [gid, 'nope'] });
    assert.equal(lib.status, 200);
    // the user sees the template (everyone) but not the group-only library
    let list = (await user('GET', '/api/org/assets')).body.assets;
    assert.deepEqual(list.map((a: { name: string }) => a.name), ['Loan journey']);
    assert.equal(list[0].items, 1);
    assert.equal((await user('GET', `/api/org/assets/${lib.body.id}`)).status, 404);
    assert.notEqual((await user('GET', '/api/config')).body.orgAt, before);
    // joining the group shows it
    assert.equal((await admin('PUT', `/api/admin/groups/${gid}`, { members: [{ userId: uid, isManager: false }] })).status, 200);
    list = (await user('GET', '/api/org/assets')).body.assets;
    assert.equal(list.length, 2);
    assert.equal((await user('GET', `/api/org/assets/${lib.body.id}`)).body.data.items[0].name, 'A');
    // admin view lists groups; update + delete
    const all = (await admin('GET', '/api/admin/org-assets')).body.assets;
    assert.deepEqual(all.find((a: { id: string }) => a.id === lib.body.id).groupIds, [gid]);
    assert.equal((await admin('PUT', `/api/admin/org-assets/${tpl.body.id}`, { name: 'Loan journey v2', groupIds: [gid] })).status, 200);
    assert.equal((await admin('DELETE', `/api/admin/org-assets/${lib.body.id}`)).status, 200);
    list = (await user('GET', '/api/org/assets')).body.assets;
    assert.deepEqual(list.map((a: { name: string }) => a.name), ['Loan journey v2']);
  });

  it('@mentions notify project people only; the bell counts and clears them', async () => {
    const owner = session(), friend = session(), stranger = session();
    assert.equal((await owner('POST', '/api/auth/register', { email: 'mo@example.com', password: 'secret123', name: 'Mo' })).status, 201);
    assert.equal((await friend('POST', '/api/auth/register', { email: 'fr@example.com', password: 'secret123', name: 'Fr' })).status, 201);
    assert.equal((await stranger('POST', '/api/auth/register', { email: 'st@example.com', password: 'secret123', name: 'St' })).status, 201);
    const fid = (await friend('GET', '/api/auth/me')).body.user.id, sid = (await stranger('GET', '/api/auth/me')).body.user.id;
    assert.equal((await owner('POST', '/api/projects', { id: 'mention-p', name: 'Plan', data: doc('Plan') })).status, 201);
    assert.equal((await owner('POST', '/api/projects/mention-p/members', { email: 'fr@example.com', role: 'view' })).status, 201);
    const people = (await owner('GET', '/api/projects/mention-p/people')).body.people.map((x: { name: string }) => x.name).sort();
    assert.deepEqual(people, ['Fr', 'Mo']);
    assert.equal((await stranger('GET', '/api/projects/mention-p/people')).status, 404);
    const m = await owner('POST', '/api/projects/mention-p/mentions', { userIds: [fid, sid], text: '@Fr please check the API block', commentId: 'c1', pageId: 'p1' });
    assert.deepEqual(m.body, { notified: 1 });
    let n = (await friend('GET', '/api/notifications')).body;
    // v1.24: being added to the project is a notification too
    assert.equal(n.unread, 2);
    assert.deepEqual(n.items.map((x: { kind: string }) => x.kind), ['mention', 'share']);
    assert.equal(n.items[0].data.projectName, 'Plan');
    assert.equal(n.items[0].data.from, 'Mo');
    assert.deepEqual([n.items[1].data.projectName, n.items[1].data.from, n.items[1].data.role, n.items[1].data.projectId], ['Plan', 'Mo', 'view', 'mention-p']);
    assert.equal((await stranger('GET', '/api/notifications')).body.unread, 0);
    assert.equal((await friend('POST', '/api/notifications/read', {})).body.unread, 0);
    n = (await friend('GET', '/api/notifications')).body;
    assert.equal(n.items[0].read, true);
  });

  it('only "?share=…&embed=1" pages may be framed, and only when the admin allows it', async () => {
    const admin = session();
    assert.equal((await admin('POST', '/api/auth/login', { email: 'boss3@example.com', password: 'secret123' })).status, 200);
    const hdr = async (path: string) => { const r = await fetch(appBase + path); return { xfo: r.headers.get('x-frame-options'), csp: r.headers.get('content-security-policy') ?? '' }; };
    let h = await hdr('/');
    assert.equal(h.xfo, 'DENY'); assert.match(h.csp, /frame-ancestors 'none'/);
    h = await hdr('/?share=tok123&embed=1');
    assert.equal(h.xfo, null); assert.match(h.csp, /frame-ancestors \*/); assert.doesNotMatch(h.csp, /frame-ancestors 'none'/);
    assert.equal((await hdr('/?embed=1')).xfo, 'DENY'); // no share link: nothing to embed
    const g = await admin('GET', '/api/admin/settings');
    const next = structuredClone(g.body.settings);
    next.security.embedOrigins = 'https://wiki.example.com, javascript:alert(1) https://intra.example.vn/';
    const put = await admin('PUT', '/api/admin/settings', { settings: next });
    assert.equal(put.body.settings.security.embedOrigins, 'https://wiki.example.com https://intra.example.vn');
    assert.match((await hdr('/?share=tok123&embed=1')).csp, /frame-ancestors https:\/\/wiki\.example\.com https:\/\/intra\.example\.vn/);
    next.security.allowEmbedding = false;
    await admin('PUT', '/api/admin/settings', { settings: next });
    assert.equal((await hdr('/?share=tok123&embed=1')).xfo, 'DENY');
    next.security.allowEmbedding = true; next.security.embedOrigins = '';
    await admin('PUT', '/api/admin/settings', { settings: next });
  });

  it('admin edits, resets the password of, and deletes a sub-level user', async () => {
    const admin = session(), user = session();
    assert.equal((await admin('POST', '/api/auth/login', { email: 'boss3@example.com', password: 'secret123' })).status, 200);
    assert.equal((await user('POST', '/api/auth/register', { email: 'temp@example.com', password: 'secret123' })).status, 201);
    const uid = (await user('GET', '/api/auth/me')).body.user.id;

    // rename + set a new password (DB sessions are revoked; the short-lived
    // session cache may serve the old cookie for a few more minutes)
    assert.equal((await admin('PUT', `/api/admin/users/${uid}`, { name: 'Renamed', password: 'newpass123' })).status, 200);
    assert.equal((await session()('POST', '/api/auth/login', { email: 'temp@example.com', password: 'secret123' })).status, 401);
    const back = session();
    assert.equal((await back('POST', '/api/auth/login', { email: 'temp@example.com', password: 'newpass123' })).status, 200);
    assert.equal((await back('GET', '/api/auth/me')).body.user.name, 'Renamed');

    // delete: the account is gone, so the email can no longer sign in
    assert.equal((await admin('DELETE', `/api/admin/users/${uid}`)).status, 200);
    assert.equal((await session()('POST', '/api/auth/login', { email: 'temp@example.com', password: 'newpass123' })).status, 401);

    // admins cannot delete themselves or other admins
    const meId = (await admin('GET', '/api/auth/me')).body.user.id;
    assert.equal((await admin('DELETE', `/api/admin/users/${meId}`)).status, 400);
  });
});

describe('v1.4 settings: domains, share-link cap, inspector flags', () => {
  let app: Server, appBase = '';
  const store8 = new MemoryStore(), cache8 = new MemoryCache();
  before(async () => {
    app = createServer(createApp(store8, cache8, defaultConfig({ adminEmails: ['own4@corp.vn'] })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    appBase = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => app.close(() => r())));
  function session() {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(appBase + path, {
        method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  }

  it('restricts sign-up domains, caps share links, flattens inspector tabs', async () => {
    const admin = session();
    assert.equal((await admin('POST', '/api/auth/register', { email: 'own4@corp.vn', password: 'secret123' })).status, 201);
    const g = await admin('GET', '/api/admin/settings');
    const next = structuredClone(g.body.settings);
    assert.equal(next.features.inspector.enabled, true);
    next.security.allowedEmailDomains = 'corp.vn';
    next.limits.maxShareLinksPerProject = 2;
    next.features.inspector.dataTab = false;
    assert.equal((await admin('PUT', '/api/admin/settings', { settings: next })).status, 200);

    // domain gate
    assert.equal((await session()('POST', '/api/auth/register', { email: 'x@gmail.com', password: 'secret123' })).status, 403);
    assert.equal((await session()('POST', '/api/auth/register', { email: 'ok@corp.vn', password: 'secret123' })).status, 201);

    // share-link cap
    assert.equal((await admin('POST', '/api/projects', { data: doc('S') })).status, 201);
    const pid = (await admin('GET', '/api/projects')).body.projects[0].id;
    assert.equal((await admin('POST', `/api/projects/${pid}/shares`, { role: 'view' })).status, 201);
    assert.equal((await admin('POST', `/api/projects/${pid}/shares`, { role: 'view' })).status, 201);
    assert.equal((await admin('POST', `/api/projects/${pid}/shares`, { role: 'view' })).status, 403);

    // flat config carries the inspector flags
    const cfgR = await admin('GET', '/api/config');
    assert.equal(cfgR.body.features.dataTab, false);
    assert.equal(cfgR.body.features.styleTab, true);
  });
});

describe('v1.5: TOTP, 2FA sign-in, prefs, audit, groups, managers, backup', () => {
  let app: Server, appBase = '';
  const st9 = new MemoryStore(), ca9 = new MemoryCache();
  before(async () => {
    app = createServer(createApp(st9, ca9, defaultConfig({ adminEmails: ['chief@x.vn'] })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    appBase = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => app.close(() => r())));
  function session() {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(appBase + path, {
        method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const text = await res.text();
      let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ } // eslint-disable-line @typescript-eslint/no-explicit-any
      return { status: res.status, body: json, text };
    };
  }
  const reg = async (email: string, name = email.split('@')[0]) => { const s = session(); assert.equal((await s('POST', '/api/auth/register', { email, password: 'secret123', name })).status, 201); const id = (await s('GET', '/api/auth/me')).body.user.id; return { s, id }; };

  it('TOTP matches the RFC 6238 test vector', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    assert.equal(totpAt(secret, 59_000), '287082');
    assert.equal(hotp(secret, 1), '287082');
    assert.equal(verifyTotp(secret, '287082', 59_000), true);
    assert.equal(verifyTotp(secret, '287083', 59_000), false);
  });

  let chief: Awaited<ReturnType<typeof reg>>;
  it('2FA: setup, enable, two-step sign-in, disable', async () => {
    chief = await reg('chief@x.vn', 'Chief');
    const setup = await chief.s('POST', '/api/auth/2fa/setup');
    assert.equal(setup.status, 200);
    assert.match(setup.body.otpauth, /^otpauth:\/\/totp\//);
    assert.equal((await chief.s('POST', '/api/auth/2fa/enable', { code: '000000' })).status, 422);
    assert.equal((await chief.s('POST', '/api/auth/2fa/enable', { code: totpAt(setup.body.secret, Date.now()) })).status, 200);
    assert.equal((await chief.s('GET', '/api/auth/me')).body.user.twoFactor, true);

    const fresh = session();
    const step1 = await fresh('POST', '/api/auth/login', { email: 'chief@x.vn', password: 'secret123' });
    assert.equal(step1.body.twoFactor, true);
    assert.equal((await fresh('GET', '/api/auth/me')).status, 401); // no session yet
    assert.equal((await fresh('POST', '/api/auth/login/2fa', { ticket: step1.body.ticket, code: '111111' })).status, 401);
    const ok = await fresh('POST', '/api/auth/login/2fa', { ticket: step1.body.ticket, code: totpAt(setup.body.secret, Date.now()) });
    assert.equal(ok.status, 200);
    assert.equal((await fresh('GET', '/api/auth/me')).body.user.email, 'chief@x.vn');
    // ticket is single-use
    assert.equal((await session()('POST', '/api/auth/login/2fa', { ticket: step1.body.ticket, code: totpAt(setup.body.secret, Date.now()) })).status, 401);
    chief = { s: fresh, id: chief.id };
  });

  it('prefs follow the account', async () => {
    assert.equal((await chief.s('PUT', '/api/me/prefs', { prefs: { ui: { inspectorTab: 'data' }, sections: { Fill: false } } })).status, 200);
    const other = session();
    const step1 = await other('POST', '/api/auth/login', { email: 'chief@x.vn', password: 'secret123' });
    assert.equal(step1.body.twoFactor, true); // still 2FA — prefs are read after the second step
    assert.deepEqual((await chief.s('GET', '/api/me/prefs')).body.prefs.ui, { inspectorTab: 'data' });
  });

  it('groups: members inherit feature off-switches and the most generous limit', async () => {
    const a = await reg('a@x.vn', 'An'), b = await reg('b@x.vn', 'Binh'), out = await reg('o@x.vn', 'Out');
    const g = await chief.s('POST', '/api/admin/groups', { name: 'Team LOS' });
    assert.equal(g.status, 201);
    const gid = g.body.group.id;
    const put = await chief.s('PUT', `/api/admin/groups/${gid}`, {
      overrides: { features: { comments: false }, limits: { maxProjects: 1 } },
      members: [{ userId: a.id, isManager: true }, { userId: b.id }],
    });
    assert.equal(put.status, 200);
    assert.equal(put.body.members.length, 2);
    assert.equal((await b.s('GET', '/api/config')).body.features.comments, false);
    assert.equal((await out.s('GET', '/api/config')).body.features.comments, true);
    assert.equal((await b.s('POST', '/api/projects', { data: doc('B1') })).status, 201);
    assert.equal((await b.s('POST', '/api/projects', { data: doc('B2') })).status, 403); // group limit 1

    // manager scope: An manages Binh only
    assert.equal((await a.s('GET', '/api/auth/me')).body.user.manager, true);
    const list = await a.s('GET', '/api/admin/users');
    assert.equal(list.body.scope, 'manager');
    assert.deepEqual(list.body.users.map((u: { email: string }) => u.email), ['b@x.vn']);
    assert.equal((await a.s('POST', `/api/admin/users/${b.id}/disable`, { disabled: true })).status, 200);
    assert.equal((await a.s('POST', `/api/admin/users/${out.id}/disable`, { disabled: true })).status, 403);
    assert.equal((await a.s('PUT', `/api/admin/users/${b.id}`, { email: 'new@x.vn' })).status, 403);
    assert.equal((await a.s('PUT', `/api/admin/users/${b.id}`, { password: 'another123' })).status, 200);
    assert.equal((await a.s('DELETE', `/api/admin/users/${b.id}`)).status, 403);
    assert.equal((await a.s('GET', '/api/admin/settings')).status, 403);
  });

  it('admin role from the panel grants admin; audit log records everything', async () => {
    const r1 = await reg('r@x.vn', 'Rin');
    assert.equal((await r1.s('GET', '/api/admin/stats')).status, 403);
    assert.equal((await chief.s('PUT', `/api/admin/users/${r1.id}`, { role: 'admin' })).status, 200);
    assert.equal((await r1.s('GET', '/api/admin/stats')).status, 200);
    const g = await chief.s('GET', '/api/admin/settings');
    const next = structuredClone(g.body.settings); next.branding.appName = 'Studio X';
    await chief.s('PUT', '/api/admin/settings', { settings: next });
    const log = await chief.s('GET', '/api/admin/audit?limit=50');
    const actions = log.body.entries.map((e: { action: string }) => e.action);
    for (const a of ['auth.2fa_enable', 'group.create', 'group.update', 'user.lock', 'user.password', 'user.role', 'settings.update']) assert.ok(actions.includes(a), a);
    const set = log.body.entries.find((e: { action: string }) => e.action === 'settings.update');
    assert.ok(set.detail.changed.some((x: string) => x.startsWith('branding.appName')));
    assert.equal((await chief.s('GET', '/api/admin/audit?action=user.')).body.entries.every((e: { action: string }) => e.action.startsWith('user.')), true);
  });

  it('backup downloads everything and restores into an empty server', async () => {
    const dl = await chief.s('GET', '/api/admin/backup');
    assert.equal(dl.status, 200);
    const dump = JSON.parse(dl.text);
    assert.equal(dump.format, 'isodraw-backup');
    assert.ok(dump.users.length >= 5 && dump.groups.length === 1);

    const st2 = new MemoryStore(), srv2 = createServer(createApp(st2, new MemoryCache(), defaultConfig({ adminEmails: ['boss@y.vn'] })));
    await new Promise<void>((r) => srv2.listen(0, '127.0.0.1', r));
    const base2 = `http://127.0.0.1:${(srv2.address() as AddressInfo).port}`;
    let cookie = '';
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(base2 + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    assert.equal((await call('POST', '/api/auth/register', { email: 'boss@y.vn', password: 'secret123' })).status, 201);
    assert.equal((await call('POST', '/api/admin/backup/restore', { dump: { format: 'nope' } })).status, 422);
    const res = await call('POST', '/api/admin/backup/restore', { dump });
    assert.equal(res.status, 200);
    assert.equal(res.body.users, dump.users.length);
    assert.equal((await st2.listGroups())[0].name, 'Team LOS');
    assert.ok(await st2.getUserByEmail('b@x.vn'));
    await new Promise<void>((r) => srv2.close(() => r()));
  });
});

describe('v1.6: multi-instance config invalidation and audit retention', () => {
  const store9 = new MemoryStore(), shared = new MemoryCache();
  let clock9 = Date.parse('2026-12-01T09:00:00Z');
  const apps: Server[] = []; const bases: string[] = [];
  before(async () => {
    // two API instances behind one store and one cache (Redis in production)
    for (let i = 0; i < 2; i++) {
      const s = createServer(createApp(store9, shared, defaultConfig({ adminEmails: ['ops@corp.vn'], now: () => clock9 })));
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      apps.push(s); bases.push(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
    }
  });
  after(() => Promise.all(apps.map((s) => new Promise<void>((r) => s.close(() => r())))));
  function session(i: number) {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(bases[i] + path, {
        method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  }

  it('a settings change on one instance is seen by the other at once', async () => {
    const admin = session(0), reader = session(1);
    assert.equal((await admin('POST', '/api/auth/register', { email: 'ops@corp.vn', password: 'secret123' })).status, 201);
    // instance 1 caches the current settings (the test clock never moves, so only an invalidation can refresh it)
    assert.equal((await reader('GET', '/api/config')).body.features.comments, true);
    const next = structuredClone((await admin('GET', '/api/admin/settings')).body.settings);
    next.features.collaboration.comments = false;
    assert.equal((await admin('PUT', '/api/admin/settings', { settings: next })).status, 200);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await reader('GET', '/api/config')).body.features.comments, false);
  });

  it('purges audit entries older than the retention window', async () => {
    await store9.addAudit({ at: clock9 - 400 * 86400e3, actorId: null, actorEmail: 'old@x', action: 'test.old', target: null });
    await store9.addAudit({ at: clock9 - 10 * 86400e3, actorId: null, actorEmail: 'new@x', action: 'test.new', target: null });
    assert.equal(await store9.purgeAudit(clock9 - 365 * 86400e3), 1);
    const left = await store9.listAudit({ limit: 50, action: 'test.' });
    assert.deepEqual(left.map((e) => e.action), ['test.new']);
  });
});

describe('v1.9: admin switches are enforced everywhere', () => {
  const store10 = new MemoryStore(), cache10 = new MemoryCache();
  let app: Server, appBase = '';
  before(async () => {
    app = createServer(createApp(store10, cache10, defaultConfig({ adminEmails: ['boss@corp.vn'], oauth: { github: { clientId: 'x', clientSecret: 'y' } } as never })));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    appBase = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => app.close(() => r())));
  function session() {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(appBase + path, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null), location: res.headers.get('location') };
    };
  }
  it('blocks sign-up, OAuth, old share links and version restore once switched off', async () => {
    const boss = session();
    assert.equal((await boss('POST', '/api/auth/register', { email: 'boss@corp.vn', password: 'secret123' })).status, 201);
    await boss('POST', '/api/projects', { id: 'sw-p1', name: 'P', data: doc('P') });
    const link = await boss('POST', '/api/projects/sw-p1/shares', { role: 'view' });
    assert.equal(link.status, 201);
    const token = link.body.share?.token ?? link.body.token;
    assert.ok(token, 'share token');
    assert.equal((await session()('GET', '/api/share/' + token)).status, 200);
    assert.equal((await session()('GET', '/api/auth/oauth/github')).status, 302);
    const next = structuredClone((await boss('GET', '/api/admin/settings')).body.settings);
    next.features.account.signup = false; next.features.account.oauth = false; next.features.collaboration.shareLinks = false; next.features.history.versions = false;
    assert.equal((await boss('PUT', '/api/admin/settings', { settings: next })).status, 200);
    assert.equal((await session()('POST', '/api/auth/register', { email: 'new@corp.vn', password: 'secret123' })).status, 403);
    assert.equal((await session()('GET', '/api/auth/oauth/github')).status, 403);
    assert.equal((await session()('GET', '/api/auth/oauth/github/callback?code=a&state=b')).location, '/?oauth=disabled');
    assert.equal((await session()('GET', '/api/share/' + token)).status, 403);
    assert.equal((await boss('POST', '/api/projects/sw-p1/versions/nope/restore')).status, 403);
  });
});

describe('1.19.1: cached sessions and projects follow admin actions', () => {
  const st = new MemoryStore(), shared = new MemoryCache();
  const apps: Server[] = []; const bases: string[] = [];
  before(async () => {
    for (let i = 0; i < 2; i++) {
      const s = createServer(createApp(st, shared, defaultConfig({ adminEmails: ['root@cache.vn'] })));
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      apps.push(s); bases.push(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
    }
  });
  after(() => Promise.all(apps.map((s) => new Promise<void>((r) => s.close(() => r())))));
  function session(i: number) {
    let cookie = '';
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(bases[i] + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    return Object.assign(call, { on: (j: number) => { const other = session(j); other.use(cookie); return other; }, use: (c: string) => { cookie = c; } });
  }
  const admin = session(0);
  before(async () => { assert.equal((await admin('POST', '/api/auth/register', { email: 'root@cache.vn', password: 'secret123' })).status, 201); });

  it('locking a user ends their cached session on every instance at once', async () => {
    const u = session(1);
    const reg = await u('POST', '/api/auth/register', { email: 'lock@cache.vn', password: 'secret123' });
    assert.equal((await u('GET', '/api/projects')).status, 200); // session now cached
    assert.equal((await admin('POST', `/api/admin/users/${reg.body.user.id}/disable`, { disabled: true })).status, 200);
    assert.equal((await u('GET', '/api/projects')).status, 401);
    assert.equal((await u.on(0)('GET', '/api/auth/me')).status, 401);
  });

  it('deleting a user ends the session and drops their projects from members’ cached lists', async () => {
    const owner = session(0), member = session(1);
    const reg = await owner('POST', '/api/auth/register', { email: 'gone@cache.vn', password: 'secret123' });
    const m = await member('POST', '/api/auth/register', { email: 'stay@cache.vn', password: 'secret123' });
    await owner('POST', '/api/projects', { id: 'gone-p1', name: 'Shared', data: doc('Shared') });
    await st.addMember('gone-p1', m.body.user.id, 'edit');
    await shared.del('list:' + m.body.user.id);
    assert.equal((await member('GET', '/api/projects')).body.projects.length, 1);
    assert.equal((await member('GET', '/api/projects')).body.cached, true);
    assert.equal((await admin('DELETE', `/api/admin/users/${reg.body.user.id}`)).status, 200);
    assert.equal((await owner('GET', '/api/projects')).status, 401);
    const list = await member('GET', '/api/projects');
    assert.deepEqual(list.body.projects, []);
  });

  it('a backup restore does not serve projects cached before it', async () => {
    const u = session(0);
    await u('POST', '/api/auth/register', { email: 'restore@cache.vn', password: 'secret123' });
    await u('POST', '/api/projects', { id: 'rs-p1', name: 'Before', data: doc('Before') });
    const dump = (await admin('GET', '/api/admin/backup')).body;
    const cur = await u('GET', '/api/projects/rs-p1');
    assert.equal((await u('PUT', '/api/projects/rs-p1', { name: 'After', data: doc('After'), baseVersion: cur.body.version })).status, 200);
    assert.equal((await u('GET', '/api/projects/rs-p1')).body.name, 'After'); // cached again
    assert.equal((await admin('POST', '/api/admin/backup/restore', { dump })).status, 200);
    assert.equal((await u('GET', '/api/projects/rs-p1')).body.name, 'Before');
    assert.equal((await u.on(1)('GET', '/api/projects')).body.projects.find((p: { id: string }) => p.id === 'rs-p1').name, 'Before');
  });
});

describe('1.19.5: template switches (global, group, user)', () => {
  const st = new MemoryStore(), shared = new MemoryCache();
  let srv: Server, b = '';
  before(async () => {
    srv = createServer(createApp(st, shared, defaultConfig({ adminEmails: ['tpl@admin.vn'] })));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => srv.close(() => r())));
  function session() {
    let cookie = '';
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(b + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  }
  it('global off-list, a group turning one back on, a user switching one off', async () => {
    const admin = session(), u = session();
    await admin('POST', '/api/auth/register', { email: 'tpl@admin.vn', password: 'secret123' });
    const reg = await u('POST', '/api/auth/register', { email: 'tpl@user.vn', password: 'secret123' });
    // nothing set: everything allowed, no layers
    let cfg = (await u('GET', '/api/config')).body;
    assert.deepEqual(cfg.templates, { enabled: true, off: [], layers: [] });
    // global: the database category and the showcase off; junk keys are dropped
    const s = structuredClone((await admin('GET', '/api/admin/settings')).body.settings);
    s.templates = { enabled: true, off: ['c:database', 't:studio-showcase', 'x:junk', 42] };
    assert.equal((await admin('PUT', '/api/admin/settings', { settings: s })).status, 200);
    cfg = (await u('GET', '/api/config')).body;
    assert.deepEqual(cfg.templates.off, ['c:database', 't:studio-showcase']);
    // a group turns the database category back on for its members
    const gid = (await admin('POST', '/api/admin/groups', { name: 'DBA' })).body.group.id;
    await admin('PUT', `/api/admin/groups/${gid}`, { overrides: { features: {}, shapes: {}, templates: { 'c:database': true, bogus: true }, limits: {} }, members: [{ userId: reg.body.user.id, isManager: false }] });
    // the user's own switch: no flowcharts
    assert.equal((await admin('PUT', `/api/admin/users/${reg.body.user.id}/settings`, { overrides: { features: {}, templates: { 'c:flowchart': false } } })).status, 200);
    cfg = (await u('GET', '/api/config')).body;
    assert.deepEqual(cfg.templates.layers, [{ 'c:database': true }, { 'c:flowchart': false }]);
    // the admin's view of this user: global + group layer
    const info = (await admin('GET', `/api/admin/users/${reg.body.user.id}/settings`)).body;
    assert.deepEqual(info.templates.layers, [{ 'c:database': true }]);
    assert.deepEqual(info.overrides.templates, { 'c:flowchart': false });
  });
});
