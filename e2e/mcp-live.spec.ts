import { expect, test, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createDocument } from '../src/core/model';

/** v1.38: a real MCP client (as Claude Desktop runs it) drives the Iso Draw MCP server over stdio, while the
 *  editor shows the work live: blocks and connectors appear, the AI activity panel lists each call in order,
 *  a large delete waits for the person, the panel can undo / stop / roll back. Then a burst of 300 calls:
 *  every one reaches the panel and the main thread stays free. Needs the development API on port 8787. */
const API = process.env.ISODRAW_API ?? 'http://127.0.0.1:8787';
const require = createRequire(path.resolve('mcp/package.json'));

const docState = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { __isodraw: { store: { getState(): { doc: { id: string; pages: { nodes: { text: { title: string } }[]; edges: unknown[] }[] } } } } }).__isodraw.store.getState();
  return { id: s.doc.id, nodes: s.doc.pages[0].nodes.length, edges: s.doc.pages[0].edges.length, titles: s.doc.pages[0].nodes.map((n) => n.text.title) };
});
const aiState = (page: Page) => page.evaluate(async () => {
  const m = await import('/src/state/aiActivity.ts' as string);
  const s = m.useAi.getState();
  return { lastSeq: s.lastSeq as number, count: s.order.length as number, rows: document.querySelectorAll('.ai-row').length };
});

test('Claude Desktop over MCP: live on the canvas, listed in the panel, under the person\'s control', async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== 'desktop' || !process.env.ISODRAW_COLLAB_E2E, 'Requires the development API on port 8787');
  test.setTimeout(240_000);
  const headers = { 'X-Requested-With': 'isodraw' };
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  const { Client } = await import(require.resolve('@modelcontextprotocol/client'));
  const { StdioClientTransport } = await import(require.resolve('@modelcontextprotocol/client/stdio'));
  let client: InstanceType<typeof Client> | null = null;
  try {
    expect((await context.request.post('/api/auth/register', { headers, data: { email: `mcp${Date.now()}@example.test`, name: 'Lan', password: 'Testing-123456' } })).status()).toBe(201);
    const doc = createDocument('Online shop');
    expect((await context.request.post('/api/projects', { headers, data: { id: doc.id, name: doc.name, data: doc } })).status()).toBe(201);
    const token = (await (await context.request.post('/api/mcp/tokens', { headers, data: { name: 'e2e' } })).json()).token as string;
    expect(token).toMatch(/^imcp_/);

    const page = await context.newPage();
    await page.addInitScript(() => { localStorage.setItem('isodraw.guideSeen', '1'); localStorage.setItem('isodraw.ai.open', '1'); });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('/');
    await page.waitForFunction(() => !!(window as unknown as { __isodraw?: unknown }).__isodraw);
    await page.evaluate(async (id) => { const m = await import('/src/state/cloud.ts' as string); await m.openCloudProject(id); }, doc.id);
    await expect.poll(async () => (await docState(page)).id, { timeout: 30_000 }).toBe(doc.id);
    if (!(await page.locator('.ai-panel').count())) await page.locator('.ai-chip').click();
    await expect(page.locator('.ai-panel')).toBeVisible();

    const transport = new StdioClientTransport({ command: process.execPath, args: [path.resolve('mcp/index.mjs')],
      env: { ...process.env, ISODRAW_URL: API, ISODRAW_TOKEN: token, ISODRAW_CLIENT_NAME: 'Claude Desktop' } as Record<string, string>, stderr: 'ignore' });
    client = new Client({ name: 'e2e-claude', version: '1.0.0' });
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map((t: { name: string }) => t.name);
    expect(tools).toEqual(expect.arrayContaining(['get_project', 'edit_diagram', 'add_blocks', 'add_connectors', 'delete_blocks', 'auto_layout', 'get_activity']));
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client!.callTool({ name, arguments: { projectId: doc.id, ...args } });
      return { error: r.isError ? String((r.content as { text: string }[])[0]?.text) : null, data: r.structuredContent as Record<string, unknown> };
    };

    // the session shows as connected as soon as Claude calls
    await call('get_project', {});
    await expect(page.locator('.ai-panel .ai-status.connected')).toBeVisible();

    // blocks and connectors appear live, each call is one row
    const added = await call('add_blocks', { blocks: [{ ref: 'web', type: 'webapp', title: 'Web shop' }, { ref: 'api', type: 'api', title: 'API' }, { ref: 'db', type: 'database', title: 'Orders DB' }] });
    expect(added.error).toBeNull();
    const ids = Object.fromEntries((added.data.created as { ref: string; id: string }[]).map((x) => [x.ref, x.id]));
    await expect.poll(async () => (await docState(page)).titles.sort()).toEqual(['API', 'Orders DB', 'Web shop']);
    await call('add_connectors', { connectors: [{ source: ids.web, target: ids.api }, { source: ids.api, target: ids.db, label: 'SQL' }] });
    await expect.poll(async () => (await docState(page)).edges).toBe(2);
    await expect(page.locator('.ai-row')).toHaveCount(3);
    await expect(page.locator('.ai-cursor')).toBeVisible();

    // a large delete waits for the person; declining leaves the blocks
    const extra = await call('add_blocks', { blocks: Array.from({ length: 6 }, (_, i) => ({ type: 'server', title: 'Node ' + i })) });
    const pending = call('delete_blocks', { ids: (extra.data.created as { id: string }[]).map((x) => x.id) });
    await expect(page.locator('.ai-ask')).toBeVisible();
    await page.locator('.ai-ask .btn', { hasText: 'Decline' }).click();
    expect((await pending).error).toMatch(/did not approve/i);
    expect((await docState(page)).nodes).toBe(9);

    // undo the connectors from the panel
    const row = page.locator('.ai-row', { hasText: 'Connect' }).first();
    await row.locator('.ai-row-main').click();
    await row.locator('.ai-detail .btn', { hasText: 'Undo' }).click();
    await expect.poll(async () => (await docState(page)).edges).toBe(0);

    // stop: Claude is told to ask; resume
    await page.locator('.ai-session .btn', { hasText: 'Stop' }).click();
    expect((await call('add_blocks', { blocks: [{ type: 'server' }] })).error).toMatch(/stopped/i);
    await page.locator('.ai-session .btn', { hasText: 'Resume' }).click();
    await expect(page.locator('.ai-session .btn', { hasText: 'Stop' })).toBeVisible();

    // v1.39: a whole diagram in one call — one row in the panel, one undo
    const before = (await docState(page)).nodes, rows = await page.locator('.ai-row').count();
    const edit = await call('edit_diagram', { blocks: [{ ref: 'q', type: 'queue', title: 'Orders queue' }, { ref: 'w', type: 'server', title: 'Worker' }],
      connectors: [{ source: ids.api, target: 'q' }, { source: 'q', target: 'w' }], layout: 'LR' });
    expect(edit.error).toBeNull();
    await expect.poll(async () => (await docState(page)).nodes).toBe(before + 2);
    await expect(page.locator('.ai-row')).toHaveCount(rows + 1);
    const editRow = page.locator('.ai-row', { hasText: 'Edit: add 2 block(s), connect 2 pair(s), lay out' });
    await expect(editRow).toBeVisible();
    await editRow.locator('.ai-row-main').click();
    await editRow.locator('.ai-detail .btn', { hasText: 'Undo' }).click();
    await expect.poll(async () => (await docState(page)).titles.includes('Worker')).toBe(false);
    expect((await docState(page)).nodes).toBe(before);
    // get_page answers a compact table
    const read = await call('get_page', {});
    expect((read.data.blocks as { columns: string[] }).columns.slice(0, 3)).toEqual(['id', 'type', 'title']);

    // load: 300 calls back to back. Every one reaches the browser (no polling), the list stays bounded,
    // and the main thread is not blocked by the stream of events.
    await page.evaluate(() => {
      const w = window as unknown as { __long: number[] };
      w.__long = [];
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__long.push(e.duration); }).observe({ type: 'longtask', buffered: false });
    });
    const t0 = Date.now();
    for (let i = 0; i < 300; i++) {
      const r = await call('move_blocks', { moves: [{ id: ids.web, dx: i % 2 ? -4 : 4, dy: 0 }] });
      if (r.error) throw new Error(r.error);
    }
    const ms = Date.now() - t0;
    const server = (await (await context.request.get(`/api/mcp/activity?project=${doc.id}&limit=1`, { headers })).json()).actions as { seq: number }[];
    await expect.poll(async () => (await aiState(page)).lastSeq, { timeout: 20_000 }).toBe(server[server.length - 1].seq);
    const st = await aiState(page);
    const long = await page.evaluate(() => (window as unknown as { __long: number[] }).__long);
    const worst = Math.max(0, ...long);
    info.annotations.push({ type: 'load', description: `300 calls in ${ms} ms (${(ms / 300).toFixed(1)} ms each); kept ${st.count} actions, ${st.rows} rows drawn; long tasks: ${long.length}, worst ${Math.round(worst)} ms` });
    console.log(info.annotations.at(-1)!.description);
    expect(st.rows).toBeLessThanOrEqual(80);
    // software WebGL draws frames of a few hundred ms here; an event backlog would show up as seconds
    expect(worst).toBeLessThan(1000);

    // roll the whole session back: the project as it was before Claude
    page.once('dialog', (d) => void d.accept());
    await page.locator('.ai-session .btn', { hasText: 'Roll back session' }).click();
    await expect.poll(async () => (await docState(page)).nodes, { timeout: 20_000 }).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await client?.close().catch(() => {});
    await context.close();
  }
});
