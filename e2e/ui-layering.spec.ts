/** v1.36: states that only show up on hover or when one thing sits over another — the kind of bug a
 *  static screenshot misses. */
import { expect, test, type Page } from '@playwright/test';
import { ready } from './helpers';

type Store = { getState(): { set(p: object): void } };
const store = (page: Page, patch: object) => page.evaluate((p) => (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState().set(p), patch);

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop layout');
  await page.goto('/');
  await ready(page);
  await page.getByRole('button', { name: 'Skip' }).click({ timeout: 3000 }).catch(() => undefined);
});

test('a hovered admin row is one colour, the sticky Actions cell included', async ({ page }) => {
  // the admin tables' real classes, so the real stylesheet applies (no server needed)
  await page.evaluate(() => {
    const host = document.createElement('div');
    host.className = 'admin-page'; host.style.cssText = 'position:fixed;inset:0;z-index:1000;background:var(--panel)';
    host.innerHTML = '<div class="atable-wrap"><table class="atable admin-user-table"><thead><tr><th>A</th><th>B</th></tr></thead>'
      + '<tbody><tr id="probe-row"><td id="probe-cell">Guest</td><td id="probe-sticky" class="sticky-acts c-act">Manage</td></tr></tbody></table></div>';
    document.body.append(host);
  });
  await page.locator('#probe-cell').hover();
  const [plain, sticky] = await page.evaluate(() => {
    // the colour actually painted: let a canvas paint the page's background, then the cell's over it
    // (computed colours come as rgb(), rgba() or color(srgb …) — the canvas understands them all)
    const base = getComputedStyle(document.querySelector('.admin-page')!).backgroundColor;
    const paint = (el: Element) => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.fillStyle = base; ctx.fillRect(0, 0, 1, 1);
      ctx.fillStyle = getComputedStyle(el).backgroundColor; ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    return [paint(document.getElementById('probe-cell')!), paint(document.getElementById('probe-sticky')!)];
  });
  for (let i = 0; i < 3; i++) expect(Math.abs(plain[i] - sticky[i]), `channel ${i}: ${plain} vs ${sticky}`).toBeLessThanOrEqual(2);
});

test('the simulation panel sits over the selection handles', async ({ page }) => {
  await store(page, { simOpen: true });
  const dock = page.locator('.sim-dock .sim-panel');
  await expect(dock).toBeVisible();
  // a handle exactly under the middle of the panel: the panel must be what the pointer reaches
  const on = await page.evaluate(() => {
    const panel = document.querySelector('.sim-dock .sim-panel')!.getBoundingClientRect();
    const layer = document.querySelector('.stage .handles')!;
    const h = document.createElement('div');
    const x = panel.x + panel.width / 2, y = panel.y + panel.height / 2, box = layer.getBoundingClientRect();
    h.style.cssText = `position:absolute;left:${x - box.x - 6}px;top:${y - box.y - 6}px;width:12px;height:12px;pointer-events:auto;background:red`;
    layer.append(h);
    const hit = document.elementFromPoint(x, y);
    h.remove();
    return !!hit?.closest('.sim-dock');
  });
  expect(on).toBe(true);
});

test('both motion tabs keep the dock menu and the close button', async ({ page }) => {
  await store(page, { simOpen: true });
  const tabs = page.getByRole('tablist', { name: 'Simulation and timeline' }).first();
  await expect(tabs).toBeVisible();
  for (const tab of ['Timeline', 'Simulation', 'Timeline']) {
    await tabs.getByRole('tab', { name: tab }).click();
    await expect(page.getByRole('button', { name: 'Dock the panel' })).toBeVisible();
    await expect(page.getByRole('button', { name: tab === 'Timeline' ? 'Close timeline' : 'Close simulation' })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Close timeline' }).click();
  await expect(page.getByRole('tablist', { name: 'Simulation and timeline' })).toHaveCount(0);
});
