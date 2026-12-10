import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('isodraw.guideSeen', '1'));
});

/** Vietnamese UI renders and the Settings toggle switches back to English. */
test('language toggle: Vietnamese ↔ English', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Dialog-driven flow');
  // only on the first load (a later reload keeps what the test chose)
  await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'vi' })); } });
  await page.goto('/');

  // core chrome is Vietnamese
  await expect(page.getByText('Đã lưu trên máy')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Trình chiếu' })).toBeVisible();
  await expect(page.getByPlaceholder(/^Tìm trong \d+ khối…$/)).toBeVisible();

  // palette commands are translated too
  await page.keyboard.press('Control+k');
  await expect(page.locator('.cp-row').first()).toContainText('Hoàn tác');
  await page.keyboard.press('Escape');

  // v1.39: switch to English from Settings → in place, no reload; the settings dialog stays open
  await page.evaluate(() => { (window as unknown as { __marker: number }).__marker = 1; });
  await page.keyboard.press('Control+k');
  await page.locator('.cp-top input').fill('Cài đặt');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Ngôn ngữ')).toBeVisible();
  await page.getByRole('radio', { name: 'English', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Present' })).toBeVisible();
  await expect(page.getByText('Language', { exact: true })).toBeVisible();
  await expect(page.getByPlaceholder(/^Search \d+ shapes…$/)).toBeVisible();
  await expect(page.locator('.lib-shapes .item span').filter({ hasText: /^Cloud$/ })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(1);
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');

  // and back to Vietnamese: shape names in the library follow too
  await page.getByRole('radio', { name: 'Tiếng Việt', exact: true }).click();
  await expect(page.getByText('Ngôn ngữ')).toBeVisible();
  await expect(page.locator('.lib-shapes .item span').filter({ hasText: /^Đám mây$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Trình chiếu' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(1);
});
