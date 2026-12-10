/** v1.36: an AI assistant draws in an open editor tab through the local MCP bridge. The MCP side is
 *  the real Bridge class from mcp/src (in this test process); the tab is the real editor. */
import { expect, test } from '@playwright/test';
import { Bridge } from '../mcp/src/bridge';
import { ready } from './helpers';

const spec = {
  title: 'Luồng thanh toán',
  groups: [{ id: 'be', label: 'Backend' }],
  nodes: [
    { id: 'app', label: 'Ứng dụng', shape: 'user' },
    { id: 'pay', label: 'Cổng thanh toán', shape: 'api', group: 'be' },
    { id: 'db', label: 'Cơ sở dữ liệu', shape: 'database', group: 'be' },
  ],
  edges: [{ from: 'app', to: 'pay', label: 'Thanh toán' }, { from: 'pay', to: 'db' }],
};

test('an assistant draws a new page in the open tab, only once the person allows it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  const port = 46000 + Math.floor(Math.random() * 900);
  const bridge = new Bridge({ port, origins: [], log: () => undefined, timeoutMs: 20_000 });
  await bridge.start();
  try {
    await page.goto('/');
    await ready(page);
    await page.getByRole('button', { name: 'Skip' }).click({ timeout: 3000 }).catch(() => undefined);
    await page.evaluate((p) => (window as unknown as { __isodraw: { store: { getState(): { setSettings(s: object): void } } } }).__isodraw.store.getState().setSettings({ aiBridge: true, aiBridgePort: p }), port);
    await expect.poll(() => bridge.activeTab?.project, { timeout: 10_000 }).toBeTruthy();

    // refused: nothing is added and the assistant is told why
    const pageCount = () => page.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { doc: { pages: unknown[] } } } } }).__isodraw.store.getState().doc.pages.length);
    const before = await pageCount();
    const refused = bridge.draw(spec as never).then(() => null, (e: Error) => e);
    await page.getByRole('alertdialog', { name: 'An AI assistant wants to draw here' }).getByRole('button', { name: 'Refuse' }).click();
    expect((await refused)?.message).toMatch(/declined/);
    expect(await pageCount()).toBe(before);

    // allowed: the page arrives, named as the assistant asked, with its blocks
    const drawn = bridge.draw(spec as never);
    const ask = page.getByRole('alertdialog', { name: 'An AI assistant wants to draw here' });
    await expect(ask).toContainText('3 block(s), 2 connector(s)');
    await ask.getByRole('button', { name: 'Allow', exact: true }).click();
    const r = await drawn;
    expect(r.page.name).toBe('Luồng thanh toán');
    expect(await pageCount()).toBe(before + 1);
    await expect(page.getByRole('tablist', { name: 'Pages' }).getByRole('tab', { name: 'Luồng thanh toán' })).toBeVisible();
    const nodes = await page.evaluate(() => {
      const s = (window as unknown as { __isodraw: { store: { getState(): { doc: { pages: { id: string; nodes: { text: { title: string } }[] }[] }; pageId: string } } } }).__isodraw.store.getState();
      return s.doc.pages.find((p) => p.id === s.pageId)!.nodes.map((n) => n.text.title).sort();
    });
    expect(nodes).toEqual(['Backend', 'Cơ sở dữ liệu', 'Cổng thanh toán', 'Ứng dụng'].sort());
  } finally {
    bridge.close();
  }
});
