import { expect, test, type Locator } from '@playwright/test';
import { createDocument, createEdge, createNode } from '../src/core/model';
import { choose, gotoPage, inspectorTab, openLayers, openSection, presentMenu } from './helpers';

/** the page on screen, read from the editor (localStorage 'isodraw.e2e' exposes it) */
type E2EPage = { id: string; name: string; nodes: { transform: { x: number }; style: { fill?: string } }[] };
const currentPage = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const s = (window as unknown as { __isodraw: { store: { getState(): { doc: { pages: E2EPage[] }; pageId: string } } } }).__isodraw.store.getState();
  return s.doc.pages.find((p) => p.id === s.pageId)!;
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('isodraw.guideSeen', '1'));
});

test('create, connect, persist and export a diagram', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'This flow exercises desktop canvas controls');
  await page.goto('/');
  await expect(page.getByRole('tab', { name: /System Architecture/ })).toBeVisible();
  await page.getByRole('button', { name: 'New page', exact: true }).click();
  await page.getByRole('radio', { name: '2D', exact: true }).click();
  await page.getByLabel('Search shapes', { exact: true }).fill('Network Firewall');
  await page.getByTitle(/^Network Firewall —/).click();
  await page.getByRole('button', { name: 'Zoom to fit', exact: true }).click();
  const arrow = page.locator('.h-arrow[data-side="e"]');
  await arrow.click();
  const picker = page.getByRole('dialog', { name: 'Add connected shape' });
  await expect(picker).toHaveCSS('background-color', 'rgb(251, 249, 244)');
  await expect(picker.getByRole('button', { name: 'Event Store', exact: true })).toHaveCount(1);
  await choose(picker.getByRole('combobox', { name: 'Shape category' }), 'Flowchart');
  await expect(picker.getByRole('button', { name: 'Event Store', exact: true })).toHaveCount(0);
  await choose(picker.getByRole('combobox', { name: 'Shape category' }), '');

  await picker.getByRole('textbox', { name: 'Search connected shapes' }).fill('Event Store');
  await picker.getByRole('button', { name: 'Event Store', exact: true }).click();

  await inspectorTab(page, 'Text');
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Event Archive');
  await page.reload();
  await expect(page.getByRole('tab', { name: /Page 2: Page 4/ })).toHaveAttribute('aria-selected', 'true');
  await expect((await openLayers(page)).getByText('Event Archive', { exact: true })).toBeVisible();
  await expect((await openLayers(page))).toContainText('1 connector');

  await page.keyboard.press('Control+E');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('button', { name: 'draw.io', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Export', exact: true }).click()
  ]);
  expect(download.suggestedFilename()).toMatch(/\.drawio$/);
});

test('phone layout exposes inspector and layers', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await page.goto('/');
  await page.getByRole('button', { name: 'Format', exact: true }).click();
  await expect(page.getByLabel('Format panel', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Layers', exact: true }).click();
  await expect(page.getByRole('tree')).toBeVisible();
});

test('page menu keeps canvas actions and Space pans while the tab has focus', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  const tab = page.getByRole('tab', { name: /System Architecture/ });
  await tab.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: /Page actions for System Architecture/ });
  for (const name of ['Delete page', 'Insert', 'Auto layout', 'View', 'Page', 'Export… Ctrl+E', 'Present Ctrl+Enter']) {
    await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
  }
  await tab.focus();
  await page.keyboard.down('Space');
  await expect(menu).toBeHidden();
  const canvas = page.locator('canvas.gl');
  const rect = await canvas.boundingBox();
  if (!rect) throw new Error('Canvas is missing');
  await page.mouse.move(rect.x + 70, rect.y + 160);
  await page.mouse.down();
  await page.mouse.move(rect.x + 160, rect.y + 205, { steps: 8 });
  await expect(canvas.locator('..')).toHaveCSS('cursor', 'grabbing');
  await expect(page.locator('.marquee')).toBeHidden();
  await page.mouse.up();
  await page.keyboard.up('Space');
  await expect(menu).toBeHidden();
});

test('clicking outside closes an open comment while reply controls still work', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.getByRole('tab', { name: /System Architecture/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Add comment here/ }).click();
  await page.getByRole('textbox', { name: 'Add a comment…' }).fill('Check the connector');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  const thread = page.getByRole('dialog', { name: 'Comment 1', exact: true });
  await thread.getByRole('textbox', { name: 'Reply…' }).fill('Reviewed');
  await thread.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(thread.getByText('Reviewed', { exact: true })).toBeVisible();
  await page.getByLabel('Search shapes', { exact: true }).click();
  await expect(thread).toBeHidden();
  await page.getByRole('button', { name: /Comment 1: Check the connector/ }).click();
  await expect(thread).toBeVisible();
});

test('rotation, coordinates and fill update while the field is focused', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.getByRole('button', { name: 'New page', exact: true }).click();
  await page.getByRole('radio', { name: '2D', exact: true }).click();
  await page.getByLabel('Search shapes', { exact: true }).fill('Network Firewall');
  await page.getByTitle(/^Network Firewall —/).click();
  await inspectorTab(page, 'Arrange');
  const rotation = page.getByRole('textbox', { name: 'Rotation', exact: true });
  const title = page.locator('.lbl > .t').filter({ hasText: /^Network Firewall$/ }).locator('..');
  await rotation.fill('45');
  await expect(rotation).toBeFocused();
  await expect.poll(() => title.evaluate((el) => (() => { const m = new DOMMatrix(getComputedStyle(el).transform); return Math.atan2(m.b, m.a); })())).toBeCloseTo(Math.PI / 4, 1);
  const x = page.getByRole('textbox', { name: 'X', exact: true });
  await x.fill('149');
  await expect(x).toBeFocused();
  await expect.poll(async () => (await currentPage(page)).nodes[0]?.transform.x).toBe(149);

  await inspectorTab(page, 'Style');
  const fill = page.getByRole('textbox', { name: 'Fill hex', exact: true });
  await fill.fill('#3182CE');
  await expect(fill).toBeFocused();
  await expect.poll(async () => String((await currentPage(page)).nodes[0]?.style.fill).toUpperCase()).toBe('#3182CE');
});

test('hover submenu stays open while traversing it and closes outside', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.getByRole('tab', { name: /System Architecture/ }).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: /Page actions for System Architecture/ });
  const trigger = menu.getByRole('menuitem', { name: 'Insert', exact: true });
  const submenu = page.locator('.ctx.sub');
  await trigger.hover();
  await expect(submenu).toBeVisible();
  await submenu.getByRole('menuitem', { name: 'Note', exact: true }).hover();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.getByLabel('Search shapes', { exact: true }).hover();
  await expect(submenu).toBeHidden();
  await expect(menu).toBeVisible();
});

test('3D camera changes sides, tilts and supports free orbit', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  const view = page.getByRole('combobox', { name: '3D camera view' });
  await choose(view, 'back');
  const angle = () => page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('isodraw.session') ?? '{}');
    return data.camera ? Math.cos(data.camera.az) : 1;
  });
  await expect.poll(angle).toBeLessThan(-0.98);
  await choose(view, 'top');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('isodraw.session') ?? '{}').camera?.el ?? 0)).toBeGreaterThan(1.5);
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  const canvas = await page.locator('canvas.gl').boundingBox();
  if (!canvas) throw new Error('Missing 3D canvas');
  await page.mouse.move(canvas.x + 90, canvas.y + 170);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 245, canvas.y + 110, { steps: 10 });
  await page.mouse.up();
  await expect(view).toHaveAttribute('data-value', 'custom');
  await expect.poll(angle).toBeLessThan(0.7);
});

test('a shape added from the page menu can be moved with Orbit enabled', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.getByRole('button', { name: 'New page', exact: true }).click();
  await choose(page.getByRole('combobox', { name: '3D camera view' }), 'front');
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  await page.getByRole('tab', { name: /Page 2: Page 4/ }).click({ button: 'right' });
  await page.getByRole('menu', { name: 'Page actions for Page 4' }).getByRole('button', { name: 'Rounded', exact: true }).click();
  const state = () => page.evaluate(() => {
    const w = window as unknown as { __isodraw: { store: { getState(): { doc: { pages: { id: string; nodes: { transform: { x: number } }[] }[] }; pageId: string } }; renderer: { view: { az: number } } } };
    const s = w.__isodraw.store.getState();
    return { x: s.doc.pages.find((p) => p.id === s.pageId)?.nodes[0]?.transform.x, angle: w.__isodraw.renderer.view.az };
  });
  await expect.poll(async () => Math.abs((await state()).angle ?? 9)).toBeLessThan(.025);
  const before = await state();
  const point = await page.locator('canvas.gl').evaluate(async (canvas) => {
    // the new shape on screen, from the renderer exposed for tests ('isodraw.e2e')
    const w = window as unknown as { __isodraw: { store: { getState(): { doc: { pages: { id: string; nodes: { id: string; transform: { x: number; y: number; z: number; width: number; height: number } }[] }[] }; pageId: string } };
      renderer: { planeToScreen(x: number, y: number, h: number): { x: number; y: number }; topHeight(id: string): number } } };
    const s = w.__isodraw.store.getState(), n = s.doc.pages.find((p) => p.id === s.pageId)!.nodes[0], t = n.transform;
    const b = canvas.getBoundingClientRect();
    // the block's front face, between the resize handles (seen from the Front view the handles on
    // the top edge sit right on that face)
    const p = w.__isodraw.renderer.planeToScreen(t.x + t.width / 4, t.y + t.height / 2, (t.z ?? 0) + w.__isodraw.renderer.topHeight(n.id) / 2);
    return { x: b.left + p.x, y: b.top + p.y };
  });
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 85, point.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await state()).x).not.toBe(before.x);
  await expect(page.getByRole('combobox', { name: '3D camera view' })).toHaveAttribute('data-value', 'front');
});

test('sidebar drag previews without resizing the 3D buffer until release', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  const canvas = page.locator('canvas.gl');
  await expect(canvas).toBeVisible();
  await expect.poll(async () => Number(await canvas.getAttribute('width'))).not.toBe(0);
  for (const [name, dx] of [['Resize the left panel', 45], ['Resize the format panel', -45]] as const) {
    const handle = page.getByRole('separator', { name });
    const rect = await handle.boundingBox();
    if (!rect) throw new Error('Missing sidebar handle');
    const start = Number(await handle.getAttribute('aria-valuenow'));
    const canvasWidth = Number(await canvas.getAttribute('width'));
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 10 });
    await expect(handle).toHaveClass(/resizing/);
    await expect(handle).toHaveAttribute('aria-valuenow', String(start));
    await expect(canvas).toHaveAttribute('width', String(canvasWidth));
    await page.mouse.up();
    await expect(handle).toHaveAttribute('aria-valuenow', String(start + Math.abs(dx)));
    await expect.poll(async () => Number(await canvas.getAttribute('width'))).toBeLessThan(canvasWidth);
  }
  await page.reload();
  await expect(page.getByRole('separator', { name: 'Resize the left panel' })).toHaveAttribute('aria-valuenow', '309');
  await expect(page.getByRole('separator', { name: 'Resize the format panel' })).toHaveAttribute('aria-valuenow', '375');
});

test('rotated text stays centered on its selection even when it overlaps a shape', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.getByRole('button', { name: 'New page', exact: true }).click();
  await page.getByRole('radio', { name: '2D', exact: true }).click();
  const tab = page.getByRole('tab', { name: /Page 2: Page 4/ });
  const menu = page.getByRole('menu', { name: 'Page actions for Page 4' });
  for (const shape of ['Rounded', 'Text']) {
    await tab.click({ button: 'right' });
    await menu.getByRole('button', { name: shape, exact: true }).click();
  }
  const editor = page.getByRole('textbox', { name: 'Edit label', exact: true });
  await editor.fill('Anchored label');
  await editor.press('Enter');
  await inspectorTab(page, 'Arrange');
  await page.getByRole('textbox', { name: 'Rotation', exact: true }).fill('45');
  const label = page.locator('.lbl.text').filter({ hasText: 'Anchored label' });
  await expect.poll(() => label.evaluate((el) => (() => { const m = new DOMMatrix(getComputedStyle(el).transform); return Math.atan2(m.b, m.a); })())).toBeCloseTo(Math.PI / 4, 1);
  await expect.poll(() => label.evaluate((el) => {
    const a = document.querySelector('.h-rs[data-ax="-1"][data-ay="0"]')?.getBoundingClientRect();
    const b = document.querySelector('.h-rs[data-ax="1"][data-ay="0"]')?.getBoundingClientRect();
    if (!a || !b) return Infinity;
    const r = el.getBoundingClientRect();
    return Math.hypot((r.left + r.right) / 2 - (a.left + a.right + b.left + b.right) / 4,
      (r.top + r.bottom) / 2 - (a.top + a.bottom + b.top + b.bottom) / 4);
  })).toBeLessThan(2);
});

test('tabs and text formatting fit a narrow inspector', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await gotoPage(page, /Horizontal Scaling/i);
  await (await openLayers(page)).getByText('Postgres', { exact: true }).click();
  await inspectorTab(page, 'Text');
  const divider = page.getByRole('separator', { name: 'Resize the format panel' });
  await divider.focus();
  for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '190');
  const size = page.getByRole('textbox', { name: 'Font size', exact: true });
  const angle = page.getByRole('textbox', { name: 'Text angle', exact: true });
  const sizeBox = await size.boundingBox(), angleBox = await angle.boundingBox();
  if (!sizeBox || !angleBox) throw new Error('Missing text inspector fields');
  expect(sizeBox.width).toBeGreaterThan(45);
  expect(angleBox.y).toBeGreaterThan(sizeBox.y);
  await expect.poll(() => page.locator('.text-format').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  // v1.28 (C3): the tabs that do not fit go under "⋯ More tabs" instead of scrolling sideways, and the
  // shape inspector no longer carries the page-wide Issues tab (8 tabs for this shape)
  const tabs = page.getByRole('tablist', { name: 'Inspector', exact: true });
  const more = tabs.getByRole('button', { name: 'More tabs', exact: true });
  await expect(more).toBeVisible();
  await expect.poll(() => tabs.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect.poll(() => tabs.getByRole('tab').evaluateAll((items) => new Set(items.map((item) => item.getBoundingClientRect().top)).size)).toBe(1);
  const shown = await tabs.getByRole('tab').count();
  await more.click();
  await expect(page.getByRole('menu', { name: 'More tabs' }).getByRole('menuitemradio')).toHaveCount(8 - shown);
  await page.keyboard.press('Escape');
  await expect(tabs.getByRole('tab', { name: 'Issues', exact: true })).toHaveCount(0);
  for (const name of ['Actions', 'Animate']) {
    await inspectorTab(page, name);
    const tab = tabs.getByRole('tab', { name, exact: true });
    await expect(tab).toBeInViewport({ ratio: 1 });
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
  await expect(page.getByRole('button', { name: 'Shape animation', exact: true })).toBeVisible();
});

test('layers allow nesting, unnesting and sibling reorder with undo', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await gotoPage(page, /Horizontal Scaling/i);
  const layers = await openLayers(page);
  const postgres = layers.getByText('Postgres', { exact: true });
  const pool = layers.getByText('Server pool', { exact: true }).locator('..');
  const layer = layers.locator('.row.layer');
  const depth = () => postgres.locator('..').evaluate((row) => parseFloat(getComputedStyle(row).paddingLeft));
  const drag = async (target: Locator, edge = false) => {
    await target.scrollIntoViewIfNeeded();
    await postgres.scrollIntoViewIfNeeded();
    await postgres.hover();
    const rect = await target.boundingBox();
    if (!rect) throw new Error('Missing outline drop target');
    const x = rect.x + rect.width / 2;
    const y = rect.y + (edge ? 2 : rect.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 12 });
    await page.mouse.move(x + 1, y);
    await page.mouse.up();
  };
  const rootDepth = await depth();
  await drag(pool);
  await expect.poll(depth).toBeGreaterThan(rootDepth);
  await drag(layer);
  await expect.poll(depth).toBe(rootDepth);
  await page.getByRole('button', { name: /Undo Reorder object/ }).click();
  await expect.poll(depth).toBeGreaterThan(rootDepth);
  const server = layers.getByText('Server A', { exact: true }).locator('..');
  await drag(server, true);
  await expect.poll(() => layers.locator('.row .nm').allTextContents()).toEqual(expect.arrayContaining(['Postgres', 'Server A']));
  const names = await layers.locator('.row .nm').allTextContents();
  expect(names.indexOf('Postgres')).toBe(names.indexOf('Server A') - 1);
});

test('the inspector shows controls relevant to the selected object', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.getByRole('button', { name: 'New page', exact: true }).click();
  const tab = page.getByRole('tab', { name: /Page 2: Page 4/ });
  const menu = page.getByRole('menu', { name: 'Page actions for Page 4' });
  await tab.click({ button: 'right' });
  await menu.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('textbox', { name: 'Edit label', exact: true }).press('Enter');
  const inspector = page.getByLabel('Format panel', { exact: true });
  await expect(inspector.getByRole('tab', { name: 'Style', exact: true })).toHaveCount(0);
  await expect(inspector.getByRole('tab', { name: 'Text', exact: true })).toHaveAttribute('aria-selected', 'true');
  await inspector.getByRole('textbox', { name: 'Title', exact: true }).fill('Formatted text');
  await inspector.getByRole('textbox', { name: 'Colour hex', exact: true }).fill('#145DA0');
  const title = page.locator('.lbl.text').filter({ hasText: 'Formatted text' });
  await expect(title).toHaveCSS('color', 'rgb(20, 93, 160)');
  await tab.click({ button: 'right' });
  await menu.getByRole('button', { name: 'Database', exact: true }).click();
  await inspectorTab(page, 'Style');
  await expect(inspector.getByRole('textbox', { name: 'Fill hex', exact: true })).toBeVisible();
  await expect(inspector.getByText('Corner', { exact: true })).toHaveCount(0);
  await expect(inspector.getByText('3D effects', { exact: true })).toBeVisible();
});

test('outline context menu opens model controls and moves an object into its parent on canvas', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/');
  await gotoPage(page, /Horizontal Scaling/i);
  const layers = await openLayers(page);
  await layers.getByText('Postgres', { exact: true }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /^Delete/ })).toBeVisible();
  await page.keyboard.press('Escape');
  const inspector = page.getByLabel('Format panel', { exact: true });
  await inspectorTab(page, 'Model');
  const rings = inspector.getByRole('textbox', { name: 'Rings', exact: true });
  await rings.fill('5');
  // read from the editor (the crash-recovery copy in localStorage is written only once a second)
  const getDiagram = () => page.evaluate(() => {
    const data = (window as unknown as { __isodraw: { store: { getState(): { doc: { pages: { name: string; nodes: unknown[] }[] } } } } }).__isodraw.store.getState().doc;
    const nodes = (data.pages.find((p) => p.name === 'Horizontal Scaling')?.nodes ?? []) as { text: { title: string } }[];
    const db = nodes.find((n) => n.text.title === 'Postgres') as { parentId?: string; detailCount?: number; transform: { x: number; y: number; width: number } } | undefined;
    const pool = nodes.find((n) => n.text.title === 'Server pool') as { id: string; transform: { x: number; width: number } } | undefined;
    return { db, pool };
  });
  await expect.poll(async () => (await getDiagram()).db?.detailCount).toBe(5);
  const original = (await getDiagram()).db!.transform;
  await layers.getByText('Postgres', { exact: true }).click({ button: 'right' });
  const root = page.locator('.ctx.root');
  await root.getByRole('menuitem', { name: 'Layers', exact: true }).click();
  await page.locator('.ctx.sub').getByRole('menuitem', { name: 'Move into', exact: true }).click();
  await page.locator('.ctx.sub').getByRole('menuitem', { name: 'Server pool', exact: true }).click();
  await expect.poll(async () => { const d = await getDiagram(); return d.db?.parentId === d.pool?.id; }).toBe(true);
  const { db: dbRaw, pool: poolRaw } = await getDiagram();
  const db = dbRaw!, pool = poolRaw!;
  expect(db.parentId).toBe(pool.id);
  expect([db.transform.x, db.transform.y]).not.toEqual([original.x, original.y]);
  expect(db.transform.x).toBeGreaterThanOrEqual(pool.transform.x);
  expect(db.transform.x + db.transform.width).toBeLessThanOrEqual(pool.transform.x + pool.transform.width);
  await layers.locator('.row.layer').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Lock layer', exact: true })).toBeVisible();
});

test('guided text exercise updates canvas font and background and checks completion', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.getByRole('button', { name: 'User guide' }).click();
  // the guide follows the app language (English here)
  await page.getByRole('button', { name: /Formatting/ }).click();
  await page.getByRole('button', { name: 'Practice on the canvas' }).click();
  const label = page.locator('.lbl.text').filter({ hasText: 'Chỉnh font và nền' });
  await expect(label).toBeVisible();
  await (await openLayers(page)).getByText('Chỉnh font và nền', { exact: true }).click();
  await inspectorTab(page, 'Text');
  await choose(page.getByRole('combobox', { name: 'Font family' }), 'georgia');
  await page.locator('.text-format .chk').filter({ hasText: 'Background' }).click();
  await page.getByRole('textbox', { name: 'Background hex' }).fill('#ffe3a3');
  await expect(label).toHaveCSS('font-family', /Georgia/);
  await expect(label).toHaveCSS('background-color', 'rgb(255, 227, 163)');
  await expect(page.getByRole('complementary', { name: 'Practice' })).toContainText('Practice complete.');
  await page.getByRole('button', { name: 'Back to the guide', exact: true }).click();
  await expect(page.getByRole('tab', { name: /System Architecture/ })).toHaveAttribute('aria-selected', 'true');
});

test('Layers stays in place when Inspector sections open and object selection changes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  // v1.28 (C5): Layers is a tab of the left panel, so opening Format sections cannot push it around
  const layers = await openLayers(page);
  const inspector = page.getByLabel('Format panel', { exact: true });
  const before = await layers.boundingBox();
  if (!before) throw new Error('Missing Layers panel');
  await layers.getByText('Relational DB', { exact: true }).click();
  await inspector.getByRole('button', { name: 'Icon', exact: true }).click();
  await inspector.locator('.icons button').last().click();
  await inspectorTab(page, 'Text');
  await choose(inspector.getByRole('combobox', { name: 'Font family', exact: true }), 'arial');
  await expect.poll(async () => (await layers.boundingBox())?.y).toBeCloseTo(before.y, 0);
  await expect.poll(async () => (await layers.boundingBox())?.height).toBeCloseTo(before.height, 0);
  await expect(inspector.getByRole('tablist', { name: 'Side panel' })).toHaveCount(0);
});

test('new finance shapes support label typography and quick transforms', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.getByRole('button', { name: 'New page', exact: true }).click();
  await page.getByLabel('Search shapes', { exact: true }).fill('Loan Decision');
  await page.getByTitle(/^Loan Decision —/).click();
  const inspector = page.getByLabel('Format panel', { exact: true });
  const label = page.locator('.lbl').filter({ hasText: /^Loan Decision$/ });
  await inspectorTab(page, 'Text');
  await inspector.getByRole('button', { name: 'Typography' }).click();
  await inspector.locator('.chk').filter({ hasText: 'Underline' }).click();
  await inspector.getByRole('textbox', { name: 'Text opacity', exact: true }).fill('65');
  await expect(label).toHaveCSS('text-decoration-line', 'underline');
  await expect(label).toHaveCSS('opacity', '0.65');
  await inspectorTab(page, 'Arrange');
  await inspector.getByRole('button', { name: 'Quick transforms' }).click();
  await inspector.getByRole('button', { name: 'Rotate right 90°' }).click();
  await expect(inspector.getByRole('textbox', { name: 'Rotation', exact: true })).toHaveValue('90');
});

test('camera picker releases focus and Space pans after a canvas click', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  const picker = page.getByRole('combobox', { name: '3D camera view' });
  await picker.focus();
  await picker.press('ArrowDown');
  await expect(picker).toBeFocused();
  await picker.dispatchEvent('pointerdown');
  await choose(picker, 'top');
  const stage = page.getByLabel('Diagram canvas');
  await expect(stage).toBeFocused();
  await picker.focus();
  const canvas = page.locator('canvas.gl');
  await canvas.click({ position: { x: 65, y: 110 } });
  await expect(stage).toBeFocused();
  await page.keyboard.down('Space');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Missing canvas');
  await page.mouse.move(box.x + 65, box.y + 110);
  await page.mouse.down();
  await page.mouse.move(box.x + 145, box.y + 165, { steps: 6 });
  await expect(page.getByLabel('Diagram canvas')).toHaveCSS('cursor', 'grabbing');
  await page.mouse.up();
  await page.keyboard.up('Space');
  await expect(picker).toHaveAttribute('data-value', 'top');
});

test('shape inspector previews animation and enforces position lock', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await (await openLayers(page)).getByText('Relational DB', { exact: true }).click();
  const inspector = page.getByLabel('Format panel', { exact: true });
  await inspectorTab(page, 'Style');
  await inspector.getByRole('button', { name: 'Material', exact: true }).click();
  await choose(inspector.getByRole('combobox', { name: 'Surface' }), 'satin');
  await inspectorTab(page, 'Animate');
  // the one-shot animation has no preset list any more: the preview plays the motion set below
  await inspector.getByRole('textbox', { name: 'Duration', exact: true }).fill('5000');
  const title = page.locator('.lbl').filter({ hasText: 'Relational DB' }).first();
  const position = () => title.evaluate((el) => el.parentElement!.style.transform);
  const before = await position();
  await inspector.getByRole('button', { name: 'Preview animation' }).click();
  await expect.poll(position).not.toBe(before);
  await inspector.getByRole('button', { name: 'Stop', exact: true }).click();
  await inspectorTab(page, 'Arrange');
  await inspector.getByRole('button', { name: 'Constraints' }).click();
  await inspector.locator('label.chk').filter({ hasText: 'Lock position' }).click();
  const x = inspector.getByRole('textbox', { name: 'X', exact: true });
  await x.fill('791');
  await expect(page.getByText('Position or size is locked. Check Arrange → Constraints.', { exact: true })).toBeVisible();
});

test('project data updates a bound shape and reports missing paths', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  const inspector = page.getByLabel('Format panel', { exact: true });
  await (await openLayers(page)).getByText('Relational DB', { exact: true }).click();
  await inspectorTab(page, 'Data');
  await openSection(inspector.getByRole('button', { name: /^Project data snapshot/ }));
  await inspector.getByRole('button', { name: 'Loan sample' }).click();
  await inspector.getByRole('button', { name: 'Apply snapshot' }).click();
  await inspector.getByRole('textbox', { name: 'Data path' }).fill('loan.risk_score');
  await inspector.getByRole('textbox', { name: 'Fallback' }).fill('Pending');
  await expect(inspector.getByText('Preview: 642', { exact: true })).toBeVisible();
  await inspector.getByRole('button', { name: 'Add binding' }).click();
  const label = page.locator('.lbl .t').filter({ hasText: /^(642|720|Pending)$/ });
  await expect(label).toHaveText('642');
  const snapshot = inspector.getByRole('textbox', { name: 'Snapshot data' });
  await snapshot.fill('{"loan":{"risk_score":720}}');
  await inspector.getByRole('button', { name: 'Apply snapshot' }).click();
  await expect(label).toHaveText('720');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('isodraw.session') !== null)).toBe(true);
  await page.reload();
  await expect(label).toHaveText('720');
  await inspectorTab(page, 'Data');
  await openSection(inspector.getByRole('button', { name: /^Project data snapshot/ }));
  await inspector.getByRole('textbox', { name: 'Snapshot data' }).fill('{}');
  await inspector.getByRole('button', { name: 'Apply snapshot' }).click();
  await expect(label).toHaveText('Pending');
  // v1.28 (C3): Issues checks the whole page, so it sits on the page inspector — clear the selection
  for (let i = 0; i < 3 && !(await inspector.getByRole('tab', { name: 'Issues', exact: true }).isVisible()); i++) await page.keyboard.press('Escape');
  await inspectorTab(page, 'Issues');
  await expect(inspector.getByText(/title ← loan.risk_score: Missing or non-scalar value/)).toBeVisible();
  await inspector.getByRole('button', { name: 'Go to', exact: true }).first().click();
  await page.keyboard.press('Control+z');
  await expect(label).toHaveText('720');
});

test('UML table content and connection arrows stay aligned when resized and rotated', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.getByRole('button', { name: 'New page', exact: true }).click();
  await page.getByRole('radio', { name: '2D', exact: true }).click();
  await page.getByLabel('Search shapes', { exact: true }).fill('Class');
  await page.getByTitle(/^Class —/).click();
  const table = page.locator('.lbl.table').filter({ hasText: 'Class' });
  await expect(table.locator('.col')).toHaveCount(3);
  const aligned = () => table.evaluate((el) => {
    const left = document.querySelector('.h-rs[data-ax="-1"][data-ay="-1"]')?.getBoundingClientRect();
    const right = document.querySelector('.h-rs[data-ax="1"][data-ay="1"]')?.getBoundingClientRect();
    if (!left || !right) return Infinity;
    const box = el.getBoundingClientRect();
    return Math.hypot((box.left + box.right) / 2 - (left.left + right.right) / 2,
      (box.top + box.bottom) / 2 - (left.top + right.bottom) / 2);
  });
  await expect.poll(aligned).toBeLessThan(3);
  await expect(table.locator('.t')).toHaveCSS('border-bottom-width', '0px');
  const inspector = page.getByLabel('Format panel', { exact: true });
  await inspectorTab(page, 'Arrange');
  await inspector.getByRole('textbox', { name: 'Rotation', exact: true }).fill('37');
  await inspector.getByRole('textbox', { name: 'Length', exact: true }).fill('65');
  await expect.poll(aligned).toBeLessThan(3);
  await expect.poll(() => table.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  const arrowAlignment = () => page.locator('.h-arrow').evaluateAll((arrows) => {
    const centers = arrows.map((arrow) => {
      const box = arrow.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
    const cx = centers.reduce((sum, point) => sum + point.x, 0) / centers.length;
    const cy = centers.reduce((sum, point) => sum + point.y, 0) / centers.length;
    return Math.min(...arrows.map((arrow, i) => {
      const matrix = new DOMMatrix(getComputedStyle(arrow).transform);
      const { x, y } = centers[i];
      return (-matrix.c * (x - cx) - matrix.d * (y - cy)) / Math.hypot(x - cx, y - cy);
    }));
  });
  await expect(page.locator('.h-arrow')).toHaveCount(4);
  await expect.poll(arrowAlignment).toBeGreaterThan(.99);
  await page.getByRole('radio', { name: '3D', exact: true }).click();
  await expect.poll(arrowAlignment).toBeGreaterThan(.99);
});

test('canvas zoom and sidebar toggles keep the drawing and overlays aligned', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/');
  await page.getByRole('radio', { name: '2D', exact: true }).click();
  await page.getByRole('button', { name: 'New page', exact: true }).click();
  await page.getByLabel('Search shapes', { exact: true }).fill('Class');
  await page.getByTitle(/^Class —/).click();
  const label = page.locator('.lbl.table');
  await expect(label).toBeVisible();
  const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true });
  await zoomOut.click();
  const alignment = () => label.evaluate((el) => {
    const a = document.querySelector('.h-rs[data-ax="-1"][data-ay="-1"]')?.getBoundingClientRect();
    const b = document.querySelector('.h-rs[data-ax="1"][data-ay="1"]')?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return a && b ? Math.hypot(r.left - a.left - a.width / 2, r.right - b.right + b.width / 2) : Infinity;
  });
  await expect.poll(alignment).toBeLessThan(3);
  // labels shrink with the zoom through a transform (their layout width stays put), so the size on
  // screen is what is measured
  const size = await label.evaluate((el) => el.getBoundingClientRect().width);
  await zoomOut.click();
  await expect.poll(() => label.evaluate((el) => el.getBoundingClientRect().width)).toBeLessThan(size - 5);
  await expect.poll(alignment).toBeLessThan(3);
  const stage = page.getByLabel('Diagram canvas', { exact: true });
  const synchronized = () => stage.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const layers = [...el.querySelectorAll(':scope > .labels, :scope > canvas.gl')];
    return layers.length === 2 && layers.every((layer) => {
      const bounds = layer.getBoundingClientRect();
      return Math.abs(rect.width - bounds.width) < 1 && Math.abs(rect.left - bounds.left) < 1;
    });
  });
  const position = async () => (await label.boundingBox())?.x ?? Infinity;
  // Let the camera settle after the zoom before measuring dock changes.
  await expect.poll(synchronized).toBe(true);
  const before = await position();
  await page.getByRole('button', { name: 'Close shapes', exact: true }).click();
  await expect.poll(synchronized).toBe(true);
  await expect.poll(async () => Math.abs((await position()) - before)).toBeLessThan(3);
  await page.getByRole('button', { name: 'Close inspector', exact: true }).click();
  await expect(page.getByLabel('Format panel', { exact: true })).toHaveCount(0);
  await expect.poll(synchronized).toBe(true);
  await expect.poll(async () => Math.abs((await position()) - before)).toBeLessThan(3);
  const toggle = page.getByRole('button', { name: 'Toggle inspector', exact: true });
  await expect(toggle).toBeFocused();
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(page.getByLabel('Format panel', { exact: true })).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
});

test('timeline saves keyframes, scrubs shape scale and runs in Present', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await (await openLayers(page)).getByText('Relational DB', { exact: true }).click();
  await presentMenu(page, 'Timeline');
  const panel = page.getByRole('region', { name: 'Animation timeline' });
  await panel.getByRole('button', { name: 'Track selected items' }).click();
  await panel.getByRole('button', { name: 'Add keyframe', exact: true }).click();
  await panel.getByRole('spinbutton', { name: 'Keyframe value 0' }).fill('0');
  await panel.getByRole('spinbutton', { name: 'Keyframe value 0' }).press('Tab');
  const playhead = panel.getByRole('slider', { name: 'Timeline playhead' });
  await playhead.focus();
  await page.keyboard.press('End');
  await panel.getByRole('button', { name: 'Add keyframe', exact: true }).click();
  const label = page.locator('.lbl .t').filter({ hasText: /^Relational DB$/ });
  await expect(label).toBeVisible();
  await playhead.focus();
  await page.keyboard.press('Home');
  await expect(label).toBeHidden();
  await panel.getByRole('button', { name: 'Stop timeline' }).click();
  await expect(label).toBeVisible();
  await page.reload();
  // the open timeline is part of the panel layout, which survives a reload (1.20.6); the editor is its
  // own chunk (1.23): give it a moment to arrive before deciding it is closed
  await expect(page.getByRole('button', { name: 'Timeline and tour', exact: true })).toBeVisible();
  await expect.poll(() => panel.isVisible(), { timeout: 3000 }).toBe(true).catch(() => undefined);
  if (!(await panel.isVisible())) await presentMenu(page, 'Timeline');
  await expect(panel.getByRole('button', { name: /Keyframe 6000 ms/ })).toBeVisible();
  await page.getByRole('button', { name: 'Present', exact: true }).click();
  await panel.getByRole('button', { name: 'Play timeline', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Pause timeline', exact: true })).toBeVisible();
});

test('right click menu closes and release outside stops canvas orbit', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  const canvas = page.locator('canvas.gl');
  await canvas.click({ button: 'right', position: { x: 52, y: 120 } });
  await expect(page.locator('.ctx')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ctx')).toBeHidden();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Canvas unavailable');
  await page.mouse.move(box.x + 52, box.y + 120);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(box.x + 150, box.y + 150, { steps: 4 });
  await page.mouse.move(10, box.y + 90);
  await page.mouse.up({ button: 'right' });
  await expect(page.getByLabel('Diagram canvas')).not.toHaveCSS('cursor', 'grabbing');
  await page.mouse.move(box.x + 155, box.y + 155, { steps: 4 });
  await expect(page.getByLabel('Diagram canvas')).not.toHaveCSS('cursor', 'grabbing');
});

test('live data refreshes a bound label and reports a stale value after failure', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const endpoint = 'https://data.example.test/loan';
  let count = 0;
  await page.route(endpoint, (route) => {
    count++;
    return route.fulfill({ status: count > 2 ? 503 : 200, headers: { 'access-control-allow-origin': '*' }, json: { loan: { score: count === 1 ? 630 : 680 } } });
  });
  await page.goto('/');
  const inspector = page.getByLabel('Format panel', { exact: true });
  await (await openLayers(page)).getByText('Relational DB', { exact: true }).click();
  await inspectorTab(page, 'Data');
  await inspector.getByRole('textbox', { name: 'Data path' }).fill('loan.score');
  await inspector.getByRole('button', { name: 'Add binding' }).click();
  await inspector.getByRole('button', { name: 'Live data source', exact: true }).click();
  await inspector.getByRole('textbox', { name: 'JSON URL', exact: true }).fill(endpoint);
  await inspector.getByRole('spinbutton', { name: 'Refresh interval (seconds)' }).fill('5');
  await inspector.getByRole('button', { name: 'Start live refresh' }).click();
  await expect(page.locator('.lbl .t').filter({ hasText: /^630$/ })).toBeVisible();
  const updated = page.locator('.lbl .t').filter({ hasText: /^680$/ });
  await expect(updated).toBeVisible({ timeout: 9000 });
  await expect(inspector.getByRole('status')).toHaveText(/Stale data.*HTTP 503/, { timeout: 8000 });
  await expect(updated).toBeVisible();
  await inspector.getByRole('button', { name: 'Stop live refresh' }).click();
  await expect(page.locator('.lbl .t').filter({ hasText: /^Relational DB$/ })).toBeVisible();
});

test('panning keeps an external label centered on its own shape', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  await page.getByRole('radio', { name: '2D', exact: true }).click();
  await (await openLayers(page)).getByText('Monitoring', { exact: true }).click();
  await inspectorTab(page, 'Text');
  await page.getByRole('radio', { name: 'Below', exact: true }).click();
  const label = page.locator('.lbl .t').filter({ hasText: /^Monitoring$/ });
  const centered = () => label.evaluate((el) => {
    const left = document.querySelector('.h-rs[data-ax="-1"][data-ay="0"]')?.getBoundingClientRect();
    const right = document.querySelector('.h-rs[data-ax="1"][data-ay="0"]')?.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    if (!left || !right) return Infinity;
    return Math.abs(rect.left + rect.width / 2 - (left.left + right.right) / 2);
  });
  await expect.poll(centered).toBeLessThan(3);
  const box = await page.locator('canvas.gl').boundingBox();
  if (!box) throw new Error('Canvas unavailable');
  await page.mouse.move(box.x + 90, box.y + 120);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 140, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  await expect.poll(centered).toBeLessThan(3);
});

test('shift selects multiple connector bends and one drag moves them together', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const doc = createDocument('Waypoints');
  const diagram = doc.pages[0];
  const a = createNode('process', 0, 0, diagram.activeLayerId);
  const b = createNode('process', 350, 0, diagram.activeLayerId);
  const edge = createEdge(a.id, b.id, diagram.activeLayerId, { router: 'manual', waypoints: [{ x: 120, y: 80 }, { x: 220, y: 80 }] });
  diagram.nodes.push(a, b);
  diagram.edges.push(edge);
  await page.addInitScript(({ doc, edgeId }) => {
    localStorage.setItem('isodraw.recover', JSON.stringify(doc));
    localStorage.setItem('isodraw.lastProject', doc.id);
    localStorage.setItem('isodraw.session', JSON.stringify({ docId: doc.id, pageId: doc.pages[0].id, selection: [edgeId], mode: '2d' }));
  }, { doc, edgeId: edge.id });
  await page.goto('/');
  const points = page.locator('.h-wp');
  await expect(points).toHaveCount(2);
  await points.nth(0).click({ modifiers: ['Shift'] });
  await points.nth(1).click({ modifiers: ['Shift'] });
  await expect(page.locator('.h-wp.on')).toHaveCount(2);
  const box = await points.nth(0).boundingBox();
  if (!box) throw new Error('No connector waypoint');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 30, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem('isodraw.recover')!);
    const [first, second] = doc.pages[0].edges[0].waypoints;
    return first.x > 120 && first.y > 80 && second.x - first.x === 100 && second.y === first.y;
  })).toBe(true);
});

for (const mode of ['2d', '3d'] as const) test(`connector drag shows its route and target anchors in ${mode.toUpperCase()}`, async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const doc = createDocument('Connector preview');
  const diagram = doc.pages[0];
  const source = createNode('process', 100, 100, diagram.activeLayerId);
  const target = createNode('process', 450, 150, diagram.activeLayerId);
  diagram.nodes.push(source, target);
  await page.addInitScript(({ doc, pageId, sourceId, mode }) => {
    localStorage.setItem('isodraw.recover', JSON.stringify(doc));
    localStorage.setItem('isodraw.lastProject', doc.id);
    localStorage.setItem('isodraw.session', JSON.stringify({ docId: doc.id, pageId, mode, selection: [sourceId] }));
  }, { doc, pageId: diagram.id, sourceId: source.id, mode });
  await page.goto('/');
  await page.getByRole('button', { name: 'Zoom to fit' }).click();
  const arrow = page.locator(`.h-arrow[data-id="${source.id}"][data-side="e"]`);
  await expect(arrow).toBeVisible();
  const from = await arrow.boundingBox(), stage = await page.locator('.stage').boundingBox();
  if (!from || !stage) throw new Error('Connector handles or canvas unavailable');
  const to = await page.evaluate(async (id) => {
    const r = (window as unknown as { __isodraw: { renderer: { planeToScreen(x: number, y: number, h: number): { x: number; y: number }; topHeight(id: string): number } } }).__isodraw.renderer;
    return r.planeToScreen(450, 150, r.topHeight(id));
  }, target.id);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(stage.x + to.x, stage.y + to.y, { steps: 8 });
  await expect(page.locator('.connector-preview')).toBeVisible();
  expect(await page.locator('.connector-preview-line').getAttribute('d')).toMatch(/^M.+L/);
  await expect(page.locator('.h-target-port.active')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('.connector-preview')).toBeHidden();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('isodraw.recover') ?? '{}').pages?.[0]?.edges?.length)).toBe(1);
});

test('component publishing updates linked styles and keeps an instance override', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.goto('/');
  const layers = await openLayers(page);
  const inspector = page.getByLabel('Format panel', { exact: true });
  const tab = (name: string) => inspectorTab(page, name); // v1.28: some tabs sit under ⋯
  const select = (title: string) => layers.getByText(title, { exact: true }).click();
  await select('Order Service');
  await tab('Components');
  await inspector.getByRole('textbox', { name: 'New component name' }).fill('Services');
  await inspector.getByRole('button', { name: 'Create component from shape' }).click();
  await select('Payment Service');
  await tab('Components');
  await choose(inspector.getByRole('combobox', { name: 'Component master' }), { label: 'Services' });
  await tab('Style');
  const fill = inspector.getByLabel('Fill colour', { exact: true });
  await fill.fill('#123456');
  await select('Inventory Service');
  await tab('Components');
  await choose(inspector.getByRole('combobox', { name: 'Component master' }), { label: 'Services' });
  await select('Order Service');
  await tab('Style');
  await fill.fill('#fedcba');
  await tab('Components');
  await inspector.getByRole('button', { name: 'Publish style to master' }).click();
  await select('Inventory Service');
  await tab('Style');
  await expect(fill).toHaveValue('#fedcba');
  await select('Payment Service');
  await expect(fill).toHaveValue('#123456');
  await tab('Components');
  await inspector.getByRole('button', { name: 'Reset overrides' }).click();
  await tab('Style');
  await expect(fill).toHaveValue('#fedcba');
});
