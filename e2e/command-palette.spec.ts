import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' }));
  });
});

/** Ctrl+K: insert a library shape by name and jump to a canvas element. */
test('palette inserts shapes and finds elements', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Keyboard-driven flow');
  await page.goto('/');
  await expect(page.getByRole('tab', { name: /System Architecture/ })).toBeVisible();

  // insert a shape from the 513-item library
  await page.keyboard.press('Control+k');
  const input = page.locator('.cp-top input');
  await input.fill('Message Queue');
  // the template already has a "Message Queue" block: the first row selects it, the library shape is "Insert"
  const insert = page.locator('.cp-row', { hasText: /Insert/ }).first();
  await expect(insert).toBeVisible();
  await insert.click();
  await expect(page.locator('.cp')).toHaveCount(0);
  await expect(page.locator('[aria-label^="Undo"]').first()).toBeEnabled();

  // find an existing node by name — selects it (Arrange tab appears)
  await page.keyboard.press('Control+k');
  await input.fill('API Gateway');
  await expect(page.locator('.cp-row').first()).toContainText('API Gateway');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Arrange', exact: true })).toBeVisible();
});
