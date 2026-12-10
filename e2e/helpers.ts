import { expect, type Locator, type Page } from '@playwright/test';

/** Pick an option in one of the app's dropdowns. Most of them are the custom `Select` (a button with
 *  role "combobox" that opens a listbox in a portal); a few are still native <select>s. `value` is
 *  the option's value, or `{ label }` for its visible text. */
export async function choose(select: Locator, value: string | { label: string }) {
  if (await select.evaluate((el) => el.tagName === 'SELECT')) { await select.selectOption(value); return; }
  const id = await select.getAttribute('aria-controls');
  const menu = select.page().locator(`[id="${id}"]`);
  // a first click can be spent closing something else (a label being edited on the canvas)
  for (let i = 0; i < 3 && !(await menu.isVisible()); i++) {
    if (await select.getAttribute('aria-expanded') !== 'true') await select.click();
    await menu.waitFor({ timeout: 1500 }).catch(() => undefined);
  }
  // like Playwright's selectOption(string): the value first, otherwise the visible label
  const label = typeof value === 'string' ? value : value.label;
  let option = menu.getByRole('option', { name: label, exact: true });
  if (typeof value === 'string') {
    const byValue = menu.locator(`[role="option"][data-value="${value.replace(/"/g, '\\"')}"]`);
    await menu.waitFor();
    if (await byValue.count()) option = byValue;
  }
  await option.click();
}

/** Wait until the editor is up (first page tab rendered, shortcuts registered). */
export async function ready(page: Page) {
  await expect(page.getByRole('tablist', { name: 'Pages' }).getByRole('tab').first()).toBeVisible();
}

/** Open a page by its tab name. Only the tabs that fit are shown; the others are in the "All pages" list. */
export async function gotoPage(page: Page, name: RegExp) {
  const tab = page.getByRole('tablist', { name: 'Pages' }).getByRole('tab', { name });
  if (await tab.count() && await tab.first().isVisible()) { await tab.first().click(); return; }
  await page.locator('.pg-more').click();
  await page.getByRole('menu', { name: 'All pages' }).getByRole('menuitemradio', { name }).first().click();
}

/** Open a collapsible inspector section (a click on an open one would close it). */
export async function openSection(header: Locator) {
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
}

/** v1.28: Layers is a tab of the left panel (Shapes / Layers / Comments). Open it and return the panel. */
export async function openLayers(page: Page) {
  const panel = page.getByRole('region', { name: 'Layers', exact: true });
  if (!(await panel.isVisible())) {
    const tab = page.getByRole('tablist', { name: 'Left panel' }).getByRole('tab', { name: 'Layers', exact: true });
    if (await tab.isVisible()) await tab.click();
    else await page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Layers', exact: true }).click();
  }
  await expect(panel).toBeVisible();
  return panel;
}

/** v1.28: the shape library is the first tab of the left panel. Returns its search box. */
export async function openShapes(page: Page) {
  const search = page.getByLabel('Search shapes', { exact: true });
  if (!(await search.isVisible())) {
    const tab = page.getByRole('tablist', { name: 'Left panel' }).getByRole('tab', { name: 'Shapes', exact: true });
    if (await tab.isVisible()) await tab.click();
    else await page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name: 'Shape library', exact: true }).click();
  }
  await expect(search).toBeVisible();
  return search;
}

/** v1.28: inspector tabs that do not fit the panel sit under "⋯ More tabs"; the chosen one joins the strip. */
export async function inspectorTab(page: Page, name: string) {
  const strip = page.getByRole('tablist', { name: 'Inspector', exact: true });
  const tab = strip.getByRole('tab', { name, exact: true });
  if (await tab.isVisible()) await tab.click();
  else {
    await strip.getByRole('button', { name: 'More tabs', exact: true }).click();
    await page.getByRole('menu', { name: 'More tabs' }).getByRole('menuitemradio', { name, exact: true }).click();
  }
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** v1.28: the timeline and tour controls moved from the canvas into the "▾" menu next to Present. */
export async function presentMenu(page: Page, item: string) {
  await page.getByRole('button', { name: 'Timeline and tour', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Timeline and tour' });
  await menu.getByRole('menuitem', { name: item, exact: true }).or(menu.getByRole('menuitemcheckbox', { name: item, exact: true })).click();
}
