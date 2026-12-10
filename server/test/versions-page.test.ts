/** The version list comes a page at a time (Version history loads more as you scroll). */
import assert from 'node:assert/strict';
import { createServer, type AddressInfo, type Server } from 'node:http';
import { after, before, it } from 'node:test';
import { createApp, defaultConfig } from '../src/app.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';

let srv: Server, base = '', cookie = '';
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  if (set.length) cookie = set.join('; ');
  return { status: res.status, body: await res.json().catch(() => null) };
};
before(async () => {
  srv = createServer(createApp(new MemoryStore(), new MemoryCache(), defaultConfig({})));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
after(() => new Promise<void>((r) => srv.close(() => r())));

it('pages through the versions newest first, without repeats', async () => {
  await api('POST', '/api/auth/register', { email: 'v@x.vn', password: 'secret123' });
  const id = (await api('POST', '/api/projects', { name: 'P', data: { name: 'P', pages: [{ id: 'p1', name: 'P', nodes: [], edges: [], layers: [] }] } })).body.id;
  for (let i = 0; i < 7; i++) assert.equal((await api('POST', `/api/projects/${id}/versions`, { label: 'v' + i })).status, 201);
  const p1 = (await api('GET', `/api/projects/${id}/versions?limit=3&offset=0`)).body;
  const p2 = (await api('GET', `/api/projects/${id}/versions?limit=3&offset=${p1.next}`)).body;
  const p3 = (await api('GET', `/api/projects/${id}/versions?limit=3&offset=${p2.next}`)).body;
  // older clients without parameters still get the whole (capped) list: the 7 saved + the first save of the project
  const total = (await api('GET', `/api/projects/${id}/versions`)).body.versions.length;
  assert.ok(total >= 7 && total <= 9);
  assert.equal(p1.versions.length, 3); assert.equal(p2.versions.length, 3); assert.equal(p3.versions.length, total - 6);
  assert.equal(p1.next, 3); assert.equal(p2.next, 6);
  assert.equal(p3.next, total > 9 ? 9 : null);
  const all = [...p1.versions, ...p2.versions, ...p3.versions];
  assert.equal(new Set(all.map((v: { id: string }) => v.id)).size, total);
  assert.equal(all[0].label, 'v6');
});
