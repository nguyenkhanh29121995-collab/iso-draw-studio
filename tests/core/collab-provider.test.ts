// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, expect, test } from 'vitest';
import { createHash } from 'node:crypto';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as sync from 'y-protocols/sync';
import * as Y from 'yjs';
import { activeSession, connectCloud, endSession, sessionFor, type CollabSession } from '../../src/collab/provider';
const liveSession = (id: string) => activeSession(id) as CollabSession | null;
import { applyJsonToY, YJsonView, type Json } from '../../src/collab/ymodel';
import { createDocument, createNode } from '../../src/core/model';
import { addAsset, addNodes, moveNodes, setStyle, updateNodes } from '../../src/core/ops';
import { applyPatch, diffValue, type Json as DJson } from '../../src/core/docdiff';
import { blobKeyOf, installHydrator, setBlobBackends } from '../../src/collab/blobs';
import { localYStore, preloadState } from '../../src/collab/registry';
import type { DiagramDocument, DiagramNode } from '../../src/core/types';
import { history, useEditor } from '../../src/state/store';
import { contentKey } from '../../src/state/persistence';
// the real server room (its own copy of the model), with an in-memory database
import { createCollab } from '../../server/src/collab';
import { MemoryStore } from '../../server/src/store/memory';

type Doc = DiagramDocument;
const until = async (cond: () => boolean, what: string, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('Timed out: ' + what); await new Promise((r) => setTimeout(r, 5)); }
};
const frame = (write: (e: encoding.Encoder) => void) => { const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); write(e); return encoding.toUint8Array(e); };
const ed = () => useEditor.getState();
const node = (id: string) => ed().doc.pages[0].nodes.find((n) => n.id === id)!;

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; history.clear(); localStorage.clear(); });

/** Server room + this tab (the real provider and editor store) + one other person (a bare Yjs client). */
async function setup(nodes = 3) {
  const doc = createDocument('Live');
  const page = doc.pages[0];
  for (let i = 0; i < nodes; i++) page.nodes.push(createNode('process', i * 200, 0, page.activeLayerId, { text: { title: 'N' + i } }));
  const store = new MemoryStore();
  await store.createUser({ id: 'u1', email: 'a@x.io', name: 'A', passwordHash: 'x', createdAt: 0 });
  await store.createProject({ id: doc.id, ownerId: 'u1', name: doc.name, data: JSON.parse(JSON.stringify(doc)), pages: 1, version: 1, createdAt: 0, updatedAt: 0, updatedBy: 'u1', deletedAt: null });
  const collab = createCollab(store, { appendDelayMs: 20 });
  const status: string[] = [];
  connectCloud({
    meta: () => ({ version: 1, contentKey: contentKey(JSON.stringify(doc)) }), base: () => doc,
    revision: (d) => contentKey(JSON.stringify(d)), confirmed: () => undefined, status: (s) => status.push(s), notify: () => undefined
  });
  ed().setDoc(doc);

  // this tab
  const session = sessionFor(doc.id);
  let online = true;
  const tab = {
    userId: 'u1', canEdit: true,
    send: (f: Uint8Array) => { if (online) liveSession(doc.id)?.onFrame(f); },
    notify: () => undefined
  };
  const connectTab = async () => {
    online = true;
    const s = sessionFor(doc.id);
    s.attach({
      send: (data) => {
        if (!online) return;
        if (typeof data === 'string') {
          const m = JSON.parse(data);
          if (m.type === 'barrier') void collab.flush(doc.id).then(() => s.onBarrier(m.id));
          return;
        }
        collab.receive(doc.id, tab, data);
      }
    });
    await collab.join(doc.id, tab, (info) => s.onHello({ collab: true, gen: info.gen, version: info.version, canEdit: true }));
  };
  const dropTab = () => { online = false; collab.leave(doc.id, tab); liveSession(doc.id)?.detach(); };
  await connectTab();
  await until(() => session.isLive, 'tab live');

  // another person
  const other = { ydoc: new Y.Doc(), view: undefined as unknown as YJsonView, previews: [] as { from: string; patch: unknown }[] };
  other.view = new YJsonView(other.ydoc);
  const otherConn = {
    userId: 'u1', canEdit: true,
    send: (f: Uint8Array) => {
      const d = decoding.createDecoder(f);
      if (decoding.readVarUint(d) === 2) {
        // a drag preview: shown by the other person, never stored
        const from = decoding.readVarString(d), body = decoding.readVarUint8Array(d);
        other.previews.push({ from, patch: body.length ? JSON.parse(new TextDecoder().decode(body)) : null });
        return;
      }
      const reply = encoding.createEncoder(); encoding.writeVarUint(reply, 0);
      sync.readSyncMessage(d, reply, other.ydoc, 'remote');
      if (encoding.length(reply) > 1) collab.receive(doc.id, otherConn, encoding.toUint8Array(reply));
    }
  };
  other.ydoc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') collab.receive(doc.id, otherConn, frame((e) => sync.writeUpdate(e, u))); });
  await collab.join(doc.id, otherConn, () => undefined);
  collab.receive(doc.id, otherConn, frame((e) => sync.writeSyncStep1(e, other.ydoc)));
  await until(() => (other.view.json() as unknown as Doc).pages?.[0]?.nodes.length === nodes, 'other synced');
  const otherEdit = (fn: (d: Doc) => Doc) => { const prev = other.view.json() as unknown as Doc; applyJsonToY(other.ydoc, prev as unknown as Json, fn(prev) as unknown as Json, 'local'); };
  const otherNode = (id: string) => (other.view.json() as unknown as Doc).pages[0].nodes.find((n) => n.id === id)!;
  const editOtherNode = (id: string, fn: (n: DiagramNode) => DiagramNode) => otherEdit((d) => ({ ...d, pages: d.pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => n.id === id ? fn(n) : n) })) }));

  cleanup = async () => { endSession(doc.id); await collab.close(); };
  const sendPreview = (patch: unknown) => {
    const e = encoding.createEncoder(); encoding.writeVarUint(e, 2);
    encoding.writeVarUint8Array(e, patch ? new TextEncoder().encode(JSON.stringify(patch)) : new Uint8Array());
    collab.receive(doc.id, otherConn, encoding.toUint8Array(e));
  };
  const leaveOther = () => collab.leave(doc.id, otherConn);
  return { doc, store, collab, session, status, connectTab, dropTab, otherNode, editOtherNode, otherEdit, other, sendPreview, leaveOther, ids: page.nodes.map((n) => n.id), pageId: page.id };
}

test('edits from this tab and another person on the same block both land, with no conflict', async () => {
  const { ids, pageId, editOtherNode, otherNode, store, collab, doc } = await setup();
  ed().run(updateNodes(pageId, [ids[0]], (n) => { n.text = { ...n.text, title: 'Mine' }; }, 'Rename'));
  editOtherNode(ids[0], (n) => ({ ...n, style: { ...n.style, fill: '#abcdef' } }));
  await until(() => node(ids[0]).style.fill === '#abcdef', 'remote colour in the editor');
  expect(node(ids[0]).text.title).toBe('Mine');
  await until(() => otherNode(ids[0]).text.title === 'Mine', 'my title at the other person');
  await collab.flush(doc.id);
  const saved = (await store.getProject(doc.id))!.data as Doc;
  expect(saved.pages[0].nodes[0]).toMatchObject({ text: { title: 'Mine' }, style: { fill: '#abcdef' } });
});

test('a drag that meets a remote edit: undo reverts only the drag, the remote edit stays', async () => {
  const { ids, pageId, editOtherNode, otherNode } = await setup();
  const x0 = node(ids[0]).transform.x;
  ed().begin('Move');
  ed().preview(moveNodes(pageId, [ids[0]], 50, 0));
  await new Promise((r) => setTimeout(r, 80));
  // someone recolours another block while the drag is still going
  editOtherNode(ids[1], (n) => ({ ...n, style: { ...n.style, fill: '#ff0000' } }));
  await until(() => node(ids[1]).style.fill === '#ff0000', 'remote edit during the drag');
  ed().preview(moveNodes(pageId, [ids[0]], 70, 0)); // the controller previews increments
  ed().commit();
  expect(node(ids[0]).transform.x).toBe(x0 + 120);
  await until(() => otherNode(ids[0]).transform.x === x0 + 120, 'drag reached the other person');
  ed().undo();
  expect(node(ids[0]).transform.x).toBe(x0);
  expect(node(ids[1]).style.fill).toBe('#ff0000');
  await until(() => otherNode(ids[0]).transform.x === x0, 'undo reached the other person');
  expect(otherNode(ids[1]).style.fill).toBe('#ff0000');
});

test('offline edits on both sides merge when the connection comes back', async () => {
  const { ids, pageId, editOtherNode, otherNode, connectTab, dropTab, session, otherEdit } = await setup();
  dropTab();
  ed().run(setStyle(pageId, [ids[2]], { fill: '#00aa00' }));
  ed().run(addNodes(pageId, [createNode('database', 0, 400, ed().doc.pages[0].activeLayerId, { text: { title: 'Added offline' } })]));
  editOtherNode(ids[2], (n) => ({ ...n, text: { ...n.text, title: 'Renamed online' } }));
  otherEdit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: d.pages[0].nodes.filter((n) => n.id !== ids[0]) }] }));
  expect(session.active).toBe(true); // still collecting edits for Yjs, not uploading whole documents
  await connectTab();
  await until(() => node(ids[2])?.text.title === 'Renamed online' && !ed().doc.pages[0].nodes.some((n) => n.id === ids[0]), 'remote edits after reconnect');
  expect(node(ids[2]).style.fill).toBe('#00aa00');
  await until(() => otherNode(ids[2]).style.fill === '#00aa00', 'offline edits reached the other person');
  const titles = ed().doc.pages[0].nodes.map((n) => n.text.title).sort();
  expect(titles).toEqual(['Added offline', 'N1', 'Renamed online']);
});

test('a connector to a block deleted at the same moment is hidden, not broken', async () => {
  const { ids, pageId, otherEdit } = await setup();
  ed().run(addNodes(pageId, [], [{ id: 'edge-1', layerId: ed().doc.pages[0].activeLayerId, source: { nodeId: ids[0] }, target: { nodeId: ids[1] }, router: 'orthogonal', waypoints: [], style: { color: '#000', width: 2, dash: 'solid', arrowStart: 'none', arrowEnd: 'arrow', flow: false, flowSpeed: 1, opacity: 1 }, data: {}, tags: [] } as never], 'Connect'));
  otherEdit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: d.pages[0].nodes.filter((n) => n.id !== ids[1]), edges: [] }] }));
  await until(() => !ed().doc.pages[0].nodes.some((n) => n.id === ids[1]), 'remote delete');
  expect(ed().doc.pages[0].edges.some((e) => e.target.nodeId === ids[1])).toBe(false);
});

test('edits made offline survive closing the tab: the stored Yjs state merges on the next visit, no conflict dialog', async () => {
  const { ids, pageId, editOtherNode, otherNode, dropTab, connectTab, status, doc } = await setup();
  const { saveProject, loadProject } = await import('../../src/state/persistence');
  dropTab();
  ed().run(setStyle(pageId, [ids[1]], { fill: '#123123' }));
  await new Promise((r) => setTimeout(r, 30));
  expect(await saveProject(ed().doc)).toBe('saved'); // autosave keeps the document AND its Yjs state
  editOtherNode(ids[0], (n) => ({ ...n, text: { ...n.text, title: 'Changed while I was away' } }));
  // the tab closes; a new page load restores the project from IndexedDB, knowing nothing else
  endSession(doc.id);
  const restored = await loadProject(doc.id);
  ed().setDoc(restored.doc);
  connectCloud({
    meta: () => ({ version: 1 }), base: () => null, // no server copy in memory, and the server moved on
    revision: (d) => contentKey(JSON.stringify(d)), confirmed: () => undefined, status: (s) => status.push(s), notify: () => undefined
  });
  status.length = 0;
  await connectTab();
  await until(() => node(ids[0])?.text.title === 'Changed while I was away', 'their change arrives');
  expect(node(ids[1]).style.fill).toBe('#123123');
  await until(() => otherNode(ids[1]).style.fill === '#123123', 'my offline change reaches them');
  expect(status).not.toContain('conflict');
});

test('without a stored Yjs state and a moved server, the old choice dialog appears; "keep mine" merges into the live room', async () => {
  const { ids, pageId, editOtherNode, otherNode, dropTab, connectTab, status, doc } = await setup();
  dropTab();
  editOtherNode(ids[0], (n) => ({ ...n, text: { ...n.text, title: 'Theirs' } }));
  endSession(doc.id);
  const mine = structuredClone(ed().doc);
  mine.pages[0].nodes[2].style = { ...mine.pages[0].nodes[2].style, fill: '#999999' };
  ed().setDoc(mine);
  connectCloud({
    meta: () => ({ version: 0 }), base: () => null,
    revision: (d) => contentKey(JSON.stringify(d)), confirmed: () => undefined, status: (s) => status.push(s), notify: () => undefined
  });
  await connectTab();
  await until(() => status.includes('conflict'), 'conflict reported');
  expect(activeSession(doc.id)!.resolve('mine')).toBe(true);
  await until(() => otherNode(ids[2]).style.fill === '#999999', 'mine reaches them');
  // "keep mine" wins where the two differ (as before), but blocks nobody touched are not reverted
  expect(ed().doc.pages[0].nodes.length).toBe(3);
  void pageId;
});

/* ------------------------------------------------------------------ v1.15 */

test('my drag is shown to the others as a preview, and stored only once, when I let go', async () => {
  const { ids, pageId, other, otherNode, store, doc } = await setup();
  const x0 = node(ids[0]).transform.x;
  await new Promise((r) => setTimeout(r, 60));
  const before = store.pendingYUpdates(doc.id);
  ed().begin('Move');
  for (let i = 1; i <= 5; i++) { ed().preview(moveNodes(pageId, [ids[0]], 10, 0)); await new Promise((r) => setTimeout(r, 70)); }
  await until(() => other.previews.some((p) => p.patch), 'preview at the other person');
  const last = other.previews.filter((p) => p.patch).at(-1)!;
  const shown = applyPatch(other.view.json() as unknown as DJson, last.patch as never) as unknown as Doc;
  expect(shown.pages[0].nodes.find((n) => n.id === ids[0])!.transform.x).toBeGreaterThan(x0);
  // nothing of the drag is in the shared document, nor in the server's log
  expect(otherNode(ids[0]).transform.x).toBe(x0);
  expect(store.pendingYUpdates(doc.id)).toBe(before);
  ed().commit();
  await until(() => otherNode(ids[0]).transform.x === x0 + 50, 'the drop reached the other person');
  await until(() => other.previews.at(-1)?.patch === null, 'preview ended');
  await until(() => store.pendingYUpdates(doc.id) === before + 1, 'one stored update for the whole drag');
});

test("someone else's drag is drawn here but never saved; it goes away when they cancel or leave", async () => {
  const { ids, other, sendPreview, leaveOther, session } = await setup();
  const x0 = node(ids[1]).transform.x;
  const base = other.view.json() as unknown as Doc;
  const moved = { ...base, pages: base.pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => n.id === ids[1] ? { ...n, transform: { ...n.transform, x: x0 + 90 } } : n) })) };
  sendPreview(diffValue(base as unknown as DJson, moved as unknown as DJson));
  await until(() => node(ids[1]).transform.x === x0 + 90, 'their drag shown');
  expect(session.transient(ed().doc)).toBe(true);
  expect(session.ySaveFor(ed().doc)).toBeUndefined(); // autosave keeps the last stored state
  expect(history.canUndo).toBe(false); // not an edit of mine
  sendPreview(null);
  await until(() => node(ids[1]).transform.x === x0, 'their drag cancelled');
  expect(session.transient(ed().doc)).toBe(false);
  sendPreview(diffValue(base as unknown as DJson, moved as unknown as DJson));
  await until(() => node(ids[1]).transform.x === x0 + 90, 'shown again');
  leaveOther(); // their tab closed mid-drag
  await until(() => node(ids[1]).transform.x === x0, 'gone with them');
});

test('autosave stores the live state incrementally: one full base, then only what changed', async () => {
  const { ids, pageId, session, doc } = await setup();
  const { saveProject } = await import('../../src/state/persistence');
  // the save stores the live state when the screen is exactly what Y holds (no redraw pending)
  const tick = () => until(() => !(session as unknown as { frame: number }).frame && ed().doc === session.shadow, 'settled');
  ed().run(setStyle(pageId, [ids[0]], { fill: '#010101' })); await tick();
  expect(await saveProject(ed().doc)).toBe('saved');
  const first = (await localYStore().load(doc.id))!;
  expect(first.updates ?? []).toHaveLength(0);
  ed().run(setStyle(pageId, [ids[1]], { fill: '#020202' })); await tick();
  await saveProject(ed().doc);
  ed().run(setStyle(pageId, [ids[2]], { fill: '#030303' })); await tick();
  await saveProject(ed().doc);
  const later = (await localYStore().load(doc.id))!;
  expect(later.state).toEqual(first.state); // the base was not rewritten
  expect(later.updates).toHaveLength(2);
  expect(later.updates!.reduce((n, u) => n + u.length, 0)).toBeLessThan(first.state.length);
  const copy = new Y.Doc();
  for (const u of [later.state, ...later.updates!]) Y.applyUpdate(copy, u);
  expect((new YJsonView(copy).json() as unknown as Doc).pages[0].nodes.map((n) => n.style.fill)).toEqual(['#010101', '#020202', '#030303']);
  session.ySaveFailed(); // a failed write: the next save starts from a full base again
  ed().run(setStyle(pageId, [ids[0]], { fill: '#040404' })); await tick();
  await saveProject(ed().doc);
  expect((await localYStore().load(doc.id))!.updates ?? []).toHaveLength(0);
});

test('pictures travel by key: uploaded once, the shared document holds only the key, others fill it in', async () => {
  const { other, otherEdit, session, pageId } = await setup();
  const server = new Map<string, string>();
  let uploads = 0;
  setBlobBackends({
    missingRemote: async (keys) => keys.filter((k) => !server.has(k)),
    uploadRemote: async (k, d) => { uploads++; server.set(k, d); },
    fetchRemote: async (k) => server.get(k) ?? null
  });
  const stop = installHydrator(useEditor, () => history.inTransaction);
  try {
    const dataUrl = 'data:image/png;base64,' + 'Q'.repeat(60_000);
    const key = (await blobKeyOf(dataUrl))!;
    ed().run(addAsset({ id: 'a-pic', mime: 'image/png', dataUrl, hash: 'h1', width: 10, height: 10, blob: key }));
    await until(() => !!(other.view.json() as unknown as Doc).assets?.['a-pic'], 'picture reached the other person');
    expect((other.view.json() as unknown as Doc).assets['a-pic']).toMatchObject({ blob: key, dataUrl: '' });
    await until(() => server.has(key), 'uploaded');
    expect(ed().doc.assets['a-pic'].dataUrl).toBe(dataUrl); // the editor keeps showing it
    expect(Y.encodeStateAsUpdate(session.ydoc).length).toBeLessThan(10_000);
    ed().run(setStyle(pageId, [ed().doc.pages[0].nodes[0].id], { fill: '#00ff00' }));
    await new Promise((r) => setTimeout(r, 30));
    expect(uploads).toBe(1);
    // a picture the other person added: arrives by key, fetched from the server, filled in here
    const theirs = 'data:image/jpeg;base64,' + 'Z'.repeat(30_000);
    const k2 = createHash('sha256').update(theirs).digest('hex'); // not via blobKeyOf: that would cache it here
    server.set(k2, theirs);
    const steps = history.size;
    otherEdit((d) => ({ ...d, assets: { ...d.assets, 'a-theirs': { id: 'a-theirs', mime: 'image/jpeg', dataUrl: '', blob: k2, hash: 'h2', width: 5, height: 5 } } }));
    await until(() => ed().doc.assets['a-theirs']?.dataUrl === theirs, 'their picture filled in');
    expect(history.size).toBe(steps); // filling in a picture is not an edit
    expect((other.view.json() as unknown as Doc).assets['a-theirs'].dataUrl).toBe('');
  } finally { stop(); }
});

test('a project opened from its downloaded state continues from it (edits made meanwhile merge in)', async () => {
  const { doc, collab, connectTab, dropTab, editOtherNode, ids } = await setup();
  dropTab();
  endSession(doc.id);
  const st = await collab.stateFor(doc.id);
  const copy = new Y.Doc(); Y.applyUpdate(copy, st.state);
  const opened = new YJsonView(copy).json() as unknown as Doc;
  editOtherNode(ids[2], (n) => ({ ...n, text: { ...n.text, title: 'After the download' } })); // someone edits meanwhile
  ed().setDoc(opened);
  connectCloud({
    meta: () => ({ version: st.version }), base: () => opened,
    revision: (d) => contentKey(JSON.stringify(d)), confirmed: () => undefined, status: () => undefined, notify: () => undefined
  });
  preloadState(doc.id, st.state, st.gen);
  await connectTab();
  await until(() => node(ids[2])?.text.title === 'After the download', 'the newer edit arrives');
  expect(ed().doc.pages[0].nodes).toHaveLength(3);
});
