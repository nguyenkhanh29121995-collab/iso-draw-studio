import { expect, test } from '@playwright/test';
import { gotoPage, presentMenu } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.e2e', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' }));
  });
});

/** Fly-through: capture stops on two pages, play, step with the keyboard. */
test('tour stops capture pages and present mode walks them', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Keyboard-driven flow');
  await page.goto('/');
  await expect(page.getByRole('tab', { name: /System Architecture/ })).toBeVisible();

  // stop 1 on page 1, stop 2 on page 2 (v1.28: from the "▾" menu next to Present, not canvas chips)
  // each stop is in the document before the next step (on a busy machine the canvas can come a moment later)
  const stops = () => page.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { doc: { tour?: unknown[] } } } } }).__isodraw.store.getState().doc.tour?.length ?? 0);
  await presentMenu(page, 'Add a tour stop');
  await expect.poll(stops).toBe(1);
  await gotoPage(page, /Page 2/);
  await presentMenu(page, 'Add a tour stop');
  await expect.poll(stops).toBe(2);

  await presentMenu(page, 'Tour…');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.prow')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: /Export video/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Play', exact: true }).click();

  // present bar shows the tour chip at stop 1, arrow key moves to stop 2 (page switches)
  const chip = page.locator('.tour-pp');
  await expect(chip).toContainText('1/2');
  await page.keyboard.press('ArrowRight');
  await expect(chip).toContainText('2/2');
  // Present hides the page tabs: ask the editor which page is shown
  await expect.poll(() => page.evaluate(() => {
    const s = (window as unknown as { __isodraw: { store: { getState(): { doc: { pages: { id: string }[] }; pageId: string } } } }).__isodraw.store.getState();
    return s.doc.pages.findIndex((p) => p.id === s.pageId);
  })).toBe(1);

  await page.keyboard.press('Escape');
  await expect(chip).toHaveCount(0);
});
