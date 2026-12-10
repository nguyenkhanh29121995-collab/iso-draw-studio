import { expect, test } from '@playwright/test';
import { openLayers } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' }));
  });
});

/** docker-compose YAML → a laid-out page with typed service shapes. */
test('imports the docker-compose example as a new page', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Dialog-driven flow');
  await page.goto('/');
  await expect(page.getByRole('tab', { name: /System Architecture/ })).toBeVisible();

  await page.keyboard.press('Control+o');
  const dialog = page.getByRole('dialog', { name: 'Import' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'docker-compose', exact: true }).click();
  await expect(dialog.getByText(/Detected: compose/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Import as new page' }).click();

  await expect(page.getByRole('tab', { name: /docker-compose/ })).toHaveAttribute('aria-selected', 'true');
  const layers = await openLayers(page);
  await expect(layers.getByText('redis', { exact: true })).toBeVisible();
  await expect(layers.getByText('db', { exact: true })).toBeVisible();
  await expect(layers).toContainText('connector');
});

/** Kubernetes manifests → namespace container with wired Service/Deployment. */
test('imports the kubernetes example', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Dialog-driven flow');
  await page.goto('/');
  await expect(page.getByRole('tab', { name: /System Architecture/ })).toBeVisible();
  await page.keyboard.press('Control+o');
  const dialog = page.getByRole('dialog', { name: 'Import' });
  await dialog.getByRole('button', { name: 'kubernetes', exact: true }).click();
  await expect(dialog.getByText(/Detected: k8s/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Import as new page' }).click();
  const layers = await openLayers(page);
  await expect(layers.getByText('shop-svc', { exact: true })).toBeVisible();
  await expect(layers.getByText('shop-config', { exact: true })).toBeVisible();
});
