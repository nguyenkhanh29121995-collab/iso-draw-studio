/** The built MCP server (dist/isodraw-mcp.mjs) driven by a real MCP client over stdio, against a fake
 *  editor tab on the bridge and against the real API server (in-memory store). Run `npm run build` first. */
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import WebSocket from 'ws';
import { createApp, defaultConfig } from '../../server/src/app.js';
import { MemoryCache } from '../../server/src/cache/memory.js';
import { MemoryStore } from '../../server/src/store/memory.js';

const BIN = fileURLToPath(new URL('../dist/isodraw-mcp.mjs', import.meta.url));
const spec = {
  title: 'Hệ thống đặt hàng',
  groups: [{ id: 'be', label: 'Backend' }],
  nodes: [
    { id: 'web', label: 'Web app', shape: 'browser' },
    { id: 'api', label: 'API đơn hàng', shape: 'api', group: 'be' },
    { id: 'db', label: 'Postgres', shape: 'database', group: 'be' },
  ],
  edges: [{ from: 'web', to: 'api', label: 'HTTPS' }, { from: 'api', to: 'db' }],
};
const text = (r: unknown) => ((r as { content: { text: string }[] }).content[0].text);

async function connect(env: Record<string, string>) {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [BIN], env: { ...process.env as Record<string, string>, ...env }, stderr: 'ignore' }));
  return client;
}
const waitOpen = (ws: WebSocket) => new Promise<void>((ok, bad) => { ws.once('open', () => ok()); ws.once('error', bad); });

describe('MCP server — editor bridge', () => {
  const port = 47000 + Math.floor(Math.random() * 900);
  let client: Client;
  before(async () => { client = await connect({ ISODRAW_BRIDGE_PORT: String(port) }); });
  after(async () => { await client.close(); });

  it('offers the three tools', async () => {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['draw_diagram', 'list_projects', 'list_shapes']);
    assert.match(text(await client.callTool({ name: 'list_shapes', arguments: { query: 'database' } })), /database/);
  });

  it('says plainly when there is nowhere to draw', async () => {
    const r = await client.callTool({ name: 'draw_diagram', arguments: { diagram: spec } });
    assert.equal(r.isError, true);
    assert.match(text(r), /no editor tab is connected/i);
  });

  it('rejects a broken spec with the reason', async () => {
    const r = await client.callTool({ name: 'draw_diagram', arguments: { diagram: { nodes: [{ id: 'a', label: 'A' }], edges: [{ from: 'a', to: 'zz' }] } } });
    assert.equal(r.isError, true);
    assert.match(text(r), /unknown node "zz"/);
  });

  it('refuses a tab from a web page it does not know', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'https://evil.example' });
    await assert.rejects(waitOpen(ws));
  });

  it('draws into the connected editor tab', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'http://localhost:5179' });
    await waitOpen(ws);
    ws.send(JSON.stringify({ type: 'hello', protocol: 1, app: 'iso-draw-studio', version: 'test', project: 'Sổ tay', page: 'Trang 1' }));
    let received: { id: string; spec: { title: string; nodes: unknown[] } } | undefined;
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.type === 'draw') { received = m; ws.send(JSON.stringify({ type: 'drawn', id: m.id, ok: true, page: { id: 'pg1', name: m.spec.title }, project: 'Sổ tay', warnings: [] })); }
    });
    await new Promise((r) => setTimeout(r, 100));
    const r = await client.callTool({ name: 'draw_diagram', arguments: { diagram: spec } });
    assert.notEqual(r.isError, true, text(r));
    assert.equal(received?.spec.nodes.length, 3);
    assert.match(text(r), /"Hệ thống đặt hàng" as a new page in the open project "Sổ tay"/);
    ws.close();
  });
});

describe('MCP server — cloud project with a personal diagram token', () => {
  let api: Server, base = '', token = '', client: Client;
  before(async () => {
    api = createServer(createApp(new MemoryStore(), new MemoryCache(), defaultConfig({})));
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    let cookie = '';
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return res.json();
    };
    await call('POST', '/api/auth/register', { email: 'lan@t.vn', password: 'pass-lan-123', name: 'Lan' });
    token = (await call('POST', '/api/me/tokens', { name: 'Claude' })).token;
    client = await connect({ ISODRAW_URL: base, ISODRAW_TOKEN: token, ISODRAW_BRIDGE: 'off' });
  });
  after(async () => { await client.close(); await new Promise<void>((r) => api.close(() => r())); });

  it('makes a new project with the drawing, then adds a second page to it', async () => {
    const r1 = await client.callTool({ name: 'draw_diagram', arguments: { diagram: spec, new_project_name: 'Kiến trúc' } });
    assert.notEqual(r1.isError, true, text(r1));
    const id = /project=([\w-]+)/.exec(text(r1))![1];
    const r2 = await client.callTool({ name: 'draw_diagram', arguments: { diagram: { ...spec, title: 'Phiên bản 2' }, project_id: id } });
    assert.notEqual(r2.isError, true, text(r2));
    const list = text(await client.callTool({ name: 'list_projects', arguments: {} }));
    assert.match(list, new RegExp(`${id}\\tKiến trúc\\t2 page`));
    const doc = await (await fetch(`${base}/api/projects/${id}`, { headers: { Authorization: 'Bearer ' + token } })).json();
    const page = doc.data.pages[1];
    assert.equal(page.name, 'Phiên bản 2');
    assert.equal(page.nodes.filter((n: { kind: string }) => n.kind !== 'container').length, 3);
    assert.equal(page.edges.length, 2);
  });
});
