import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as sync from 'y-protocols/sync';
import * as Y from 'yjs';
import { WebSocket } from 'ws';
import { createApp, defaultConfig } from '../src/app.js';
import { createCollab } from '../src/collab.js';
import { FrameAssembler, splitFrame } from '../src/chunks.js';
import { attachPresence } from '../src/presence.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';
import { applyJsonToY, YJsonView, type Json } from '../src/ymodel.js';

type Node = { id: string; kind: string; type: string; text: { title: string }; style: { fill: string }; transform: { x: number; y: number } };
type Doc = { id: string; name: string; pages: { id: string; name: string; nodes: Node[]; edges: unknown[] }[] };
const node = (id: string, x: number): Node => ({ id, kind: 'shape', type: 'process', text: { title: id }, style: { fill: '#ffffff' }, transform: { x, y: 0 } });
const until = async (cond: () => boolean, what: string, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('Timed out: ' + what); await new Promise((r) => setTimeout(r, 10)); }
};
const frame = (write: (e: encoding.Encoder) => void) => { const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); write(e); return encoding.toUint8Array(e); };

/** A minimal browser: a Y.Doc kept in sync over the presence socket. */
class Editor {
  doc = new Y.Doc();
  view = new YJsonView(this.doc);
  hello?: { collab: boolean; gen?: string; version?: number };
  synced = false;
  notices: string[] = [];
  pieces = new FrameAssembler();
  framesIn = 0;
  constructor(readonly ws: WebSocket) {
    const out = (f: Uint8Array) => { for (const piece of splitFrame(f)) ws.send(piece); };
    this.doc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') out(frame((e) => sync.writeUpdate(e, u))); });
    ws.on('message', (raw, binary) => {
      if (!binary) {
        const m = JSON.parse(raw.toString());
        if (m.type === 'hello') { this.hello = m; if (m.collab) out(frame((e) => sync.writeSyncStep1(e, this.doc))); }
        if (m.type === 'notice') this.notices.push(m.text);
        return;
      }
      this.framesIn++;
      const whole = this.pieces.push(new Uint8Array(raw as Buffer));
      if (!whole) return;
      const d = decoding.createDecoder(whole);
      decoding.readVarUint(d);
      const reply = encoding.createEncoder(); encoding.writeVarUint(reply, 0);
      const kind = sync.readSyncMessage(d, reply, this.doc, 'remote');
      if (encoding.length(reply) > 1) out(encoding.toUint8Array(reply));
      if (kind === sync.messageYjsSyncStep2) this.synced = true;
    });
  }
  get json() { return this.view.json() as unknown as Doc; }
  edit(fn: (d: Doc) => Doc) { const prev = this.json; applyJsonToY(this.doc, prev as unknown as Json, fn(prev) as unknown as Json, 'local'); }
}
const setNode = (d: Doc, id: string, fn: (n: Node) => Node): Doc => ({ ...d, pages: d.pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => n.id === id ? fn(n) : n) })) });

it('live editors merge concurrent edits without conflicts; the room saves JSON + Yjs state; old REST saves merge too', async () => {
  const store = new MemoryStore();
  const cfg = defaultConfig({ collab: createCollab(store, { appendDelayMs: 20, idleMs: 60 }) });
  let notify: (id: string, version: number) => void = () => undefined;
  const server = createServer(createApp(store, new MemoryCache(), cfg, (id, version) => notify(id, version)));
  notify = attachPresence(server, store, cfg).publish;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const sockets: WebSocket[] = [];
  const connect = (cookie: string) => new Promise<Editor>((resolve, reject) => {
    const ws = new WebSocket(base.replace('http:', 'ws:') + '/api/projects/shared1/presence?cv=2', { headers: { Cookie: cookie, Origin: base } });
    const ed = new Editor(ws);
    sockets.push(ws); ws.once('open', () => resolve(ed)); ws.once('error', reject);
  });
  const account = async (name: string) => {
    const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email: `${name.toLowerCase()}@example.com`, password: 'password123' }) });
    return r.headers.get('set-cookie')!.split(';')[0];
  };
  const call = (cookie: string, path: string, method = 'GET', body?: unknown) => fetch(base + path, { method, headers: { Cookie: cookie, 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    const alice = await account('Alice'), bob = await account('Bob'), carol = await account('Carol');
    const doc: Doc = { id: 'shared1', name: 'Shared', pages: [{ id: 'pg1', name: 'Page 1', nodes: [node('n1', 0), node('n2', 200)], edges: [] }] };
    assert.equal((await call(alice, '/api/projects', 'POST', { id: 'shared1', name: 'Shared', data: doc })).status, 201);
    const editLink = await (await call(alice, '/api/projects/shared1/shares', 'POST', { role: 'edit' })).json() as { token: string };
    const viewLink = await (await call(alice, '/api/projects/shared1/shares', 'POST', { role: 'view' })).json() as { token: string };
    assert.equal((await call(bob, '/api/share/' + editLink.token)).status, 200);
    assert.equal((await call(carol, '/api/share/' + viewLink.token)).status, 200);

    const a = await connect(alice), b = await connect(bob);
    await until(() => a.synced && b.synced, 'initial sync');
    assert.equal(a.hello?.collab, true);
    assert.equal(a.hello?.gen, b.hello?.gen);

    // v1.31.1: a browser still on an older app (no document model version) is kept out of the live
    // room — it saves whole documents behind the version check — and is asked to reload
    const old = new WebSocket(base.replace('http:', 'ws:') + '/api/projects/shared1/presence', { headers: { Cookie: bob, Origin: base } });
    sockets.push(old);
    const said: { type?: string; collab?: boolean; text?: string }[] = [];
    old.on('message', (data, binary) => { if (!binary) said.push(JSON.parse(String(data))); });
    await until(() => said.some((m) => m.type === 'hello') && said.some((m) => m.type === 'notice'), 'outdated browser told');
    assert.equal(said.find((m) => m.type === 'hello')!.collab, false);
    assert.match(said.find((m) => m.type === 'notice')!.text!, /Reload the page/);
    old.close();
    assert.deepEqual(a.json.pages[0].nodes.map((n) => n.id), ['n1', 'n2']);

    // the same block, different fields, at the same moment — plus a new block from each side
    a.edit((d) => setNode(d, 'n1', (n) => ({ ...n, text: { title: 'Title from Alice' } })));
    b.edit((d) => setNode(d, 'n1', (n) => ({ ...n, style: { fill: '#ff0000' } })));
    a.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: [...d.pages[0].nodes, node('fromA', 400)] }] }));
    b.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: [...d.pages[0].nodes, node('fromB', 600)] }] }));
    for (const ed of [a, b]) await until(() => ed.json.pages[0].nodes.length === 4 && ed.json.pages[0].nodes[0].style.fill === '#ff0000' && ed.json.pages[0].nodes[0].text.title === 'Title from Alice', 'merged view');
    assert.deepEqual(a.json, b.json);

    // the room writes the plain JSON for REST readers (GET flushes unsaved live changes first)
    const saved = await (await call(alice, '/api/projects/shared1')).json() as { data: Doc; version: number };
    assert.equal(saved.data.pages[0].nodes.length, 4);
    assert.equal(saved.data.pages[0].nodes.find((n) => n.id === 'n1')!.style.fill, '#ff0000');
    assert.ok(saved.version > 1);

    // a view-only member receives live edits, but what it sends is ignored
    const c = await connect(carol);
    await until(() => c.synced, 'viewer sync');
    assert.equal(c.json.pages[0].nodes.length, 4);
    c.edit((d) => setNode(d, 'n2', (n) => ({ ...n, text: { title: 'Vandalised' } })));
    a.edit((d) => setNode(d, 'n2', (n) => ({ ...n, transform: { x: 250, y: 30 } })));
    await until(() => b.json.pages[0].nodes.find((n) => n.id === 'n2')!.transform.y === 30, 'edit after the viewer');
    assert.equal(b.json.pages[0].nodes.find((n) => n.id === 'n2')!.text.title, 'n2');

    // an older client that still saves whole documents, starting from version 1: only ITS change lands
    const legacy = structuredClone(doc);
    legacy.pages[0].nodes[1].text.title = 'Renamed over REST';
    const put = await call(bob, '/api/projects/shared1', 'PUT', { name: 'Shared', data: legacy, baseVersion: 1 });
    assert.equal(put.status, 200);
    for (const ed of [a, b]) await until(() => ed.json.pages[0].nodes.find((n) => n.id === 'n2')!.text.title === 'Renamed over REST', 'REST save reaches live editors');
    assert.equal(a.json.pages[0].nodes.length, 4, 'live additions survive the REST save');
    assert.equal(a.json.pages[0].nodes[0].style.fill, '#ff0000');
    assert.equal(a.json.pages[0].nodes.find((n) => n.id === 'n2')!.transform.y, 30);

    // everyone leaves; the room is saved and closed. The next visitor continues the same Yjs document.
    const gen = a.hello!.gen, finalTitles = a.json.pages[0].nodes.map((n) => n.text.title);
    assert.deepEqual(finalTitles.slice(0, 2), ['Title from Alice', 'Renamed over REST']);
    assert.deepEqual(finalTitles.slice(2).sort(), ['fromA', 'fromB']); // two inserts at one spot: Yjs picks the order
    for (const ws of sockets.splice(0)) ws.close();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(cfg.collab!.hasRoom('shared1'), false);
    const again = await connect(alice);
    await until(() => again.synced, 'resync after reopening');
    assert.equal(again.hello?.gen, gen);
    assert.deepEqual(again.json.pages[0].nodes.map((n) => n.text.title), finalTitles);
  } finally {
    for (const ws of sockets) ws.terminate();
    await cfg.collab?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('pictures leave the document (blob table, fetched by key); large frames still travel in pieces', async () => {
  const store = new MemoryStore();
  const cfg = defaultConfig({ collab: createCollab(store, { appendDelayMs: 20 }) });
  const server = createServer(createApp(store, new MemoryCache(), cfg));
  attachPresence(server, store, cfg);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const sockets: WebSocket[] = [];
  try {
    const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Big', email: 'big@example.com', password: 'password123' }) });
    const cookie = r.headers.get('set-cookie')!.split(';')[0];
    const image = 'data:image/png;base64,' + 'A'.repeat(1_500_000);
    // a big page too (≈ 600 KB of Yjs state), to exercise the pieces
    const many = Array.from({ length: 1500 }, (_, i) => node('n' + i, i));
    const doc = { id: 'bigdoc', name: 'Big', assets: { img: { id: 'img', mime: 'image/png', dataUrl: image, hash: 'h', width: 1, height: 1 } }, pages: [{ id: 'pg', name: 'Page', nodes: many, edges: [] }] };
    assert.equal((await fetch(base + '/api/projects', { method: 'POST', headers: { Cookie: cookie, 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'bigdoc', name: 'Big', data: doc }) })).status, 201);
    // the stored JSON keeps only the key; the picture is served once, cacheable, by key
    const stored = (await store.getProject('bigdoc'))!.data as { assets: Record<string, { dataUrl: string; blob: string }> };
    assert.equal(stored.assets.img.dataUrl, '');
    const key = stored.assets.img.blob;
    const fetched = await fetch(base + '/api/blobs/' + key);
    assert.equal(fetched.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(await fetched.text(), image);
    const connect = () => new Promise<Editor>((resolve, reject) => {
      const ws = new WebSocket(base.replace('http:', 'ws:') + '/api/projects/bigdoc/presence?cv=2', { headers: { Cookie: cookie, Origin: base }, maxPayload: 512 * 1024 }); // a strict proxy
      const ed = new Editor(ws); sockets.push(ws); ws.once('open', () => resolve(ed)); ws.once('error', reject);
    });
    const a = await connect();
    await until(() => a.synced, 'first sync', 8000);
    assert.equal((a.view.json() as { assets: Record<string, { blob: string }> }).assets.img.blob, key);
    assert.ok(a.framesIn > 2, 'the large first sync came in pieces');
    // a picture pasted live goes to the blob table too: the others get the key, not 2 MB
    const image2 = 'data:image/png;base64,' + 'B'.repeat(2_000_000);
    const prev = a.view.json();
    applyJsonToY(a.doc, prev, { ...(prev as Record<string, Json>), assets: { ...(prev as { assets: Record<string, Json> }).assets, img2: { id: 'img2', mime: 'image/png', dataUrl: image2, hash: 'h2', width: 1, height: 1 } } } as Json, 'local');
    await until(() => ((a.view.json() as { assets: Record<string, { dataUrl: string }> }).assets.img2?.dataUrl === ''), 'the room moved the pasted picture out', 8000);
    const key2 = (a.view.json() as { assets: Record<string, { blob: string }> }).assets.img2.blob;
    assert.equal(await (await fetch(base + '/api/blobs/' + key2)).text(), image2);
    const b = await connect();
    await until(() => b.synced && !!(b.view.json() as { assets: Record<string, unknown> }).assets?.img2, 'another browser', 8000);
    await cfg.collab!.flush('bigdoc');
    const row = await store.getYState('bigdoc');
    assert.ok(row!.ydoc!.length < 1_000_000, `stored state stays small (${row!.ydoc!.length} bytes)`);
  } finally {
    for (const ws of sockets) ws.terminate();
    await cfg.collab?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('a JSON-only write with no Yjs state (backup restore) starts a new generation; the client refuses older local state', async () => {
  const store = new MemoryStore();
  const collab = createCollab(store, { appendDelayMs: 5, idleMs: 10 });
  await store.createUser({ id: 'u1', email: 'u@example.com', name: 'U', passwordHash: 'x', createdAt: 0 });
  const doc = { id: 'p2', name: 'P', pages: [{ id: 'pg', name: 'Page', nodes: [], edges: [] }] };
  await store.createProject({ id: 'p2', ownerId: 'u1', name: 'P', data: doc, pages: 1, version: 1, createdAt: 0, updatedAt: 0, updatedBy: 'u1', deletedAt: null });
  const sent: Uint8Array[] = [];
  const conn = { userId: 'u1', canEdit: true, send: (f: Uint8Array) => sent.push(f) };
  let first = '';
  await collab.join('p2', conn, (info) => { first = info.gen; });
  collab.leave('p2', conn);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(collab.hasRoom('p2'), false);
  const row = await store.getYState('p2');
  assert.ok(row?.ydoc, 'the built state was stored');
  // a write that brings only JSON (a backup restore): the Yjs state is dropped
  await store.updateProject('p2', row!.version, { name: 'P', data: { ...doc, name: 'Changed' }, pages: 1, updatedBy: 'u1' }, 1);
  assert.equal((await store.getYState('p2'))!.ydoc, null);
  let second = '';
  await collab.join('p2', conn, (info) => { second = info.gen; });
  assert.notEqual(second, first);
  await collab.close();
});

it('two server processes on one database (no Redis) fold each other\'s saves instead of overwriting them', async () => {
  const store = new MemoryStore();
  await store.createUser({ id: 'u1', email: 'u@example.com', name: 'U', passwordHash: 'x', createdAt: 0 });
  const doc: Doc = { id: 'p3', name: 'P', pages: [{ id: 'pg', name: 'Page', nodes: [node('a', 0), node('b', 100)], edges: [] }] };
  await store.createProject({ id: 'p3', ownerId: 'u1', name: 'P', data: doc, pages: 1, version: 1, createdAt: 0, updatedAt: 0, updatedBy: 'u1', deletedAt: null });
  const one = createCollab(store, { appendDelayMs: 5 }), two = createCollab(store, { appendDelayMs: 5 });
  /** a browser attached to one process: frames in both directions applied directly */
  const browser = async (collab: ReturnType<typeof createCollab>) => {
    const ydoc = new Y.Doc(), view = new YJsonView(ydoc);
    const conn = { userId: 'u1', canEdit: true, send: (f: Uint8Array) => {
      const d = decoding.createDecoder(f); decoding.readVarUint(d);
      const reply = encoding.createEncoder(); encoding.writeVarUint(reply, 0);
      sync.readSyncMessage(d, reply, ydoc, 'remote');
      if (encoding.length(reply) > 1) collab.receive('p3', conn, encoding.toUint8Array(reply));
    } };
    ydoc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') collab.receive('p3', conn, frame((e) => sync.writeUpdate(e, u))); });
    await collab.join('p3', conn, () => undefined);
    collab.receive('p3', conn, frame((e) => sync.writeSyncStep1(e, ydoc)));
    return { ydoc, get json() { return view.json() as unknown as Doc; }, edit(fn: (d: Doc) => Doc) { const prev = this.json; applyJsonToY(ydoc, prev as unknown as Json, fn(prev) as unknown as Json, 'local'); } };
  };
  const x = await browser(one), y = await browser(two);
  await until(() => x.json.pages?.[0]?.nodes.length === 2 && y.json.pages?.[0]?.nodes.length === 2, 'both synced');
  x.edit((d) => setNode(d, 'a', (n) => ({ ...n, text: { title: 'via process one' } })));
  y.edit((d) => setNode(d, 'b', (n) => ({ ...n, text: { title: 'via process two' } })));
  await one.flush('p3'); await two.flush('p3'); await one.flush('p3');
  const titles = ((await store.getProject('p3'))!.data as Doc).pages[0].nodes.map((n) => n.text.title);
  assert.deepEqual(titles, ['via process one', 'via process two']);
  // without Redis process one learns about it on its next save, folds it in and passes it on
  x.edit((d) => setNode(d, 'a', (n) => ({ ...n, style: { fill: '#123456' } })));
  await one.flush('p3');
  await until(() => x.json.pages[0].nodes[1].text.title === 'via process two', 'fold reached the browser');
  const final = ((await store.getProject('p3'))!.data as Doc).pages[0].nodes;
  assert.deepEqual(final.map((n) => [n.text.title, n.style.fill]), [['via process one', '#123456'], ['via process two', '#ffffff']]);
  await one.close(); await two.close();
});

it('live edits meet the same server rules as saves: switched-off shapes become a plain shape, the page limit holds', async () => {
  const store = new MemoryStore();
  const cfg = defaultConfig({ collab: createCollab(store, { appendDelayMs: 5 }) });
  createApp(store, new MemoryCache(), cfg); // wires the room rules
  await store.createUser({ id: 'u1', email: 'u@example.com', name: 'U', passwordHash: 'x', createdAt: 0 });
  await store.saveSettings({ shapes: { enabled: true, off: ['s:database'] }, limits: { maxPagesPerProject: 2 } }, 'u1', 0);
  const doc: Doc = { id: 'p4', name: 'P', pages: [{ id: 'pg', name: 'Page', nodes: [node('a', 0)], edges: [] }] };
  await store.createProject({ id: 'p4', ownerId: 'u1', name: 'P', data: doc, pages: 1, version: 1, createdAt: 0, updatedAt: 0, updatedBy: 'u1', deletedAt: null });
  const collab = cfg.collab!;
  const ydoc = new Y.Doc(), view = new YJsonView(ydoc), notices: string[] = [];
  const conn = { userId: 'u1', canEdit: true, notify: (m: unknown) => notices.push((m as { text: string }).text), send: (f: Uint8Array) => {
    const d = decoding.createDecoder(f); decoding.readVarUint(d);
    const reply = encoding.createEncoder(); encoding.writeVarUint(reply, 0);
    sync.readSyncMessage(d, reply, ydoc, 'remote');
    if (encoding.length(reply) > 1) collab.receive('p4', conn, encoding.toUint8Array(reply));
  } };
  ydoc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') collab.receive('p4', conn, frame((e) => sync.writeUpdate(e, u))); });
  await collab.join('p4', conn, () => undefined);
  collab.receive('p4', conn, frame((e) => sync.writeSyncStep1(e, ydoc)));
  await until(() => (view.json() as unknown as Doc).pages?.length === 1, 'synced');
  const edit = (fn: (d: Doc) => Doc) => { const prev = view.json() as unknown as Doc; applyJsonToY(ydoc, prev as unknown as Json, fn(prev) as unknown as Json, 'local'); };
  edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: [...d.pages[0].nodes, { ...node('db', 300), type: 'database' }] }] }));
  await until(() => (view.json() as unknown as Doc).pages[0].nodes[1].type !== 'database', 'shape replaced');
  assert.notEqual((view.json() as unknown as Doc).pages[0].nodes[1].type, 'database');
  assert.equal(notices.length, 1);
  edit((d) => ({ ...d, pages: [...d.pages, { id: 'p2', name: '2', nodes: [], edges: [] }, { id: 'p3', name: '3', nodes: [], edges: [] }] }));
  await until(() => (view.json() as unknown as Doc).pages.length === 2, 'page limit');
  await collab.close();
});

/* ------------------------------------------------------------ several processes */

import type { Bus } from '../src/bus.js';
/** An in-memory stand-in for Redis / PostgreSQL NOTIFY shared by several "processes". */
function testHub(maxBytes = Infinity) {
  const subs = new Set<{ channel: string; fn: (m: string) => void }>();
  const reconnects = new Set<() => void>();
  const hub = { up: true, sent: 0, dropped: 0, reconnect() { hub.up = true; for (const fn of reconnects) fn(); } };
  const bus = (): Bus => {
    const mine = new Set<{ channel: string; fn: (m: string) => void }>();
    return {
      kind: 'postgres', maxBytes,
      publish(channel, message) {
        if (!hub.up || message.length > maxBytes) { hub.dropped++; return; }
        hub.sent++;
        for (const sub of subs) if (sub.channel === channel && !mine.has(sub)) queueMicrotask(() => sub.fn(message));
      },
      subscribe(channel, fn) { const sub = { channel, fn }; subs.add(sub); mine.add(sub); },
      onReconnect(fn) { reconnects.add(fn); },
      ready: () => hub.up,
      close: async () => undefined
    };
  };
  return { hub, bus };
}
async function processesWith(maxBytes: number, opts: { pollMs?: number } = {}) {
  const store = new MemoryStore();
  await store.createUser({ id: 'u1', email: 'u@example.com', name: 'U', passwordHash: 'x', createdAt: 0 });
  const doc: Doc = { id: 'pm', name: 'P', pages: [{ id: 'pg', name: 'Page', nodes: [node('a', 0), node('b', 100)], edges: [] }] };
  await store.createProject({ id: 'pm', ownerId: 'u1', name: 'P', data: doc, pages: 1, version: 1, createdAt: 0, updatedAt: 0, updatedBy: 'u1', deletedAt: null });
  const { hub, bus } = testHub(maxBytes);
  const one = createCollab(store, { bus: bus(), appendDelayMs: 50, pollMs: opts.pollMs ?? 60_000 });
  const two = createCollab(store, { bus: bus(), appendDelayMs: 50, pollMs: opts.pollMs ?? 60_000 });
  const browser = async (collab: ReturnType<typeof createCollab>) => {
    const ydoc = new Y.Doc(), view = new YJsonView(ydoc);
    const conn = { userId: 'u1', canEdit: true, send: (f: Uint8Array) => {
      const d = decoding.createDecoder(f); decoding.readVarUint(d);
      const reply = encoding.createEncoder(); encoding.writeVarUint(reply, 0);
      sync.readSyncMessage(d, reply, ydoc, 'remote');
      if (encoding.length(reply) > 1) collab.receive('pm', conn, encoding.toUint8Array(reply));
    } };
    ydoc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') collab.receive('pm', conn, frame((e) => sync.writeUpdate(e, u))); });
    await collab.join('pm', conn, () => undefined);
    collab.receive('pm', conn, frame((e) => sync.writeSyncStep1(e, ydoc)));
    await until(() => (view.json() as unknown as Doc).pages?.[0]?.nodes.length === 2, 'synced');
    return { get json() { return view.json() as unknown as Doc; }, edit(fn: (d: Doc) => Doc) { const prev = this.json; applyJsonToY(ydoc, prev as unknown as Json, fn(prev) as unknown as Json, 'local'); } };
  };
  const x = await browser(one), y = await browser(two);
  return { store, hub, bus, one, two, x, y, close: async () => { await one.close(); await two.close(); } };
}

it('without Redis, small edits reach the other process at once over the bus (no save needed)', async () => {
  const { store, hub, x, y, close } = await processesWith(7800);
  try {
    x.edit((d) => setNode(d, 'a', (n) => ({ ...n, text: { title: 'typed on process one' } })));
    await until(() => y.json.pages[0].nodes[0].text.title === 'typed on process one', 'over the bus', 1000);
    assert.equal((await store.getProject('pm'))!.version, 1, 'arrived before any save');
    assert.ok(hub.sent > 0);
  } finally { await close(); }
});

it('an edit too large for the bus goes through the database: saved at once, the other process loads it', async () => {
  const { hub, x, y, close } = await processesWith(7800);
  try {
    const big = Array.from({ length: 300 }, (_, i) => node('n' + i, i * 10));
    x.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: [...d.pages[0].nodes, ...big] }] }));
    await until(() => y.json.pages[0].nodes.length === 302, 'large paste reached process two', 3000);
    assert.ok(hub.dropped === 0, 'nothing oversized was sent');
  } finally { await close(); }
});

it('a lost connection: messages missed meanwhile are recovered from the database (reconnect, and the version check)', async () => {
  const { hub, one, x, y, close } = await processesWith(7800, { pollMs: 50 });
  try {
    hub.up = false;
    x.edit((d) => setNode(d, 'b', (n) => ({ ...n, style: { fill: '#0a0a0a' } })));
    // checked before the update is appended to the log (appendDelayMs 50): since 1.15 the poll
    // finds appended updates too, so after that it may already have arrived the other way
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(y.json.pages[0].nodes[1].style.fill, '#ffffff', 'the bus was down');
    await one.flush('pm'); // saved by process one; the "saved" notice is lost too
    await until(() => y.json.pages[0].nodes[1].style.fill === '#0a0a0a', 'version check catches up', 2000);
    // and the other direction through a reconnect
    y.edit((d) => setNode(d, 'a', (n) => ({ ...n, style: { fill: '#b0b0b0' } })));
    hub.reconnect();
    await until(() => x.json.pages[0].nodes[0].style.fill === '#b0b0b0', 'reconnect catches up', 3000);
  } finally { await close(); }
});

it('a REST save while no room is open keeps the Yjs state current: same generation, live rooms elsewhere merge it', async () => {
  const { store, bus, two, y, close } = await processesWith(7800);
  try {
    // process two has the room; a client without the live channel saves through process three
    const three = createCollab(store, { bus: bus(), appendDelayMs: 10 });
    await two.flush('pm');
    const row = await store.getYState('pm');
    const legacy = structuredClone(row!.data) as Doc;
    legacy.pages[0].nodes[1].text.title = 'saved over REST';
    const res = await three.applyJson('pm', legacy as unknown as Json, 'u1', row!.version);
    assert.ok(res && 'version' in res);
    const after = await store.getYState('pm');
    assert.ok(after!.ydoc, 'the Yjs state was kept up to date');
    await until(() => y.json.pages[0].nodes[1].text.title === 'saved over REST', 'merged into the live room', 3000);
    await three.close();
  } finally { await close(); }
});

it('a room saved by 1.13 (text as plain strings) is upgraded to collaborative text when it opens', async () => {
  const { genesis } = await import('../src/ymodel.js');
  const store = new MemoryStore();
  await store.createUser({ id: 'u1', email: 'u@example.com', name: 'U', passwordHash: 'x', createdAt: 0 });
  const doc: Doc = { id: 'old', name: 'Old', pages: [{ id: 'pg', name: 'Page', nodes: [node('a', 0)], edges: [] }] };
  await store.createProject({ id: 'old', ownerId: 'u1', name: 'Old', data: doc, pages: 1, version: 1, createdAt: 0, updatedAt: 0, updatedBy: 'u1', deletedAt: null });
  const legacy = genesis(doc as unknown as Json, 'old:1').doc;
  const flatten = (m: Y.Map<unknown>) => { for (const [k, v] of [...m.entries()]) { if (v instanceof Y.Text) m.set(k, v.toString()); else if (v instanceof Y.Map) flatten(v); } };
  legacy.transact(() => flatten(legacy.getMap('doc')));
  assert.ok(await store.setYdoc('old', 1, Y.encodeStateAsUpdate(legacy)));
  const collab = createCollab(store, { appendDelayMs: 5 });
  const sent: Uint8Array[] = [];
  const conn = { userId: 'u1', canEdit: true, send: (f: Uint8Array) => sent.push(f) };
  await collab.join('old', conn, () => undefined);
  await collab.flush('old');
  const row = await store.getYState('old');
  const saved = new Y.Doc(); Y.applyUpdate(saved, row!.ydoc!);
  assert.ok(saved.getMap('doc').get('name') instanceof Y.Text);
  assert.equal((row!.data as Doc).pages[0].nodes[0].text.title, 'a');
  await collab.close();
});
