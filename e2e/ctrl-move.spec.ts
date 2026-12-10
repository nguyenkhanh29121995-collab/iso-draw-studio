import { expect, test } from '@playwright/test';
import { createDocument, createNode } from '../src/core/model';

for (const mode of ['2d', '3d'] as const) {
  test(`Ctrl/Cmd move suppresses canvas controls and preserves selection in ${mode}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop');
    const doc = createDocument('Modifier move');
    const pg = doc.pages[0], layer = pg.activeLayerId;
    const node = createNode('rounded', 300, 150, layer, { transform: { width: 260, height: 120 }, text: { title: 'Move me' } });
    pg.nodes.push(node);
    await page.addInitScript(({ doc, mode }) => {
      localStorage.setItem('isodraw.guideSeen', '1');
      localStorage.setItem('isodraw.e2e', '1');
      localStorage.setItem('isodraw.recover', JSON.stringify(doc));
      localStorage.setItem('isodraw.lastProject', doc.id);
      localStorage.setItem('isodraw.session', JSON.stringify({ docId: doc.id, pageId: doc.pages[0].id, mode, selection: [] }));
    }, { doc, mode });
    await page.goto('/');
    await page.locator('canvas.gl').waitFor();
    await page.getByRole('button', { name: 'Zoom to fit' }).click();
    await page.evaluate(({ id, mode }) => {
      const { renderer, store } = (window as any).__isodraw;
      store.getState().set({ mode, tool: 'select' });
      store.getState().select([id]);
      renderer.view.goal = null;
    }, { id: node.id, mode });
    await expect.poll(() => page.evaluate(() => {
      const v = (window as any).__isodraw.renderer.view;
      return Math.abs(v.az - v.goalAz) + Math.abs(v.el - v.goalEl);
    })).toBeLessThan(0.001);
    const stage = page.locator('.stage');
    const toolbar = stage.locator('.stb');
    await expect(toolbar).toBeVisible();
    await expect(stage.locator('.h-rs').first()).toBeVisible();
    const point = await page.evaluate((id) => {
      const { renderer, store } = (window as any).__isodraw;
      const n = store.getState().doc.pages[0].nodes.find((n: any) => n.id === id);
      const r = renderer.gl.domElement.getBoundingClientRect();
      const p = renderer.planeToScreen(n.transform.x + n.transform.width / 2, n.transform.y + n.transform.height / 2, renderer.topHeight(id));
      return { x: p.x + r.left, y: p.y + r.top };
    }, node.id);
    await page.mouse.move(point.x, point.y);
    await page.keyboard.down('Control');
    await expect(stage).toHaveClass(/shape-move-only/);
    await expect(toolbar).toBeHidden();
    await expect(stage.locator('.handles')).toBeHidden();
    await expect(page.locator('canvas.gl')).toHaveCSS('cursor', 'move');
    await page.mouse.down();
    await page.mouse.move(point.x + 25, point.y + 15, { steps: 4 });
    await page.keyboard.up('Control');
    await expect(stage).toHaveClass(/shape-move-only/);
    await page.mouse.move(point.x + 45, point.y + 22, { steps: 4 });
    await page.mouse.up();
    await expect(stage).not.toHaveClass(/shape-move-only/);
    await expect(toolbar).toBeVisible();
    await expect.poll(() => page.evaluate((id) => {
      const s = (window as any).__isodraw.store.getState();
      const n = s.doc.pages[0].nodes.find((n: any) => n.id === id);
      return { moved: n.transform.x !== 170 || n.transform.y !== 90, selected: s.selection.has(id), edges: s.doc.pages[0].edges.length };
    }, node.id)).toEqual({ moved: true, selected: true, edges: 0 });
    await page.keyboard.down('Meta');
    await expect(stage).toHaveClass(/shape-move-only/);
    await page.keyboard.up('Meta');
    await expect(stage).not.toHaveClass(/shape-move-only/);
  });
}
