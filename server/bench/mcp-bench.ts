/** MCP latency on a large page: 1,000 blocks, with nobody / one tab watching. Run: npx tsx bench/mcp-bench.ts */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as sync from 'y-protocols/sync';
import { createApp, defaultConfig } from '../src/app.js';
import { createCollab } from '../src/collab.js';
import { FrameAssembler, splitFrame } from '../src/chunks.js';
import { attachPresence } from '../src/presence.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';

const store = new MemoryStore();
const collab = createCollab(store, { appendDelayMs: 20, idleMs: 200 });
const wrap = <K extends 'mutate' | 'read'>(k: K) => { const f = collab[k].bind(collab) as (...a: unknown[]) => Promise<unknown>; (collab as unknown as Record<string, unknown>)[k] = async (...a: unknown[]) => { const t = performance.now(); try { return await f(...a); } finally { spent[k] += performance.now() - t; } }; };
const spent = { mutate: 0, read: 0 };
wrap('mutate'); wrap('read');
const cfg = defaultConfig({ collab });
let notify: (id: string, v: number) => void = () => undefined;
const server = createServer(createApp(store, new MemoryCache(), cfg, (id, v) => notify(id, v)));
notify = attachPresence(server, store, cfg).publish;
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const h = { 'X-Requested-With': 'isodraw', 'Content-Type': 'application/json' };
const reg = await fetch(base + '/api/auth/register', { method: 'POST', headers: h, body: JSON.stringify({ name: 'B', email: 'b@example.com', password: 'password123' }) });
const cookie = reg.headers.get('set-cookie')!.split(';')[0];
const web = async (path: string, body?: unknown) => (await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { ...h, Cookie: cookie }, body: body ? JSON.stringify(body) : undefined })).json();
const page = { id: 'p1', name: 'Page 1', layers: [{ id: 'L', name: 'Background', visible: true, locked: false }], activeLayerId: 'L', nodes: [], edges: [] };
const pr = await web('/api/projects', { name: 'Big', data: { id: 'd', name: 'Big', pages: [page], assets: {} } });
const projectId = pr.project?.id ?? pr.id;
const token = (await web('/api/mcp/tokens', { name: 'b' })).token;
const mcp = async (path: string, body: unknown) => { const r = await fetch(base + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(JSON.stringify(j)); return j; };
const sid = (await mcp('/api/mcp/session', { client: 'bench' })).id;
const call = (tool: string, args: Record<string, unknown> = {}) => mcp('/api/mcp/call', { sessionId: sid, tool, args: { projectId, ...args } });

const N = Number(process.env.N ?? 1000);
const ids: string[] = [];
for (let k = 0; k < N; k += 200) {
  const r = await call('add_blocks', { blocks: Array.from({ length: Math.min(200, N - k) }, (_, i) => ({ type: 'server', title: 'S' + (k + i), x: ((k + i) % 40) * 160, y: Math.floor((k + i) / 40) * 140 })) });
  ids.push(...r.result.created.map((c: { id: string }) => c.id));
}
for (let i = 0; i + 1 < Math.min(ids.length, 600); i += 2) await call('add_connectors', { connectors: [{ source: ids[i], target: ids[i + 1] }] }).catch(() => undefined);

async function measure(label: string, n = 40) {
  spent.mutate = 0; spent.read = 0;
  const times: number[] = [];
  for (let i = 0; i < n; i++) { const t = performance.now(); await call('move_blocks', { moves: [{ id: ids[i % ids.length], dx: i % 2 ? -4 : 4, dy: 0 }] }); times.push(performance.now() - t); }
  times.sort((a, b) => a - b);
  const tr = performance.now(); await call('get_page', {}); const read = performance.now() - tr;
  console.log(`${label}: move_blocks median ${times[n >> 1].toFixed(1)} ms, p90 ${times[Math.floor(n * .9)].toFixed(1)} ms; in collab.mutate ${(spent.mutate / n).toFixed(1)} ms/call, collab.read ${(spent.read / n).toFixed(1)}; get_page ${read.toFixed(0)} ms`);
}
const gp = await call('get_page', {}); console.log('get_page bytes', JSON.stringify(gp.result).length, 'blocks', gp.result.blocks?.length ?? gp.result.nodes?.length); console.log(JSON.stringify(gp.result).slice(0, 600));
await new Promise((r) => setTimeout(r, 400)); // room idle-closed
await measure(`${N} blocks, nobody watching`);
// one tab watching
const doc = new Y.Doc(); let synced = false; const pieces = new FrameAssembler();
const ws = new WebSocket(base.replace('http:', 'ws:') + `/api/projects/${projectId}/presence?cv=99`, { headers: { Cookie: cookie, Origin: base } });
const out = (f: Uint8Array) => { for (const p of splitFrame(f)) ws.send(p); };
const frame = (w: (e: encoding.Encoder) => void) => { const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); w(e); return encoding.toUint8Array(e); };
ws.on('message', (raw, binary) => {
  if (!binary) { const m = JSON.parse(raw.toString()); if (m.type === 'hello' && m.collab) out(frame((e) => sync.writeSyncStep1(e, doc))); return; }
  const whole = pieces.push(new Uint8Array(raw as Buffer)); if (!whole) return;
  const d = decoding.createDecoder(whole); decoding.readVarUint(d);
  const reply = encoding.createEncoder(); encoding.writeVarUint(reply, 0);
  if (sync.readSyncMessage(d, reply, doc, 'remote') === sync.messageYjsSyncStep2) synced = true;
  if (encoding.length(reply) > 1) out(encoding.toUint8Array(reply));
});
while (!synced) await new Promise((r) => setTimeout(r, 20));
await measure(`${N} blocks, one tab watching`);
ws.close(); server.close(); process.exit(0);
