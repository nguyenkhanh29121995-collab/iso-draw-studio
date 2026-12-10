import { expect, test } from '@playwright/test';
import { openLayers } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.e2e', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' }));
  });
});

/** The full undo/redo stack must survive a reload (delta-encoded history). */
test('undo history survives F5', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Keyboard-driven flow');
  await page.goto('/');
  await expect(page.getByRole('tab', { name: /System Architecture/ })).toBeVisible();

  // shapes on the current page, read from the editor (the page summary card hides while something is selected)
  const shapeCount = () => page.evaluate(() => {
    const s = (window as unknown as { __isodraw: { store: { getState(): { doc: { pages: { id: string; nodes: unknown[] }[] }; pageId: string } } } }).__isodraw.store.getState();
    return s.doc.pages.find((p) => p.id === s.pageId)!.nodes.length;
  });
  const before = await shapeCount();

  // three duplicates + three nudges = six undoable actions
  await (await openLayers(page)).getByText('API Gateway', { exact: true }).first().click();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+d');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await expect.poll(shapeCount).toBe(before + 3);

  // wait past the autosave debounce so the history lands in storage
  await page.waitForTimeout(2600);
  await page.reload();
  await expect(page.getByRole('tab', { name: /System Architecture/ })).toBeVisible();
  await expect.poll(shapeCount).toBe(before + 3);

  // the undo stack is still there: walk all the way back
  const undo = page.locator('[aria-label^="Undo"]').first();
  await expect(undo).toBeEnabled();
  for (let i = 0; i < 40 && (await undo.isEnabled()); i++) await page.keyboard.press('Control+z');
  await expect.poll(shapeCount).toBe(before);
  await expect(page.locator('[aria-label^="Redo"]').first()).toBeEnabled();
});
