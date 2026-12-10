/** v1.38 — Claude Desktop (MCP): tool calls change the live room as the token owner's edits (the open editor
 *  receives them at once), are recorded in order and announced on the presence socket; the person watching can
 *  undo / redo, approve deletions, stop the session, roll back; other people's blocks in hand are left alone. */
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
import { PostgresStore } from '../src/store/postgres.js';
import { YJsonView } from '../src/ymodel.js';
import type { Store } from '../src/store/types.js';

type N = { id: string; type: string; text: { title: string }; transform: { x: number; y: number; width: number; height: number }; style: { fill: string } };
type Doc = { pages: { id: string; name: string; nodes: N[]; edges: { id: string; source: { nodeId: string }; target: { nodeId: string } }[] }[] };
const until = async (cond: () => boolean, what: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('Timed out: ' + what); await new Promise((r) => setTimeout(r, 10)); }
};
const frame = (write: (e: encoding.Encoder) => void) => { const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); write(e); return encoding.toUint8Array(e); };

/** a browser tab: a Y.Doc kept in sync, and the AI events it hears */
class Tab {
  doc = new Y.Doc(); view = new YJsonView(this.doc); pieces = new FrameAssembler(); synced = false;
  ai: { t: string; action?: { id: string; tool: string; status: string; seq: number; undone: boolean }; session?: { id: string; connected: boolean; stopRequested: boolean }; x?: number; targets?: string[] }[] = [];
  constructor(readonly ws: WebSocket) {
    const out = (f: Uint8Array) => { for (const p of splitFrame(f)) ws.send(p); };
    this.doc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') out(frame((e) => sync.writeUpdate(e, u))); });
    ws.on('message', (raw, binary) => {
      if (!binary) {
        const m = JSON.parse(raw.toString());
        if (m.type === 'hello' && m.collab) out(frame((e) => sync.writeSyncStep1(e, this.doc)));
        if (m.type === 'ai') this.ai.push(...m.events);
        return;
      }
      const whole = this.pieces.push(new Uint8Array(raw as Buffer)); if (!whole) return;
      const d = decoding.createDecoder(whole); decoding.readVarUint(d);
      const reply = encoding.createEncoder(); encoding.writeVarUint(reply, 0);
      if (sync.readSyncMessage(d, reply, this.doc, 'remote') === sync.messageYjsSyncStep2) this.synced = true;
      if (encoding.length(reply) > 1) out(encoding.toUint8Array(reply));
    });
  }
  get json() { return this.view.json() as unknown as Doc; }
  select(pageId: string, ids: string[]) { this.ws.send(JSON.stringify({ type: 'cursor', pageId, selection: ids })); }
}

async function scenario(store: Store) {
  const cfg = defaultConfig({ collab: createCollab(store, { appendDelayMs: 20, idleMs: 200 }) });
  let notify: (id: string, version: number) => void = () => undefined;
  const server = createServer(createApp(store, new MemoryCache(), cfg, (id, v) => notify(id, v)));
  notify = attachPresence(server, store, cfg).publish;
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const sockets: WebSocket[] = [];
  try {
    const account = async (name: string) => {
      const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email: `${name.toLowerCase()}-${Math.random().toString(36).slice(2, 7)}@example.com`, password: 'password123' }) });
      assert.ok(r.status < 300, await r.clone().text());
      return { cookie: r.headers.get('set-cookie')!.split(';')[0], user: (await r.json()).user as { id: string; email: string } };
    };
    const web = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
      const r = await fetch(base + path, { method, headers: { Cookie: cookie, 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    const owner = await account('Owner'), other = await account('Mai');
    const page = { id: 'p1', name: 'Page 1', layers: [{ id: 'L', name: 'Background', visible: true, locked: false }], activeLayerId: 'L', nodes: [], edges: [] };
    const created = await web(owner.cookie, '/api/projects', 'POST', { name: 'Shop', data: { id: 'd', name: 'Shop', pages: [page], assets: {} } });
    assert.ok(created.status < 300, JSON.stringify(created.body));
    const projectId = created.body.project?.id ?? created.body.id;
    assert.ok((await web(owner.cookie, `/api/projects/${projectId}/members`, 'POST', { email: other.user.email, role: 'edit' })).status < 300);

    // a personal token, shown once
    const tok = await web(owner.cookie, '/api/mcp/tokens', 'POST', { name: 'Laptop' });
    assert.equal(tok.status, 200); assert.match(tok.body.token, /^imcp_/);
    const mcp = async (path: string, body: unknown, token = tok.body.token as string) => {
      const r = await fetch(base + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    // the token reaches the MCP routes only
    assert.equal((await fetch(base + '/api/projects', { headers: { Authorization: 'Bearer ' + tok.body.token } })).status, 403);

    // the owner and Mai have the diagram open live
    const open = (cookie: string) => new Promise<Tab>((resolve, reject) => {
      const ws = new WebSocket(base.replace('http:', 'ws:') + `/api/projects/${projectId}/presence?cv=99`, { headers: { Cookie: cookie, Origin: base } });
      const tab = new Tab(ws); sockets.push(ws); ws.once('open', () => resolve(tab)); ws.once('error', reject);
    });
    const ownerTab = await open(owner.cookie), maiTab = await open(other.cookie);
    await until(() => ownerTab.synced && maiTab.synced, 'tabs synced');

    const session = await mcp('/api/mcp/session', { client: 'Claude Desktop' });
    assert.equal(session.status, 200); const sid = session.body.id as string;
    await until(() => ownerTab.ai.some((e) => e.t === 'session' && e.session?.id === sid && e.session.connected), 'owner hears the session');
    const call = (tool: string, args: Record<string, unknown> = {}) => mcp('/api/mcp/call', { sessionId: sid, tool, args: { projectId, ...args } });

    const listed = await call('list_projects');
    assert.equal(listed.status, 200); assert.ok(listed.body.result.projects.some((p: { id: string }) => p.id === projectId));

    // add blocks: both open tabs receive them live
    const add = await call('add_blocks', { blocks: [{ ref: 'web', type: 'webapp', title: 'Web' }, { ref: 'db', type: 'Database', title: 'Orders DB', x: 600, y: 300 }] });
    assert.equal(add.status, 200, JSON.stringify(add.body));
    const [web1, db1] = add.body.result.created as { id: string; ref: string }[];
    assert.equal(db1.ref, 'db');
    await until(() => maiTab.json.pages?.[0]?.nodes?.length === 2, 'blocks appear in the other tab');
    const dbNode = maiTab.json.pages[0].nodes.find((n) => n.id === db1.id)!;
    assert.equal(dbNode.type, 'database'); assert.equal(dbNode.text.title, 'Orders DB');
    assert.equal(dbNode.transform.x + dbNode.transform.width / 2, 600);
    // announced: running then ok, in order, and Claude's cursor on the page
    await until(() => maiTab.ai.some((e) => e.t === 'action' && e.action?.tool === 'add_blocks' && e.action.status === 'ok'), 'action events in the room');
    const addEvents = ownerTab.ai.filter((e) => e.t === 'action' && e.action?.tool === 'add_blocks').map((e) => e.action!.status);
    assert.deepEqual(addEvents, ['running', 'ok']);
    await until(() => maiTab.ai.some((e) => e.t === 'cursor' && e.targets?.includes(db1.id)), 'AI cursor');

    // v1.39.3: Claude narrates — a plan, the step it is on, its thought; each call's `why` reaches the panel
    const planned = await call('share_plan', { thought: 'Nối web với CSDL', steps: ['Thêm khối', 'Nối khối', 'Kiểm tra'], step: 2 });
    assert.equal(planned.status, 200, JSON.stringify(planned.body)); assert.equal(planned.body.result.shown, 'step 2 of 3');
    await until(() => maiTab.ai.some((e) => e.t === 'plan'), 'the plan reaches the room');
    const planEv = ownerTab.ai.find((e) => e.t === 'plan') as unknown as { plan: { steps: string[]; step: number; thought: string } };
    assert.deepEqual(planEv.plan.steps, ['Thêm khối', 'Nối khối', 'Kiểm tra']); assert.equal(planEv.plan.step, 2);
    // a later thought keeps the plan; the status lists it for a panel opened later
    assert.equal((await call('share_plan', { thought: 'Đang kiểm tra', step: 3 })).body.result.shown, 'step 3 of 3');
    const st = await web(owner.cookie, '/api/mcp/status');
    assert.equal(st.body.plans[0].plan.thought, 'Đang kiểm tra'); assert.equal(st.body.plans[0].plan.steps.length, 3);
    assert.equal((await call('share_plan', { thought: '  ' })).status, 422); // a thought is required
    const link = await call('add_connectors', { connectors: [{ source: web1.id, target: db1.id, label: 'SQL' }], why: 'Web đọc đơn hàng từ CSDL' });
    assert.equal(link.status, 200);
    await until(() => ownerTab.ai.some((e) => e.t === 'action' && e.action?.tool === 'add_connectors' && (e.action as { why?: string }).why === 'Web đọc đơn hàng từ CSDL'), 'why in the action');
    // v1.39.3: Claude makes a project itself — it is the owner's, listed at once, announced to their open tabs
    const made = await mcp('/api/mcp/call', { sessionId: sid, tool: 'create_project', args: { name: 'LOS', pageName: 'Tổng quan' } });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const newId = made.body.result.projectId as string;
    assert.ok((await web(owner.cookie, '/api/projects')).body.projects.some((p: { id: string; name: string }) => p.id === newId && p.name === 'LOS'));
    await until(() => ownerTab.ai.some((e) => e.t === 'action' && e.action?.tool === 'create_project' && e.action.status === 'ok'), 'create_project announced');
    const pages = await mcp('/api/mcp/call', { sessionId: sid, tool: 'get_project', args: { projectId: newId } });
    assert.equal(pages.body.result.pages[0].name, 'Tổng quan');
    const renamed = await mcp('/api/mcp/call', { sessionId: sid, tool: 'rename_page', args: { projectId: newId, pageId: 'Tổng quan', name: '0. Tổng quan' } });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal((await mcp('/api/mcp/call', { sessionId: sid, tool: 'get_project', args: { projectId: newId } })).body.result.pages[0].name, '0. Tổng quan');
    // a note is not replayed
    assert.equal((await web(owner.cookie, `/api/mcp/actions/${planned.body.actionId}/retry`, 'POST', {})).status, 422);
    await until(() => ownerTab.json.pages[0].edges.length === 1, 'connector appears');

    // Mai has the web block selected: Claude leaves it alone (a warning it can act on), the others still change
    maiTab.select('p1', [web1.id]);
    await new Promise((r) => setTimeout(r, 80));
    const clash = await call('update_blocks', { updates: [{ id: web1.id, title: 'Storefront' }] });
    assert.equal(clash.status, 422); assert.equal(clash.body.code, 'conflict'); assert.match(clash.body.error, /Mai is editing/);
    maiTab.select('p1', []);
    await new Promise((r) => setTimeout(r, 80));
    const upd = await call('update_blocks', { updates: [{ id: web1.id, title: 'Storefront', fill: '#cce4ff' }] });
    assert.equal(upd.status, 200);
    await until(() => maiTab.json.pages[0].nodes.find((n) => n.id === web1.id)?.text.title === 'Storefront', 'update seen');
    const updId = upd.body.actionId as string;

    // undo / redo from the panel: only that change, live
    assert.equal((await web(owner.cookie, `/api/mcp/actions/${updId}/undo`, 'POST', {})).status, 200);
    await until(() => maiTab.json.pages[0].nodes.find((n) => n.id === web1.id)?.text.title === 'Web', 'undo seen');
    assert.equal((await web(owner.cookie, `/api/mcp/actions/${updId}/redo`, 'POST', {})).status, 200);
    await until(() => maiTab.json.pages[0].nodes.find((n) => n.id === web1.id)?.text.title === 'Storefront', 'redo seen');
    // someone else changed it since: undo leaves it and says so
    // (Mai renames it in her tab)
    const p0 = maiTab.json;
    const { applyJsonToY } = await import('../src/ymodel.js');
    applyJsonToY(maiTab.doc, p0 as never, { ...p0, pages: [{ ...p0.pages[0], nodes: p0.pages[0].nodes.map((n) => (n.id === web1.id ? { ...n, text: { ...n.text, title: 'Shop UI' } } : n)) }] } as never, 'local');
    await until(() => ownerTab.json.pages[0].nodes.find((n) => n.id === web1.id)?.text.title === 'Shop UI', 'Mai’s rename reaches the owner');
    await new Promise((r) => setTimeout(r, 100));
    const stale = await web(owner.cookie, `/api/mcp/actions/${updId}/undo`, 'POST', {});
    assert.equal(stale.status, 200); assert.deepEqual(stale.body.skipped, [web1.id]);
    assert.equal(ownerTab.json.pages[0].nodes.find((n) => n.id === web1.id)?.text.title, 'Shop UI');

    // deleting many blocks waits for the person: no → declined, nothing removed
    const many = await call('add_blocks', { blocks: Array.from({ length: 7 }, (_, i) => ({ type: 'server', title: 'S' + i })) });
    const ids = (many.body.result.created as { id: string }[]).map((x) => x.id);
    const pending = call('delete_blocks', { ids });
    await until(() => ownerTab.ai.some((e) => e.t === 'action' && e.action?.tool === 'delete_blocks' && e.action.status === 'awaiting'), 'asks before deleting');
    const ask = ownerTab.ai.find((e) => e.t === 'action' && e.action?.status === 'awaiting')!.action!;
    assert.equal((await web(owner.cookie, `/api/mcp/actions/${ask.id}/confirm`, 'POST', { ok: false })).status, 200);
    const declined = await pending;
    assert.equal(declined.status, 422); assert.equal(declined.body.code, 'declined');
    assert.equal(ownerTab.json.pages[0].nodes.length, 9);
    // …yes → deleted
    const pending2 = call('delete_blocks', { ids });
    await until(() => ownerTab.ai.filter((e) => e.t === 'action' && e.action?.status === 'awaiting').length >= 2, 'asks again');
    const ask2 = ownerTab.ai.filter((e) => e.t === 'action' && e.action?.status === 'awaiting').pop()!.action!;
    await web(owner.cookie, `/api/mcp/actions/${ask2.id}/confirm`, 'POST', { ok: true });
    assert.equal((await pending2).status, 200);
    await until(() => maiTab.json.pages[0].nodes.length === 2, 'deleted after yes');

    // stop: the next call is refused (Claude is told to ask); resume
    assert.equal((await web(owner.cookie, `/api/mcp/sessions/${sid}/stop`, 'POST', { stop: true })).status, 200);
    const stopped = await call('get_page');
    assert.equal(stopped.status, 422); assert.equal(stopped.body.code, 'stopped');
    assert.equal((await call('add_blocks', { blocks: [{ type: 'server', title: 'While stopped' }] })).status, 422);
    await web(owner.cookie, `/api/mcp/sessions/${sid}/stop`, 'POST', { stop: false });
    assert.equal((await call('get_page')).status, 200);

    // errors are for Claude to read: unknown block, unknown shape type
    const bad = await call('update_blocks', { updates: [{ id: 'nope', title: 'x' }] });
    assert.equal(bad.status, 404); assert.match(bad.body.error, /No block "nope"/);
    assert.equal((await call('add_blocks', { blocks: [{ type: 'flux-capacitor' }] })).status, 422);

    // retry from the panel: run again as a new action; a run that fails again is an answer, not an HTTP error
    type Row = { id: string; seq: number; tool: string; status: string; undone: boolean; retryOf: string | null };
    const rows = async () => (await web(owner.cookie, `/api/mcp/activity?project=${projectId}&limit=200`)).body.actions as Row[];
    const failed = (await rows()).filter((a) => a.tool === 'update_blocks' && a.status === 'error').pop()!;
    const again = await web(owner.cookie, `/api/mcp/actions/${failed.id}/retry`, 'POST', {});
    assert.equal(again.status, 200); assert.equal(again.body.ok, false); assert.equal(again.body.code, 'not_found');
    const readOk = (await rows()).filter((a) => a.tool === 'get_page' && a.status === 'ok').pop()!;
    const replay = await web(owner.cookie, `/api/mcp/actions/${readOk.id}/retry`, 'POST', {});
    assert.equal(replay.status, 200); assert.equal(replay.body.ok, true);
    const reruns = (await rows()).filter((a) => a.retryOf);
    assert.deepEqual(reruns.map((a) => [a.retryOf, a.status]), [[failed.id, 'error'], [readOk.id, 'ok']]);

    // catch-up after a reconnect: everything after a sequence number, in order
    const all = (await web(owner.cookie, `/api/mcp/activity?project=${projectId}`)).body.actions as { seq: number; tool: string; status: string }[];
    assert.ok(all.length >= 10);
    for (let i = 1; i < all.length; i++) assert.ok(all[i].seq > all[i - 1].seq);
    const after = (await web(owner.cookie, `/api/mcp/activity?project=${projectId}&after=${all[all.length - 3].seq}`)).body.actions as { seq: number }[];
    assert.deepEqual(after.map((a) => a.seq), all.slice(-2).map((a) => a.seq));
    // the detail has the (masked) input
    const det = await web(owner.cookie, `/api/mcp/actions/${updId}`);
    assert.equal(det.body.input.updates[0].title, 'Storefront');
    // Mai cannot read the owner's actions
    assert.equal((await web(other.cookie, `/api/mcp/actions/${updId}`)).status, 404);

    // roll the whole session back: the page as it was before Claude's first change
    const rb = await web(owner.cookie, `/api/mcp/sessions/${sid}/rollback`, 'POST', { projectId });
    assert.equal(rb.status, 200, JSON.stringify(rb.body));
    await until(() => maiTab.json.pages[0].nodes.length === 0 && maiTab.json.pages[0].edges.length === 0, 'rolled back live');
    // only the changes it made are marked undone, not the calls that were refused
    const cancelled = (await rows()).filter((a) => a.tool === 'add_blocks' && a.status === 'cancelled');
    assert.equal(cancelled.length, 1); assert.equal(cancelled[0].undone, false);
    assert.ok((await rows()).filter((a) => a.tool === 'add_blocks' && a.status === 'ok').every((a) => a.undone));

    // a view-only member's token cannot change anything
    assert.ok((await web(owner.cookie, `/api/projects/${projectId}/members`, 'POST', { email: other.user.email, role: 'view' })).status < 300);
    const tok2 = await web(other.cookie, '/api/mcp/tokens', 'POST', { name: 'Mai' });
    const s2 = await mcp('/api/mcp/session', { client: 'Claude Desktop' }, tok2.body.token);
    const denied = await mcp('/api/mcp/call', { sessionId: s2.body.id, tool: 'add_blocks', args: { projectId, blocks: [{ type: 'server' }] } }, tok2.body.token);
    assert.equal(denied.status, 403); assert.equal(denied.body.code, 'forbidden');
    // a revoked token stops working
    await web(owner.cookie, `/api/mcp/tokens/${tok.body.id}`, 'DELETE');
    assert.equal((await call('get_page')).status, 401);
  } finally {
    for (const ws of sockets) ws.close();
    await cfg.collab?.close();
    await new Promise((r) => server.close(r));
  }
}

it('MCP actions: live in the room, recorded in order, undo / redo, approval, stop, conflicts, rollback, rights (memory store)', async () => {
  await scenario(new MemoryStore());
});
it('… the same on PostgreSQL', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const store = new PostgresStore(process.env.TEST_DATABASE_URL!);
  await store.migrate();
  try { await scenario(store); } finally { await store.close(); }
});
