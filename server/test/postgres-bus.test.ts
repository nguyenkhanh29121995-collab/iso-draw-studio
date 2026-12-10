/**
 * Against a real PostgreSQL (skipped without TEST_DATABASE_URL, e.g.
 * TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm test): migrations incl. the Yjs
 * column, and two API processes WITHOUT Redis keeping live rooms and presence in step through
 * LISTEN/NOTIFY.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, it } from 'node:test';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import pg from 'pg';
import * as sync from 'y-protocols/sync';
import * as Y from 'yjs';
import { WebSocket } from 'ws';
import { createApp, defaultConfig } from '../src/app.js';
import { pgBus } from '../src/bus.js';
import { MemoryCache } from '../src/cache/memory.js';
import { createCollab } from '../src/collab.js';
import { attachPresence } from '../src/presence.js';
import { PostgresStore } from '../src/store/postgres.js';
import { applyJsonToY, YJsonView, type Json } from '../src/ymodel.js';

const admin = process.env.TEST_DATABASE_URL;
const skip = !admin && 'set TEST_DATABASE_URL to run the PostgreSQL tests';
const name = 'isodraw_test_' + Date.now().toString(36);
let url = '';
before(async () => {
  if (!admin) return;
  const c = new pg.Client({ connectionString: admin }); await c.connect();
  await c.query(`CREATE DATABASE ${name}`); await c.end();
  const u = new URL(admin); u.pathname = '/' + name; url = u.toString();
  const s = new PostgresStore(url); await s.migrate(); await s.close();
});
after(async () => {
  if (!admin) return;
  const c = new pg.Client({ connectionString: admin }); await c.connect();
  await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); await c.end();
});

type Node = { id: string; kind: string; type: string; text: { title: string }; style: { fill: string } };
type Doc = { id: string; name: string; pages: { id: string; name: string; nodes: Node[]; edges: unknown[] }[] };
const node = (id: string): Node => ({ id, kind: 'shape', type: 'process', text: { title: id }, style: { fill: '#ffffff' } });
const until = async (cond: () => boolean, what: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('Timed out: ' + what); await new Promise((r) => setTimeout(r, 15)); }
};
const frame = (write: (e: encoding.Encoder) => void) => { const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); write(e); return encoding.toUint8Array(e); };

it('two API processes without Redis: live edits travel over LISTEN/NOTIFY, large ones through the database', { skip }, async () => {
  const stores = [new PostgresStore(url), new PostgresStore(url)];
  const buses = [pgBus(url), pgBus(url)];
  const [one, two] = stores.map((s, i) => createCollab(s, { bus: buses[i], appendDelayMs: 50 }));
  try {
    await stores[0].createUser({ id: 'u1', email: 'u@example.com', name: 'U', passwordHash: 'x', createdAt: Date.now() });
    const doc: Doc = { id: 'pg1', name: 'P', pages: [{ id: 'pg', name: 'Page', nodes: [node('a'), node('b')], edges: [] }] };
    await stores[0].createProject({ id: 'pg1', ownerId: 'u1', name: 'P', data: doc, pages: 1, version: 1, createdAt: Date.now(), updatedAt: Date.now(), updatedBy: 'u1', deletedAt: null });
    await until(() => buses.every((b) => b.ready()), 'listeners connected');
    const browser = async (collab: ReturnType<typeof createCollab>) => {
      const ydoc = new Y.Doc(), view = new YJsonView(ydoc);
      const conn = { userId: 'u1', canEdit: true, send: (f: Uint8Array) => {
        const d = decoding.createDecoder(f); decoding.readVarUint(d);
        const reply = encoding.createEncoder(); encoding.writeVarUint(reply, 0);
        sync.readSyncMessage(d, reply, ydoc, 'remote');
        if (encoding.length(reply) > 1) collab.receive('pg1', conn, encoding.toUint8Array(reply));
      } };
      ydoc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') collab.receive('pg1', conn, frame((e) => sync.writeUpdate(e, u))); });
      await collab.join('pg1', conn, () => undefined);
      collab.receive('pg1', conn, frame((e) => sync.writeSyncStep1(e, ydoc)));
      await until(() => (view.json() as unknown as Doc).pages?.[0]?.nodes.length === 2, 'synced');
      return { get json() { return view.json() as unknown as Doc; }, edit(fn: (d: Doc) => Doc) { const prev = this.json; applyJsonToY(ydoc, prev as unknown as Json, fn(prev) as unknown as Json, 'local'); } };
    };
    const x = await browser(one), y = await browser(two);
    const savedVersion = (await stores[0].projectHead('pg1'))!.version;

    // a keystroke on process one shows up on process two before anything is saved
    x.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: d.pages[0].nodes.map((n) => n.id === 'a' ? { ...n, text: { title: 'over NOTIFY' } } : n) }] }));
    await until(() => y.json.pages[0].nodes[0].text.title === 'over NOTIFY', 'NOTIFY delivery', 2000);
    assert.equal((await stores[0].projectHead('pg1'))!.version, savedVersion, 'no full save was needed');

    // typing into the same title on both processes merges character by character
    x.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: d.pages[0].nodes.map((n) => n.id === 'b' ? { ...n, text: { title: 'API ' + n.text.title } } : n) }] }));
    y.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: d.pages[0].nodes.map((n) => n.id === 'b' ? { ...n, text: { title: n.text.title + ' v2' } } : n) }] }));
    for (const b of [x, y]) await until(() => b.json.pages[0].nodes[1].text.title === 'API b v2', 'text merge across processes');

    // a big paste does not fit a NOTIFY: saved at once, loaded by the other process
    const many = Array.from({ length: 250 }, (_, i) => node('m' + i));
    y.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: [...d.pages[0].nodes, ...many] }] }));
    await until(() => x.json.pages[0].nodes.length === 252, 'large edit via the database', 5000);

    // edits went to the append log; a compaction writes JSON + binary state and empties the log
    assert.ok((await stores[0].projectHead('pg1'))!.seq > 0, 'updates were appended');
    await one.flush('pg1'); await two.flush('pg1');
    const row = await stores[0].getYState('pg1');
    assert.ok(row?.ydoc instanceof Uint8Array && row.ydoc.length > 1000);
    assert.equal((row!.data as Doc).pages[0].nodes.length, 252);
    assert.equal((await stores[0].listYUpdates('pg1', 0)).length, 0, 'compaction removed the rows it covered');

    // a picture pasted live: stored once in the blob table, the document keeps the key
    const img = 'data:image/png;base64,' + 'Q'.repeat(50_000);
    x.edit((d) => ({ ...d, assets: { pic: { id: 'pic', mime: 'image/png', dataUrl: img, hash: 'h', width: 1, height: 1 } } } as Doc));
    await until(() => (y.json as unknown as { assets?: Record<string, { dataUrl: string; blob?: string }> }).assets?.pic?.blob !== undefined, 'picture moved to the blob table', 5000);
    const key = (y.json as unknown as { assets: Record<string, { blob: string }> }).assets.pic.blob;
    assert.equal((await stores[0].getBlob(key))?.data, img);
  } finally {
    await Promise.allSettled([one.close(), two.close()]);
    await Promise.allSettled([...buses.map((b) => b.close()), ...stores.map((s) => s.close())]);
  }
});

it('presence across two processes without Redis', { skip }, async () => {
  const stores = [new PostgresStore(url), new PostgresStore(url)];
  const buses = [pgBus(url), pgBus(url)];
  const servers = stores.map((store, i) => {
    const cfg = defaultConfig({ collab: createCollab(store, { bus: buses[i] }) });
    let notify: (id: string, v: number) => void = () => undefined;
    const server = createServer(createApp(store, new MemoryCache(), cfg, (id, v) => notify(id, v)));
    notify = attachPresence(server, store, cfg, buses[i]).publish;
    return { server, cfg };
  });
  const sockets: WebSocket[] = [];
  try {
    await Promise.all(servers.map(({ server }) => new Promise<void>((r) => server.listen(0, '127.0.0.1', r))));
    await until(() => buses.every((b) => b.ready()), 'listeners connected');
    const bases = servers.map(({ server }) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const reg = await fetch(bases[0] + '/api/auth/register', { method: 'POST', headers: { 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Alice', email: 'alice@example.com', password: 'password123' }) });
    const cookie = reg.headers.get('set-cookie')!.split(';')[0];
    const doc = { id: 'pgtwo', name: 'P', pages: [{ id: 'pg', name: 'Page', nodes: [], edges: [] }] };
    assert.equal((await fetch(bases[0] + '/api/projects', { method: 'POST', headers: { Cookie: cookie, 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'pgtwo', name: 'P', data: doc }) })).status, 201);
    const seen: { peers: number }[] = [{ peers: 0 }, { peers: 0 }];
    await Promise.all(bases.map((base, i) => new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(base.replace('http:', 'ws:') + '/api/projects/pgtwo/presence?cv=2', { headers: { Cookie: cookie, Origin: base } });
      ws.on('message', (raw, binary) => { if (binary) return; const m = JSON.parse(raw.toString()); if (m.type === 'presence') seen[i].peers = m.peers.length; });
      sockets.push(ws); ws.once('open', () => resolve()); ws.once('error', reject);
    })));
    await until(() => seen[0].peers === 1 && seen[1].peers === 1, 'each process sees the tab on the other one');
  } finally {
    for (const ws of sockets) ws.terminate();
    await Promise.all(servers.map(({ server, cfg }) => new Promise<void>((r) => { void cfg.collab?.close(); server.close(() => r()); })));
    await Promise.allSettled([...buses.map((b) => b.close()), ...stores.map((s) => s.close())]);
  }
});
