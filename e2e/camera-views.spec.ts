import { expect, test } from '@playwright/test';

test('top-face labels follow the block at every camera angle and zoom', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.addInitScript(() => localStorage.setItem('isodraw.guideSeen', '1'));
  await page.goto('/');
  await page.getByRole('button', { name: 'From template', exact: true }).click();
  await page.getByRole('dialog', { name: 'New page from template' }).getByRole('button', { name: /Loan Origination Studio/ }).click();
  await page.getByRole('button', { name: 'Zoom to fit' }).click();
  const view = page.getByRole('combobox', { name: '3D camera view' });
  for (const angle of ['Isometric', 'Front', 'Right', 'Back', 'Left', 'Top']) {
    await view.click();
    await page.getByRole('option', { name: angle, exact: true }).click();
    await page.waitForTimeout(600);
    const labels = page.locator('.lbl.card:visible, .lbl.table:visible');
    await expect(labels.first()).toBeVisible();
    const bad = await labels.evaluateAll((elements) => elements.filter((el) => {
      const transform = getComputedStyle(el).transform;
      const rect = el.getBoundingClientRect();
      return transform === 'none' || !Number.isFinite(rect.x + rect.y + rect.width + rect.height)
        || rect.width < 0 || rect.height < 0;
    }).length);
    expect(bad, `${angle}: invalid projected label`).toBe(0);
    await info.attach(`${angle}.png`, { body: await page.locator('.stage').screenshot(), contentType: 'image/png' });
  }
  for (const zoom of ['Zoom out', 'Zoom in']) {
    await page.getByRole('button', { name: zoom }).click();
    await page.waitForTimeout(400);
    const matrices = await page.locator('.lbl.card:visible').evaluateAll((elements) => elements.map((el) => getComputedStyle(el).transform));
    expect(matrices.length).toBeGreaterThan(0);
    expect(matrices.every((value) => value.startsWith('matrix('))).toBe(true);
  }
});

test('architecture block titles remain constrained to their faces while orbiting', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.addInitScript(() => localStorage.setItem('isodraw.guideSeen', '1'));
  await page.goto('/');
  await page.getByRole('button', { name: 'From template', exact: true }).click();
  await page.getByRole('dialog', { name: 'New page from template' }).getByRole('button', { name: /System Architecture/ }).click();
  await page.getByRole('button', { name: 'Zoom to fit' }).click();
  const view = page.getByRole('combobox', { name: '3D camera view' });
  for (const angle of ['Isometric', 'Front', 'Right', 'Back', 'Left', 'Top']) {
    await view.click();
    await page.getByRole('option', { name: angle, exact: true }).click();
    await page.waitForTimeout(600);
    const labels = page.locator('.lbl.pos-inside:visible');
    await expect(labels.first()).toBeVisible();
    const overflow = await labels.evaluateAll((elements) => elements.filter((el) => {
      const style = getComputedStyle(el);
      return !style.transform.startsWith('matrix(') || el.getBoundingClientRect().width < 0
        || el.offsetWidth > parseFloat(style.maxWidth) + 1
        || el.offsetHeight > parseFloat(style.maxHeight) + 1;
    }).map((el) => el.textContent?.trim()));
    expect(overflow, `${angle}: title exceeded its model-space face`).toEqual([]);
    const external = page.locator('.lbl.projected-external:visible');
    const broken = await external.evaluateAll((elements) => elements.filter((el) => {
      const style = getComputedStyle(el);
      return !style.transform.startsWith('matrix(') || !Number.isFinite(el.getBoundingClientRect().width);
    }).map((el) => el.textContent?.trim()));
    expect(broken, `${angle}: an external label lost its face projection`).toEqual([]);
    await info.attach(`architecture-${angle}.png`, { body: await page.locator('.stage').screenshot(), contentType: 'image/png' });
  }
});

test('connector captions follow the 3D face orientation and remain flat in 2D', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.addInitScript(() => localStorage.setItem('isodraw.guideSeen', '1'));
  await page.goto('/');
  await page.getByRole('button', { name: 'From template', exact: true }).click();
  await page.getByRole('dialog', { name: 'New page from template' }).getByRole('button', { name: /System Architecture/ }).click();
  await page.getByRole('button', { name: 'Zoom to fit' }).click();
  const view = page.getByRole('combobox', { name: '3D camera view' });
  for (const angle of ['Isometric', 'Front', 'Right', 'Back', 'Left', 'Top']) {
    await view.click();
    await page.getByRole('option', { name: angle, exact: true }).click();
    await page.waitForTimeout(600);
    const labels = page.locator('.elbl:visible');
    await expect(labels.first()).toBeVisible();
    const transforms = await labels.evaluateAll((elements) => elements.map((el) => getComputedStyle(el).transform));
    expect(transforms.every((matrix) => matrix.startsWith('matrix(') && !matrix.includes('NaN')), angle).toBe(true);
  }
  await page.getByRole('radio', { name: '2D', exact: true }).click();
  await expect(page.locator('.elbl:visible').first()).toHaveCSS('transform', 'none');
});
