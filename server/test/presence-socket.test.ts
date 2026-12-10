import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import { WebSocket } from 'ws';
import { createApp, defaultConfig } from '../src/app.js';
import { attachPresence } from '../src/presence.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';

it('broadcasts presence and project versions to authorized sockets', async () => {
  const store = new MemoryStore();
  const cfg = defaultConfig();
  let notify: (id: string, version: number) => void = () => undefined;
  const server = createServer(createApp(store, new MemoryCache(), cfg, (id, version) => notify(id, version)));
  notify = attachPresence(server, store, cfg).publish;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const wsUrl = base.replace('http:', 'ws:') + '/api/projects/p100/presence';
  const sockets: WebSocket[] = [];
  type Snapshot = { version?: number; peers: { name: string; x?: number; selection?: string[] }[] };
  const inbox = new WeakMap<WebSocket, Snapshot[]>();
  const waiters = new WeakMap<WebSocket, (value: Snapshot) => void>();
  const connect = (cookie: string) => new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { headers: { Cookie: cookie, Origin: base } });
    inbox.set(ws, []);
    ws.on('message', (raw, binary) => {
      if (binary) return; // Yjs sync frames (collab-socket.test.ts covers those)
      const data = JSON.parse(raw.toString()) as Snapshot & { type?: string };
      if (data.type !== 'presence') return;
      const waiting = waiters.get(ws);
      if (waiting) { waiters.delete(ws); waiting(data); }
      else inbox.get(ws)!.push(data);
    });
    sockets.push(ws); ws.once('open', () => resolve(ws)); ws.once('error', reject);
  });
  const message = (ws: WebSocket) => new Promise<Snapshot>((resolve, reject) => {
    const queued = inbox.get(ws)?.shift(); if (queued) { resolve(queued); return; }
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for presence')), 1000);
    waiters.set(ws, (data) => { clearTimeout(timeout); resolve(data); });
  });
  try {
    const register = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Alice', email: 'alice@example.com', password: 'password123' }) });
    const cookie = register.headers.get('set-cookie')!.split(';')[0];
    const owner = (path: string, method: string, body: unknown) => fetch(base + path, { method, headers: { Cookie: cookie, 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await owner('/api/projects', 'POST', { id: 'p100', name: 'Test', data: { pages: [{}] } })).status, 201);
    await assert.rejects(connect(''), /401/);
    const a = await connect(cookie);
    assert.equal((await message(a)).peers.length, 0);
    const first = message(a);
    const b = await connect(cookie);
    assert.equal((await first).peers[0].name, 'Alice');
    assert.equal((await message(b)).peers.length, 1);
    const moved = message(b);
    a.send(JSON.stringify({ type: 'cursor', pageId: 'page-1', x: 27, y: 13, selection: ['shape-1'] }));
    const peer = (await moved).peers[0];
    assert.equal(peer.x, 27);
    assert.deepEqual(peer.selection, ['shape-1']);
    const changed = message(b);
    assert.equal((await owner('/api/projects/p100', 'PUT', { data: { pages: [{}] }, baseVersion: 1 })).status, 200);
    assert.equal((await changed).version, 2);
  } finally {
    for (const ws of sockets) ws.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
