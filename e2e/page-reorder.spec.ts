import { expect, test } from '@playwright/test';
import { createDocument, createPage } from '../src/core/model';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.e2e', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' }));
  });
});

test('drag tabs, keep active page, undo/redo and reload', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__isodraw);
  const doc = createDocument('Page order'); doc.pages = ['Alpha','Beta','Gamma'].map(createPage);
  await page.evaluate(doc => (window as any).__isodraw.store.getState().setDoc(doc), doc);
  const a = page.getByRole('tab', { name: /Alpha/ }), c = page.getByRole('tab', { name: /Gamma/ });
  await expect(c).toBeVisible();
  const box = (await c.boundingBox())!;
  await a.dragTo(c, { targetPosition: { x: box.width - 5, y: box.height / 2 } });
  const order = () => page.evaluate(() => (window as any).__isodraw.store.getState().doc.pages.map((p: any) => p.name));
  await expect.poll(order).toEqual(['Beta','Gamma','Alpha']);
  await expect(a).toHaveAttribute('aria-selected','true');
  await page.evaluate(() => (window as any).__isodraw.store.getState().undo());
  await expect.poll(order).toEqual(['Alpha','Beta','Gamma']);
  await page.evaluate(() => (window as any).__isodraw.store.getState().redo());
  await expect.poll(order).toEqual(['Beta','Gamma','Alpha']);
  await page.waitForTimeout(2600);
  await page.reload();
  await page.waitForFunction(() => !!(window as any).__isodraw); // the editor hook comes back with the canvas
  await expect.poll(order).toEqual(['Beta','Gamma','Alpha']);
  await expect(a).toHaveAttribute('aria-selected','true');
});

test('reorder hidden pages through All pages', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__isodraw);
  const doc = createDocument('Overflow'); doc.pages = Array.from({length: 12}, (_, i) => createPage(`Long page name ${i+1}`));
  await page.evaluate(doc => (window as any).__isodraw.store.getState().setDoc(doc),doc);
  await page.getByRole('button', { name: /All pages/ }).click();
  const list = page.getByRole('menu', { name: 'All pages' });
  const src = list.getByRole('menuitemradio', { name: /Long page name 10$/ });
  const target = list.getByRole('menuitemradio', { name: /Long page name 9$/ });
  await src.scrollIntoViewIfNeeded(); await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await src.dragTo(target, { targetPosition: { x: box.width/2, y: 3 } });
  await expect.poll(() => page.evaluate(() => (window as any).__isodraw.store.getState().doc.pages.slice(8,10).map((p: any) => p.name))).toEqual(['Long page name 10','Long page name 9']);
  await expect(list).toBeVisible();
});
