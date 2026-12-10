/** v1.28 editor layout (C1–C10): one side panel at a time below 1440 px, Layers and Comments as tabs of
 *  the left panel, "Format" on the selection toolbar, the timeline and tour in the menu next to Present,
 *  page tabs that never sit under the zoom controls, the shorter translated context menu, the four-step
 *  introduction on a first visit and the empty-page card. The older specs pin the two-panel layout
 *  (playwright.config); this one runs with the defaults a new visitor gets. */
import { expect, test, type Page } from '@playwright/test';
import { openLayers, presentMenu } from './helpers';

async function boot(page: Page, settings: Record<string, unknown> = {}, firstVisit = false) {
  await page.addInitScript(([s, first]) => {
    if (!first) localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ language: 'en', ...s }));
  }, [settings, firstVisit] as const);
  await page.goto('/');
  await expect(page.getByRole('tablist', { name: /^(Pages|Trang)$/ }).getByRole('tab').first()).toBeVisible();
}
const box = async (page: Page, selector: string) => {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error('missing ' + selector);
  return b;
};

test('below 1440 px one side panel shows at a time; the selection toolbar opens Format', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.setViewportSize({ width: 1366, height: 768 });
  await boot(page);
  const left = page.getByRole('complementary', { name: 'Left panel' });
  const format = page.getByRole('complementary', { name: 'Format panel' });
  // a new visitor starts with the shape library (nothing is selected yet)
  await expect(left.getByLabel('Search shapes', { exact: true })).toBeVisible();
  await expect(format).toHaveCount(0);
  await page.getByRole('button', { name: 'Toggle inspector', exact: true }).click();
  await expect(format).toBeVisible();
  await expect(left).toHaveCount(0);
  const layers = await openLayers(page);
  await expect(format).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Layers', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // pick a shape in Layers: the floating toolbar offers the Format panel while it is closed
  await layers.getByText('API Gateway', { exact: true }).first().click();
  const toolbar = page.getByRole('toolbar', { name: 'Selection actions' });
  await expect(toolbar.getByRole('button', { name: 'Format', exact: true })).toBeVisible();
  await toolbar.getByRole('button', { name: 'Format', exact: true }).click();
  await expect(format).toBeVisible();
  await expect(left).toHaveCount(0);
  await expect(toolbar.getByRole('button', { name: 'Format', exact: true })).toHaveCount(0);
  // Settings → off: both panels stay open
  await page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const one = dialog.getByRole('checkbox', { name: 'One side panel at a time on screens narrower than 1440 px' });
  await expect(one).toBeChecked();
  await one.uncheck();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await openLayers(page);
  await expect(format).toBeVisible();
  const canvas = await box(page, '.stage'), side = await box(page, '.side'), lib = await box(page, '.lib');
  expect(lib.x + lib.width).toBeLessThanOrEqual(canvas.x + 1);
  expect(canvas.x + canvas.width).toBeLessThanOrEqual(side.x + 1);
});

test('the menu next to Present holds the timeline and tour; no floating chips on the canvas', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page, { onePanel: false });
  await expect(page.getByRole('button', { name: '+ Stop', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Timeline', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Timeline and tour', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Timeline and tour' });
  await expect(menu.getByRole('menuitem', { name: /^Present/ })).toBeVisible();
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Timeline', exact: true })).toHaveAttribute('aria-checked', 'false');
  await expect(menu.getByRole('menuitem', { name: 'Add a tour stop', exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Tour…', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Timeline and tour', exact: true })).toBeFocused();
  await presentMenu(page, 'Timeline');
  const panel = page.getByRole('region', { name: 'Animation timeline' });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Close timeline', exact: true }).click();
  await expect(panel).toHaveCount(0);
});

test('page tabs keep clear of the zoom controls; extra view buttons fold into "View options"', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page, { onePanel: false }); // 1280 px with both panels: the narrowest desktop canvas
  const tabs = await box(page, '.sbar .pages'), zoom = await box(page, '.sbar .zoomer');
  expect(tabs.x + tabs.width).toBeLessThanOrEqual(zoom.x + 1);
  const add = page.getByRole('button', { name: 'New page', exact: true });
  await expect(add).toBeInViewport({ ratio: 1 });
  const plus = await add.boundingBox();
  expect(plus!.x + plus!.width).toBeLessThanOrEqual(zoom.x + 1);
  const more = page.getByRole('button', { name: 'View options', exact: true });
  await expect(more).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zoom to selection', exact: true })).toBeHidden();
  await more.click();
  const menu = page.getByRole('menu', { name: 'View options' });
  await expect(menu.getByRole('menuitem', { name: /^Zoom to selection/ })).toBeVisible();
  await expect(menu.getByRole('menuitemcheckbox', { name: /^Grid/ })).toBeVisible();
  await page.keyboard.press('Escape');
  // with the panels closed there is room again: the buttons come back to the bar
  await page.getByRole('button', { name: 'Close shapes', exact: true }).click();
  await page.getByRole('button', { name: 'Close inspector', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Zoom to selection', exact: true })).toBeVisible();
  await expect(more).toBeHidden();
});

test('the context menu of a shape is short, starts with a quick row and is translated', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page, { onePanel: false, language: 'vi' });
  await page.getByRole('tablist', { name: 'Panel trái' }).getByRole('tab', { name: 'Layer', exact: true }).click();
  const layers = page.getByRole('region', { name: 'Layer', exact: true });
  await layers.getByText('API Gateway', { exact: true }).first().click({ button: 'right' });
  const menu = page.locator('.ctx.root');
  await expect(menu).toBeVisible();
  const quick = menu.getByRole('group', { name: 'Chỉnh sửa' });
  for (const name of ['Cắt', 'Sao chép', 'Nhân bản', 'Xoá']) await expect(quick.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /^Sửa chữ/ })).toBeVisible();
  expect(await menu.locator('button').count()).toBeLessThanOrEqual(30);
  const names = await menu.getByRole('menuitem').evaluateAll((items) => items.map((el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim()));
  const english = names.filter((n) => /^(Cut|Copy|Paste|Duplicate|Delete|Edit text|Add comment|More|Arrange|Order|Lock|Unlock|Group|Align|Link|Configure|Fill|Length|Rotation)\b/.test(n));
  expect(english).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('a first visit gets the four-step introduction; an empty page says how to start', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page, { onePanel: false }, true);
  const intro = page.getByRole('dialog', { name: 'Quick introduction' });
  await expect(intro).toBeVisible();
  await expect(intro).toContainText('Step 1 of 4');
  await intro.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(intro).toContainText('Step 2 of 4');
  await intro.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(intro).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'User guide' })).toHaveCount(0);
  await page.getByRole('button', { name: 'New page', exact: true }).click();
  const empty = page.getByRole('note', { name: 'This page is empty' });
  await expect(empty).toBeVisible();
  await expect(empty.getByRole('button', { name: /Shape library/ })).toBeVisible();
  await empty.getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(empty).toHaveCount(0);
  // the introduction comes back on request, not on every visit
  await page.reload();
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  await expect(intro).toHaveCount(0);
});
