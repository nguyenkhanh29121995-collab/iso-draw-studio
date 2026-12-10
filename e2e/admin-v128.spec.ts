/** v1.28 Admin panel (A1–A8) against the real API (E2E_API=1, like admin-v122.spec.ts): closing with
 *  unsaved changes asks first, locking an account asks first, the overview numbers open the list behind
 *  them, the Users list starts on registered accounts, and the navigation has 12 entries with sub-tabs. */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const ADMIN = process.env.E2E_ADMIN_EMAIL ?? 'e2e-admin@example.com';
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'E2e-admin-2026';
const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw' };
const RUN = Date.now().toString(36);

test.skip(!process.env.E2E_API, 'needs the API server (E2E_API=1)');
test.describe.configure({ mode: 'serial' });

let adminCookies: Parameters<BrowserContext['addCookies']>[0] = [];
test.beforeAll(async ({ playwright }, info) => {
  if (!process.env.E2E_API) return;
  const api = await playwright.request.newContext({ baseURL: info.project.use.baseURL, extraHTTPHeaders: { 'X-Requested-With': 'isodraw' } });
  let r = await api.post('/api/auth/login', { data: { email: ADMIN, password: PASSWORD } });
  if (!r.ok()) r = await api.post('/api/auth/register', { data: { email: ADMIN, password: PASSWORD, name: 'E2E admin' } });
  expect(r.ok()).toBe(true);
  const s = (await (await api.get('/api/admin/settings')).json()).settings;
  s.security.authRateLimitPer15m = Math.max(s.security.authRateLimitPer15m, 500);
  expect((await api.put('/api/admin/settings', { data: { settings: s } })).status()).toBe(200);
  adminCookies = (await api.storageState()).cookies;
  await api.dispose();
});

async function signIn(page: Page) {
  await page.context().addCookies(adminCookies);
  await page.addInitScript(() => { localStorage.setItem('isodraw.guideSeen', '1'); localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' })); });
  await page.goto('/');
  await page.waitForTimeout(800); await page.waitForLoadState('load'); await page.waitForLoadState('networkidle').catch(() => undefined);
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
}
async function call(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  for (let i = 0; ; i++) {
    try {
      return await page.evaluate(async ([H, method, path, body]) => {
        const r = await fetch(path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: r.status, body: await r.json().catch(() => null) };
      }, [H, method, path, body] as const);
    } catch (e) {
      if (i > 3 || !/context was destroyed|navigation/i.test(String(e))) throw e;
      await page.waitForLoadState('load'); await page.waitForTimeout(500);
    }
  }
}
async function openAdmin(page: Page, section: string) {
  await expect(async () => {
    await page.evaluate((sec) => localStorage.setItem('isodraw.admin.section', sec), section);
    await page.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { set(p: object): void } } } }).__isodraw.store.getState().set({ dialog: 'admin' }));
    await expect(page.getByRole('dialog', { name: /Admin panel/ })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
  return page.getByRole('dialog', { name: /Admin panel/ });
}

test('closing with unsaved changes asks first: keep editing, or discard', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signIn(page);
  const admin = await openAdmin(page, 'limits');
  const field = admin.locator('.admin-content input[type="number"]').first();
  const before = await field.inputValue();
  const changed = String(Number(before || '0') + 7);
  await field.fill(changed);
  await expect(admin.locator('.admin-nav .nav-dirty').first()).toBeVisible(); // the section shows a dot
  await admin.locator('.admin-top').getByRole('button', { name: 'Close', exact: true }).click();
  const ask = page.getByRole('alertdialog', { name: 'Save your changes?' });
  await expect(ask).toBeVisible();
  for (const name of ['Save and close', 'Discard changes', 'Keep editing']) await expect(ask.getByRole('button', { name, exact: true })).toBeVisible();
  await ask.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect(admin).toBeVisible();
  await expect(field).toHaveValue(changed);
  // Escape asks too (the first press may only leave the text field)
  for (let i = 0; i < 3 && !(await ask.isVisible()); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(admin).toHaveCount(0);
  const again = await openAdmin(page, 'limits');
  await expect(again.locator('.admin-content input[type="number"]').first()).toHaveValue(before);
});

test('locking an account asks first; Cancel keeps it unlocked', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signIn(page);
  const email = `lock-${RUN}@bank.vn`, name = `Lock ${RUN}`;
  expect((await call(page, 'POST', '/api/admin/users', { email, name, password: 'Temp-pass-2026', invite: false })).status).toBe(201);
  const admin = await openAdmin(page, 'users');
  await admin.getByPlaceholder('Search by name or email…').fill(RUN);
  const row = admin.locator('.admin-user-table tbody tr', { hasText: name });
  await expect(row).toHaveCount(1);
  const more = row.getByRole('button', { name: `More actions for ${name}` });
  await more.click();
  await page.getByRole('menu', { name: `More actions for ${name}` }).getByRole('menuitem', { name: 'Lock', exact: true }).click();
  const ask = page.getByRole('alertdialog', { name: `Lock ${name}?` });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(ask).toHaveCount(0);
  const user = async () => (await call(page, 'GET', `/api/admin/users?limit=5&q=lock-${RUN}`)).body.users[0];
  expect((await user()).disabled).toBeFalsy();
  await more.click();
  await page.getByRole('menu', { name: `More actions for ${name}` }).getByRole('menuitem', { name: 'Lock', exact: true }).click();
  await ask.getByRole('button', { name: 'Lock account', exact: true }).click();
  await expect.poll(async () => !!(await user()).disabled).toBe(true);
});

test('overview numbers open their lists; Users starts on accounts and guests have their own chip', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  // a visitor who never signs in is a guest account
  const visitor = await (await browser.newContext()).newPage();
  await visitor.addInitScript(() => { localStorage.setItem('isodraw.guideSeen', '1'); localStorage.setItem('isodraw.settings', JSON.stringify({ language: 'en' })); });
  await visitor.goto('/');
  await expect(visitor.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  await visitor.close();
  await signIn(page);
  const admin = await openAdmin(page, 'overview');
  const nav = admin.getByRole('navigation', { name: 'Admin sections' });
  // A5: 12 entries in five groups (sub-sections are tabs inside an entry)
  await expect(nav.locator('.nav-cat > button')).toHaveCount(12);
  for (const h of ['At a glance', 'People & groups', 'Content & features', 'Security & sign-in', 'Operations']) await expect(nav.getByText(h, { exact: true })).toBeVisible();
  await expect(admin.getByRole('region', { name: 'Needs attention' })).toBeVisible();
  await admin.locator('.admin-stats').getByRole('button', { name: /Guests/ }).click();
  const chips = admin.getByRole('tablist', { name: 'Show' });
  await expect(chips.getByRole('tab', { name: /^Guests/ })).toHaveAttribute('aria-selected', 'true');
  await expect(admin.locator('.admin-user-table tbody tr').first()).toBeVisible();
  // the Accounts number opens the list of registered people (no guest rows)
  await nav.getByRole('button', { name: 'Overview', exact: true }).click();
  await admin.locator('.admin-stats').getByRole('button', { name: /Accounts/ }).click();
  await expect(chips.getByRole('tab', { name: /^Accounts/ })).toHaveAttribute('aria-selected', 'true');
  const all = (await call(page, 'GET', '/api/admin/users?limit=1&status=all')).body.counts;
  expect(all.guests).toBeGreaterThan(0);
  expect(all.accounts).toBe(all.all - all.guests);
});
