/** v1.37.4: Ctrl/⌘+click selects a block that holds a sub-diagram (as on every other block); Alt/⌥+click opens it.
 *  In 3D, Alt+drag still orbits the view (the link is followed only on a release without a drag). */
import { expect, test, type Page } from '@playwright/test';

type N = { id: string; link?: string; transform: { x: number; y: number; width: number; height: number; z?: number } };
type St = { pageId: string; selection: Set<string>; doc: { pages: { id: string; nodes: N[] }[] }; set(p: object): void; select(ids: string[]): void };
type H = { store: { getState(): St }; actions: { addStressTestPage(n: number): void; makeSubDiagramFromSelection(name?: string): void }; renderer: { planeToScreen(x: number, y: number, z: number): { x: number; y: number }; view: { az: number } } };
const h = 'window.__isodraw';

async function setup(page: Page, mode: '2d' | '3d') {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en', flow: false }));
  });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as unknown as { __isodraw?: unknown }).__isodraw);
  // six blocks; the first two become a sub-diagram (one linked block in their place)
  await page.evaluate((mode) => {
    const x = (window as unknown as { __isodraw: H }).__isodraw, s = x.store.getState();
    x.actions.addStressTestPage(6);
    const st = x.store.getState(), pg = st.doc.pages.find((p) => p.id === st.pageId)!;
    st.select(pg.nodes.slice(0, 2).map((n) => n.id));
    x.actions.makeSubDiagramFromSelection('Detail');
    x.store.getState().set({ mode, selection: new Set() });
    void s;
  }, mode);
  await page.waitForTimeout(1500);
  return page.evaluate(() => {
    const x = (window as unknown as { __isodraw: H }).__isodraw, st = x.store.getState(), pg = st.doc.pages.find((p) => p.id === st.pageId)!;
    const linked = pg.nodes.find((n) => n.link)!, plain = pg.nodes.find((n) => !n.link && n.id !== linked.id)!;
    const at = (n: N) => { const p = x.renderer.planeToScreen(n.transform.x + n.transform.width / 2, n.transform.y + n.transform.height / 2, n.transform.z ?? 0); const r = document.querySelector('.stage')!.getBoundingClientRect(); return { x: r.left + p.x, y: r.top + p.y }; };
    return { pageId: st.pageId, linked: { id: linked.id, ...at(linked) }, plain: { id: plain.id, ...at(plain) } };
  });
}
const state = (page: Page) => page.evaluate(() => { const s = (window as unknown as { __isodraw: H }).__isodraw.store.getState(); return { pageId: s.pageId, selection: [...s.selection] }; });
void h;

for (const mode of ['2d', '3d'] as const) {
  test(`${mode}: Ctrl/⌘+click selects a sub-diagram block, Alt/⌥+click opens it`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'mouse modifiers: desktop project only');
    const p = await setup(page, mode);
    // Ctrl+click: select both blocks, stay on this page
    await page.mouse.click(p.plain.x, p.plain.y);
    await page.keyboard.down('Control'); await page.mouse.click(p.linked.x, p.linked.y); await page.keyboard.up('Control');
    let s = await state(page);
    expect(s.pageId).toBe(p.pageId);
    expect(s.selection.sort()).toEqual([p.plain.id, p.linked.id].sort());
    // Ctrl+click again: deselect it, still here
    await page.keyboard.down('Control'); await page.mouse.click(p.linked.x, p.linked.y); await page.keyboard.up('Control');
    s = await state(page);
    expect(s.pageId).toBe(p.pageId);
    expect(s.selection).toEqual([p.plain.id]);
    // Alt+drag on it: no page change (in 3D it orbits)
    if (mode === '3d') {
      const az0 = await page.evaluate(() => (window as unknown as { __isodraw: H }).__isodraw.renderer.view.az);
      await page.keyboard.down('Alt'); await page.mouse.move(p.linked.x, p.linked.y); await page.mouse.down();
      await page.mouse.move(p.linked.x + 60, p.linked.y, { steps: 6 }); await page.mouse.up(); await page.keyboard.up('Alt');
      expect((await state(page)).pageId).toBe(p.pageId);
      expect(await page.evaluate(() => (window as unknown as { __isodraw: H }).__isodraw.renderer.view.az)).not.toBe(az0);
      await page.waitForTimeout(800);
    }
    // Alt+click: open the sub-diagram
    const again = await page.evaluate((id) => {
      const x = (window as unknown as { __isodraw: H }).__isodraw, st = x.store.getState(), n = st.doc.pages.find((q) => q.id === st.pageId)!.nodes.find((m) => m.id === id)!;
      const q = x.renderer.planeToScreen(n.transform.x + n.transform.width / 2, n.transform.y + n.transform.height / 2, n.transform.z ?? 0); const r = document.querySelector('.stage')!.getBoundingClientRect(); return { x: r.left + q.x, y: r.top + q.y };
    }, p.linked.id);
    await page.keyboard.down('Alt'); await page.mouse.click(again.x, again.y); await page.keyboard.up('Alt');
    await expect.poll(async () => (await state(page)).pageId).not.toBe(p.pageId);
  });
}
