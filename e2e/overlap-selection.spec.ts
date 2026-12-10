import { expect, test } from '@playwright/test';
import { createDocument, createEdge, createNode } from '../src/core/model';

test('select all outlines overlapping shapes and an imported-style background does not swallow connectors', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const doc = createDocument('Overlapping shapes');
  const diagram = doc.pages[0], layer = diagram.activeLayerId;
  const background = createNode('rounded', 300, 150, layer, { transform: { width: 580, height: 260 } });
  const a = createNode('process', 100, 150, layer), b = createNode('process', 500, 150, layer);
  const edge = createEdge(a.id, b.id, layer, { router: 'straight' });
  diagram.nodes.push(background, a, b); diagram.edges.push(edge);
  await page.addInitScript(({ doc }) => {
    localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.e2e', '1');
    localStorage.setItem('isodraw.recover', JSON.stringify(doc));
    localStorage.setItem('isodraw.lastProject', doc.id);
    localStorage.setItem('isodraw.session', JSON.stringify({ docId: doc.id, pageId: doc.pages[0].id, mode: '2d', selection: [] }));
  }, { doc });
  await page.goto('/');
  await page.getByRole('button', { name: 'Zoom to fit' }).click();
  const canvas = page.locator('canvas.gl');
  await canvas.waitFor();
  const point = await page.evaluate(() => {
    const r = (window as any).__isodraw.renderer;
    const p = r.planeToScreen(300, 150, 12), rect = r.gl.domElement.getBoundingClientRect();
    return { x: p.x + rect.left, y: p.y + rect.top };
  });
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => page.evaluate(() => Array.from((window as any).__isodraw.store.getState().selection))).toEqual([edge.id]);
  await page.keyboard.press('Control+a');
  await expect.poll(() => page.evaluate(() => {
    const { renderer, store } = (window as any).__isodraw;
    return { count: store.getState().selection.size, outlines: renderer.selBoxes.filter((b: any) => b.visible && !b.material.depthTest && !b.material.depthWrite).length };
  })).toEqual({ count: 4, outlines: 3 });
});
