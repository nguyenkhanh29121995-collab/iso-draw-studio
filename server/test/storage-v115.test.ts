/** v1.15: storage that grows with the change (append + compaction), pictures as blobs, drag previews
 *  that are never stored, rules that run only for additions, one-download project state, gzip. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as sync from 'y-protocols/sync';
import * as Y from 'yjs';
import { createApp, defaultConfig } from '../src/app.js';
import { MemoryCache } from '../src/cache/memory.js';
import { createCollab, MSG_PREVIEW } from '../src/collab.js';
import { MemoryStore } from '../src/store/memory.js';
import { applyJsonToY, YJsonView, type Json } from '../src/ymodel.js';

type Node = { id: string; kind: string; type: string; text: { title: string }; transform: { x: number; y: number } };
type Doc = { id: string; name: string; pages: { id: string; name: string; nodes: Node[]; edges: unknown[] }[] };
const node = (id: string, x = 0): Node => ({ id, kind: 'shape', type: 'process', text: { title: id }, transform: { x, y: 0 } });
const until = async (cond: () => boolean, what: string, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('Timed out: ' + what); await new Promise((r) => setTimeout(r, 5)); }
};
const frame = (write: (e: encoding.Encoder) => void) => { const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); write(e); return encoding.toUint8Array(e); };

async function room(opts: Parameters<typeof createCollab>[1] = {}) {
  const store = new MemoryStore();
  await store.createUser({ id: 'u1', email: 'u@example.com', name: 'U', passwordHash: 'x', createdAt: 0 });
  const doc: Doc = { id: 'p', name: 'P', pages: [{ id: 'pg', name: 'Page', nodes: Array.from({ length: 50 }, (_, i) => node('n' + i, i * 10)), edges: [] }] };
  await store.createProject({ id: 'p', ownerId: 'u1', name: 'P', data: doc, pages: 1, version: 1, createdAt: 0, updatedAt: 0, updatedBy: 'u1', deletedAt: null });
  const collab = createCollab(store, { appendDelayMs: 10, ...opts });
  const browser = async (key: string) => {
    const ydoc = new Y.Doc(), view = new YJsonView(ydoc), previews: { from: string; json: string }[] = [];
    const conn = { userId: 'u1', canEdit: true, key, send: (f: Uint8Array) => {
      const d = decoding.createDecoder(f);
      if (decoding.readVarUint(d) === MSG_PREVIEW) { previews.push({ from: decoding.readVarString(d), json: new TextDecoder().decode(decoding.readVarUint8Array(d)) }); return; }
      const reply = encoding.createEncoder(); encoding.writeVarUint(reply, 0);
      sync.readSyncMessage(d, reply, ydoc, 'remote');
      if (encoding.length(reply) > 1) collab.receive('p', conn, encoding.toUint8Array(reply));
    } };
    ydoc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') collab.receive('p', conn, frame((e) => sync.writeUpdate(e, u))); });
    await collab.join('p', conn, () => undefined);
    collab.receive('p', conn, frame((e) => sync.writeSyncStep1(e, ydoc)));
    await until(() => (view.json() as unknown as Doc).pages?.[0]?.nodes.length === 50, 'synced');
    return {
      conn, previews, get json() { return view.json() as unknown as Doc; },
      edit(fn: (d: Doc) => Doc) { const prev = this.json; applyJsonToY(ydoc, prev as unknown as Json, fn(prev) as unknown as Json, 'local'); },
      preview(json: string) { const e = encoding.createEncoder(); encoding.writeVarUint(e, MSG_PREVIEW); encoding.writeVarUint8Array(e, new TextEncoder().encode(json)); collab.receive('p', conn, encoding.toUint8Array(e)); }
    };
  };
  return { store, collab, browser };
}
const move = (d: Doc, id: string, dx: number): Doc => ({ ...d, pages: [{ ...d.pages[0], nodes: d.pages[0].nodes.map((n) => n.id === id ? { ...n, transform: { ...n.transform, x: n.transform.x + dx } } : n) }] });

it('edits are appended as small updates; the full state is written only at compaction', async () => {
  const { store, collab, browser } = await room();
  const a = await browser('a');
  const v0 = (await store.projectHead('p'))!.version;
  for (let i = 0; i < 40; i++) { a.edit((d) => move(d, 'n3', 1)); await new Promise((r) => setTimeout(r, 2)); }
  await until(() => store.pendingYUpdates('p') > 0, 'appended');
  await new Promise((r) => setTimeout(r, 50));
  const rows = await store.listYUpdates('p', 0);
  const bytes = rows.reduce((n, r) => n + r.data.length, 0);
  assert.ok(bytes < 8000, `40 moves stored in ${bytes} bytes`);
  assert.equal((await store.projectHead('p'))!.version, v0, 'no full save yet');
  assert.equal(((await store.getProject('p'))!.data as Doc).pages[0].nodes[3].transform.x, 30, 'JSON not rewritten yet');
  // a REST reader / named version / closing the room compacts
  assert.equal(await collab.flush('p'), true);
  assert.equal(store.pendingYUpdates('p'), 0, 'the log rows it covered are gone');
  assert.equal(((await store.getProject('p'))!.data as Doc).pages[0].nodes[3].transform.x, 70);
  assert.equal((await store.projectHead('p'))!.version, v0 + 1);
  await collab.close();
});

it('a room reopened from the stored state + log loses nothing (crash between compactions)', async () => {
  const { store, collab, browser } = await room({ compactAfterMs: 3_600_000 });
  const a = await browser('a');
  a.edit((d) => move(d, 'n1', 500));
  await until(() => store.pendingYUpdates('p') > 0, 'appended');
  // the process dies without compacting; a new one opens the room
  const again = createCollab(store, { appendDelayMs: 10 });
  const state = await again.stateFor('p');
  const d = new Y.Doc(); Y.applyUpdate(d, state.state);
  assert.equal((new YJsonView(d).json() as unknown as Doc).pages[0].nodes[1].transform.x, 510);
  await again.close(); await collab.close();
});

it('drag previews reach the others and are never stored; leaving ends them', async () => {
  const { store, collab, browser } = await room();
  const a = await browser('alice'), b = await browser('bob');
  const before = store.pendingYUpdates('p');
  for (let i = 0; i < 30; i++) a.preview(JSON.stringify({ t: 'obj', s: { x: i } }));
  await until(() => b.previews.length === 30, 'previews relayed');
  assert.equal(b.previews[0].from, 'alice');
  assert.equal(a.previews.length, 0, 'not echoed to the sender');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(store.pendingYUpdates('p'), before, 'nothing stored');
  collab.leave('p', a.conn);
  await until(() => b.previews.at(-1)?.json === '', 'preview ended when alice left');
  await collab.close();
});

it('server rules run only when something is added, not for every move', async () => {
  const { collab, browser } = await room();
  let calls = 0;
  collab.configure({ policy: async (_uid, added) => { calls++; return added.nodes.some((n) => n.type === 'database') ? { replaceTypes: Object.fromEntries(added.nodes.map((n) => [n.id, 'process'])) } : null; } });
  const a = await browser('a');
  for (let i = 0; i < 25; i++) a.edit((d) => move(d, 'n7', 3));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls, 0, 'moves do not run the rules');
  a.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: [...d.pages[0].nodes, { ...node('db1'), type: 'database' }] }] }));
  await until(() => a.json.pages[0].nodes.find((n) => n.id === 'db1')?.type === 'process', 'rule applied');
  assert.equal(calls, 1);
  await collab.close();
});

it('REST: one binary download to open a project, pictures by key, gzip, lite share replies', async () => {
  const store = new MemoryStore();
  const cfg = defaultConfig({ collab: createCollab(store, { appendDelayMs: 10 }) });
  const server = createServer(createApp(store, new MemoryCache(), cfg));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h = { 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' };
  try {
    const reg = await fetch(base + '/api/auth/register', { method: 'POST', headers: h, body: JSON.stringify({ name: 'A', email: 'a@example.com', password: 'password123' }) });
    const cookie = reg.headers.get('set-cookie')!.split(';')[0];
    const call = (path: string, method = 'GET', body?: unknown) => fetch(base + path, { method, headers: { ...h, Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const doc: Doc = { id: 'openme', name: 'Open me', pages: [{ id: 'pg', name: 'Page', nodes: Array.from({ length: 200 }, (_, i) => node('n' + i, i)), edges: [] }] };
    assert.equal((await call('/api/projects', 'POST', { id: 'openme', name: 'Open me', data: doc })).status, 201);
    const json = await call('/api/projects/openme');
    assert.equal(json.headers.get('content-encoding'), 'gzip', 'JSON replies are compressed');
    const st = await call('/api/projects/openme/state');
    assert.equal(st.status, 200);
    assert.ok(st.headers.get('x-isodraw-gen'));
    assert.equal(st.headers.get('x-isodraw-role'), 'owner');
    const y = new Y.Doc(); Y.applyUpdate(y, new Uint8Array(await st.arrayBuffer()));
    assert.equal((new YJsonView(y).json() as unknown as Doc).pages[0].nodes.length, 200);
    // pictures: upload by key (checked), ask which are missing
    const img = 'data:image/png;base64,iVBORw0KGgo=';
    const key = createHash('sha256').update(img).digest('hex');
    assert.deepEqual((await (await call('/api/blobs/missing', 'POST', { keys: [key] })).json()).missing, [key]);
    assert.equal((await call('/api/blobs/' + 'f'.repeat(64), 'PUT', { dataUrl: img })).status, 422, 'content must match its key');
    assert.equal((await call('/api/blobs/' + key, 'PUT', { dataUrl: img })).status, 201);
    assert.deepEqual((await (await call('/api/blobs/missing', 'POST', { keys: [key] })).json()).missing, []);
    assert.equal(await (await fetch(base + '/api/blobs/' + key)).text(), img, 'readable without signing in (the key is the capability)');
    // lite share reply: no JSON copy for a signed-in browser that downloads the state
    const share = await (await call('/api/projects/openme/shares', 'POST', { role: 'edit' })).json() as { token: string };
    const lite = await (await call('/api/share/' + share.token + '?lite=1')).json() as { data?: unknown; version: number };
    assert.equal(lite.data, undefined);
    assert.ok(lite.version >= 1);
  } finally {
    await cfg.collab?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
