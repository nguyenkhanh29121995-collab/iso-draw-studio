import { expect, test } from '@playwright/test';
import { createDocument, createNode } from '../src/core/model';
import { toHtmlViewer } from '../src/core/io/export';

test('offline HTML scrubs and plays a saved timeline', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const doc = createDocument('Offline timeline');
  const p = doc.pages[0];
  const item = createNode('rounded', 100, 100, p.activeLayerId);
  p.nodes.push(item);
  p.timeline = { duration: 1000, loop: false, tracks: [{ id: 'animation', kind: 'shape', target: item.id, keys: [{ at: 0, value: 0 }, { at: 1000, value: 1 }] }] };
  await page.setContent(toHtmlViewer(doc));
  const shape = page.locator(`[data-id="${item.id}"]`);
  const scrub = page.getByRole('slider', { name: 'Timeline playhead' });
  await expect(shape).toBeVisible();
  await scrub.press('End');
  await scrub.press('Home');
  await expect(shape).toBeHidden();
  await page.getByRole('button', { name: 'Play timeline', exact: true }).click();
  await expect(shape).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play timeline', exact: true })).toBeVisible();
});

test('vector PDF sends multi-page SVG to the browser print dialog', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.addInitScript(() => {
    if (window.top === window) localStorage.setItem('isodraw.guideSeen', '1');
    window.print = () => { document.body.dataset.printInvoked = 'true'; };
  });
  await page.goto('/');
  await expect(page.locator('canvas.gl')).toBeVisible();
  await page.keyboard.press('Control+e');
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await dialog.getByRole('button', { name: 'Vector PDF', exact: true }).click();
  // since 1.20.6 an export covers the page on screen unless "All pages" is picked
  await dialog.getByRole('radio', { name: /^All pages/ }).click();
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const print = page.frameLocator('iframe[title="Vector PDF print view"]');
  await expect(print.locator('section > svg')).toHaveCount(3);
  await expect(print.locator('body')).toHaveAttribute('data-print-invoked', 'true');
  await expect(print.locator('svg path').first()).toBeAttached();
});
