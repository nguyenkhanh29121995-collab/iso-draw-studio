/** v1.36: personal diagram tokens — an AI assistant connected through MCP draws into its owner's
 *  projects and can do nothing else: no admin calls, no other people's projects, gone when revoked
 *  or when the administrator switches "AI assistants (MCP)" off. */
import assert from 'node:assert/strict';
import { createServer, type AddressInfo, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp, defaultConfig } from '../src/app.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';

let app: Server, base = '';
before(async () => {
  app = createServer(createApp(new MemoryStore(), new MemoryCache(), defaultConfig({ adminEmails: ['root@t.vn'] })));
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});
after(async () => { await new Promise<void>((r) => app.close(() => r())); });

function session() {
  let cookie = '';
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* empty */ } // eslint-disable-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: json };
  };
}
const bearer = async (token: string, method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { Authorization: 'Bearer ' + token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* empty */ } // eslint-disable-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: json };
};
const doc = (n: string) => ({ name: n, pages: [{ id: 'p1', name: 'P', nodes: [], edges: [], layers: [] }] });

describe('personal diagram tokens (MCP)', () => {
  const root = session(), ann = session(), bao = session();
  let token = '', tokenId = '';

  before(async () => {
    await root('POST', '/api/auth/register', { email: 'root@t.vn', password: 'secret123', name: 'Root' });
    await ann('POST', '/api/auth/register', { email: 'ann@t.vn', password: 'pass-ann-123', name: 'Ann' });
    await bao('POST', '/api/auth/register', { email: 'bao@t.vn', password: 'pass-bao-123', name: 'Bao' });
    assert.equal((await ann('POST', '/api/projects', { id: 'ann-p1', name: 'Ann map', data: doc('Ann map') })).status, 201);
    assert.equal((await bao('POST', '/api/projects', { id: 'bao-p1', name: 'Bao map', data: doc('Bao map') })).status, 201);
  });

  it('is made by an ordinary person in the browser and shown once', async () => {
    const r = await ann('POST', '/api/me/tokens', { name: 'Claude Desktop' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.match(r.body.token, /^idt_/);
    token = r.body.token; tokenId = r.body.id;
    const list = await ann('GET', '/api/me/tokens');
    assert.equal(list.body.tokens.length, 1);
    assert.equal(list.body.tokens[0].token, undefined, 'the secret is never listed again');
    assert.equal((await bao('GET', '/api/me/tokens')).body.tokens.length, 0, 'each person sees only their own');
  });

  it('reads and writes its owner\'s projects', async () => {
    assert.equal((await bearer(token, 'GET', '/api/auth/me')).body.user.email, 'ann@t.vn');
    const list = await bearer(token, 'GET', '/api/projects');
    assert.deepEqual(list.body.projects.map((p: { id: string }) => p.id), ['ann-p1']);
    const p = await bearer(token, 'GET', '/api/projects/ann-p1');
    assert.equal(p.status, 200);
    const data = { ...p.body.data, pages: [...p.body.data.pages, { id: 'p2', name: 'AI page', nodes: [], edges: [], layers: [] }] };
    const put = await bearer(token, 'PUT', '/api/projects/ann-p1', { data, baseVersion: p.body.version, activity: 'AI drew a page' });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.equal((await ann('GET', '/api/projects/ann-p1')).body.data.pages.length, 2);
    assert.equal((await bearer(token, 'POST', '/api/projects', { name: 'New from AI', data: doc('New from AI') })).status, 201);
  });

  it('cannot reach other people\'s projects or anything but projects', async () => {
    assert.notEqual((await bearer(token, 'GET', '/api/projects/bao-p1')).status, 200);
    assert.equal((await bearer(token, 'DELETE', '/api/projects/ann-p1')).status, 403);
    assert.equal((await bearer(token, 'GET', '/api/projects/ann-p1/shares')).status, 403);
    assert.equal((await bearer(token, 'GET', '/api/admin/users')).status, 403);
    assert.equal((await bearer(token, 'GET', '/api/me/tokens')).status, 403, 'a token cannot mint or list tokens');
  });

  it('stops working when the administrator switches the feature off', async () => {
    const s = (await root('GET', '/api/admin/settings')).body.settings;
    s.features.ai.aiAgents = false;
    assert.equal((await root('PUT', '/api/admin/settings', { settings: s })).status, 200);
    assert.equal((await bearer(token, 'GET', '/api/projects')).status, 403);
    assert.equal((await ann('POST', '/api/me/tokens', { name: 'Another' })).status, 403);
    s.features.ai.aiAgents = true;
    assert.equal((await root('PUT', '/api/admin/settings', { settings: s })).status, 200);
    assert.equal((await bearer(token, 'GET', '/api/projects')).status, 200);
  });

  it('stops working at once when revoked, and only by its owner', async () => {
    assert.equal((await bao('DELETE', '/api/me/tokens/' + tokenId)).status, 404);
    assert.equal((await ann('DELETE', '/api/me/tokens/' + tokenId)).status, 200);
    assert.equal((await bearer(token, 'GET', '/api/projects')).status, 401);
  });
});
