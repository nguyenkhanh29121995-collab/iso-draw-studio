import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp, defaultConfig } from '../src/app.js';
import { MemoryStore } from '../src/store/memory.js';
import { MemoryCache } from '../src/cache/memory.js';

test('manual lock / enable restores only valid sessions over SSE, for guest and registered accounts', { timeout: 20000 }, async () => {
  const store = new MemoryStore(), cache = new MemoryCache();
  // Two backend instances share the same store and bus, as in a Redis deployment.
  const servers = [0, 1].map(() => createServer(createApp(store, cache, defaultConfig({ adminEmails: ['admin@example.com'] }))));
  await Promise.all(servers.map(server => new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))));
  const bases = servers.map(server => `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const controller = new AbortController();
  function client(index = 1) {
    let cookie = '';
    return {
      async call(method: string, path: string, body?: unknown) {
        const response = await fetch(bases[index] + path, { method, headers: { Cookie: cookie, 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        const set = response.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
        return { response, data: await response.json() };
      },
      async events() {
        const response = await fetch(bases[index] + '/api/events', { headers: { Cookie: cookie }, signal: controller.signal });
        assert.equal(response.status, 200);
        const reader = response.body!.getReader(), decoder = new TextDecoder();
        let buffer = '';
        return {
          async session(kind: string, why?: string) {
            for (;;) {
              const boundary = buffer.indexOf('\n\n');
              if (boundary < 0) { const r = await reader.read(); assert.equal(r.done, false, 'SSE stream closed before expected event'); buffer += decoder.decode(r.value, { stream: true }); continue; }
              const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
              if (!frame.startsWith('event: session\n')) continue;
              const data = JSON.parse(frame.split('data: ')[1]);
              if (data.kind === kind && (why === undefined || data.why === why)) return data;
            }
          },
          close: () => reader.cancel(),
        };
      },
    };
  }
  try {
    const admin = client(0), guest = client(), member = client(), other = client();
    assert.equal((await admin.call('POST', '/api/auth/register', { email: 'admin@example.com', password: 'secret123' })).response.status, 201);
    const g = await guest.call('POST', '/api/auth/guest');
    const u = await member.call('POST', '/api/auth/register', { email: 'member@example.com', password: 'secret123' });
    assert.equal(g.response.status, 201); assert.equal(u.response.status, 201);
    assert.equal((await other.call('POST', '/api/auth/guest')).response.status, 201);
    for (const [target, id] of [[guest, g.data.user.id], [member, u.data.user.id]] as const) {
      const events = await target.events(); await events.session('enabled');
      assert.equal((await admin.call('POST', `/api/admin/users/${id}/disable`, { disabled: true })).response.status, 200);
      await events.session('signedOut', 'suspended');
      const me = await target.call('GET', '/api/auth/me');
      assert.equal(me.response.status, 401); assert.equal(me.response.headers.get('x-isodraw-signed-out'), 'suspended');
      assert.equal((await target.call('GET', '/api/projects')).response.status, 401);
      assert.equal((await target.call('POST', '/api/auth/guest')).response.status, 401);
      assert.equal((await other.call('GET', '/api/auth/me')).response.status, 200);
      const reconnect = await target.events(); await reconnect.session('signedOut', 'suspended');
      assert.equal((await admin.call('POST', `/api/admin/users/${id}/disable`, { disabled: false })).response.status, 200);
      await Promise.all([events.session('enabled'), reconnect.session('enabled')]);
      const restored = await target.call('GET', '/api/auth/me');
      assert.equal(restored.response.status, 200); assert.equal(restored.data.user.id, id);
      assert.equal((await target.call('GET', '/api/projects')).response.status, 200);
      await Promise.all([events.close(), reconnect.close()]);
    }
    // Bulk lock and enable use the same account-scoped events.
    const gs = await guest.events(), us = await member.events(); await Promise.all([gs.session('enabled'), us.session('enabled')]);
    const ids = [g.data.user.id, u.data.user.id];
    assert.equal((await admin.call('POST', '/api/admin/users/bulk', { ids, action: 'lock' })).data.done, 2);
    await Promise.all([gs.session('signedOut', 'suspended'), us.session('signedOut', 'suspended')]);
    // Explicit session revocation while suspended is final, even after enable.
    assert.equal((await admin.call('POST', `/api/admin/users/${ids[1]}/sessions/end-all`)).response.status, 200);
    await us.session('signedOut', 'admin');
    assert.equal((await admin.call('POST', '/api/admin/users/bulk', { ids, action: 'unlock' })).data.done, 2);
    await gs.session('enabled');
    assert.equal((await guest.call('GET', '/api/auth/me')).response.status, 200);
    assert.equal((await member.call('GET', '/api/auth/me')).response.status, 401);
    const cfg = (await admin.call('GET', '/api/admin/settings')).data.settings;
    cfg.security.accessMode = 'account';
    assert.equal((await admin.call('PUT', '/api/admin/settings', { settings: cfg })).response.status, 200);
    assert.equal((await guest.call('GET', '/api/auth/me')).response.status, 401);
    assert.equal((await client().call('POST', '/api/auth/guest')).response.status, 403);
    assert.equal((await admin.call('GET', '/api/auth/me')).response.status, 200);
  } finally {
    controller.abort();
    await Promise.all(servers.map(server => { server.closeAllConnections(); return new Promise<void>(resolve => server.close(() => resolve())); }));
    await cache.close();
  }
});
