/** Admin panel and sign-in flows against a real API server (CI job "E2E with the API": PostgreSQL,
 *  Redis and `server/` running on :8787 behind the dev proxy). Skipped when E2E_API is not set.
 *  The server must list E2E_ADMIN_EMAIL (default e2e-admin@example.com) in ADMIN_EMAILS. */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const ADMIN = process.env.E2E_ADMIN_EMAIL ?? 'e2e-admin@example.com';
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'E2e-admin-2026';
const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw' };

test.skip(!process.env.E2E_API, 'needs the API server (E2E_API=1)');
test.describe.configure({ mode: 'serial' });

/** sign the admin in once; the tests reuse the session (one account may try 10 sign-ins in 15 minutes) */
let adminCookies: Parameters<BrowserContext['addCookies']>[0] = [];
test.beforeAll(async ({ playwright }, info) => {
  if (!process.env.E2E_API) return;
  const api = await playwright.request.newContext({ baseURL: info.project.use.baseURL, extraHTTPHeaders: { 'X-Requested-With': 'isodraw' } });
  let r = await api.post('/api/auth/login', { data: { email: ADMIN, password: PASSWORD } });
  if (!r.ok()) r = await api.post('/api/auth/register', { data: { email: ADMIN, password: PASSWORD, name: 'E2E admin' } });
  if (r.ok()) adminCookies = (await api.storageState()).cookies;
  await api.dispose();
});

async function signInAdmin(page: Page) {
  await page.addInitScript(() => { localStorage.setItem('isodraw.guideSeen', '1'); localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' })); });
  if (adminCookies.length) await page.context().addCookies(adminCookies);
  await page.goto('/');
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  if (adminCookies.length) { await page.waitForLoadState('networkidle').catch(() => undefined); return; }
  const status = await page.evaluate(async ([H, email, password]) => {
    const r = await fetch('/api/auth/register', { method: 'POST', headers: H, body: JSON.stringify({ email, password, name: 'E2E admin' }) });
    if (r.status !== 409) return r.status;
    return (await fetch('/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ email, password }) })).status;
  }, [H, ADMIN, PASSWORD] as const);
  expect([200, 201]).toContain(status);
  await page.reload();
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  // a new browser for this account restores its saved work state with one more reload — let that settle
  await page.waitForLoadState('networkidle').catch(() => undefined);
}
/** change saved settings through the API (what the panel's Save does) */
async function settings(page: Page, fn: string) {
  return page.evaluate(async ([H, fn]) => {
    const s = (await (await fetch('/api/admin/settings', { headers: H })).json()).settings;
    new Function('s', fn)(s);
    return (await fetch('/api/admin/settings', { method: 'PUT', headers: H, body: JSON.stringify({ settings: s }) })).status;
  }, [H, fn] as const);
}
async function openAdmin(page: Page, section: string) {
  await expect(async () => {
    await page.evaluate((sec) => localStorage.setItem('isodraw.admin.section', sec), section);
    await page.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { set(p: object): void } } } }).__isodraw.store.getState().set({ dialog: 'admin' }));
    await expect(page.getByRole('dialog', { name: 'Admin panel' })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
}

test('sign-in connectors: a provider without keys explains itself, LDAP adds a tab to the sign-in dialog', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signInAdmin(page);
  expect(await settings(page, `s.oauth.google = { enabled: true, clientId: '', clientSecret: '' }; s.ldap = { ...s.ldap, enabled: true, name: 'Bank AD', url: 'ldap://127.0.0.1:1', baseDn: 'dc=bank,dc=vn' };`)).toBe(200);
  await openAdmin(page, 'connectors');
  const google = page.locator('#conn-google');
  await expect(google.getByText('Not set up yet')).toBeVisible();
  await expect(google.locator('.conn-warn')).toContainText('Client ID and a Client secret');
  // a visitor sees the directory tab, and no Google button (it has no keys)
  const visitor = await (await browser.newContext()).newPage();
  await visitor.addInitScript(() => { localStorage.setItem('isodraw.guideSeen', '1'); localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' })); });
  await visitor.goto('/');
  await expect(visitor.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  await visitor.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { set(p: object): void } } } }).__isodraw.store.getState().set({ dialog: 'account' }));
  const dialog = visitor.getByRole('dialog');
  // a guest gets "Create account" first; the directory tab belongs to signing in
  await dialog.getByRole('button', { name: 'Have an account? Sign in' }).click();
  await expect(dialog.getByRole('tab', { name: 'Bank AD' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Google/ })).toHaveCount(0);
  // a wrong directory answer is explained, not a raw error
  await dialog.getByRole('tab', { name: 'Bank AD' }).click();
  await dialog.locator('input').first().fill('lan');
  await dialog.locator('input[type="password"]').fill('whatever');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await expect(dialog.locator('.err')).toBeVisible();
  expect(await settings(page, `s.ldap.enabled = false; s.oauth.google.enabled = true;`)).toBe(200);
  await visitor.context().close();
});

test('password rules from Security show in the sign-up form and are enforced', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signInAdmin(page);
  expect(await settings(page, `s.security.password = { minLength: 12, mixedCase: true, digit: true, symbol: true };`)).toBe(200);
  const visitor = await (await browser.newContext()).newPage();
  await visitor.addInitScript(() => { localStorage.setItem('isodraw.guideSeen', '1'); localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' })); });
  await visitor.goto('/');
  await expect(visitor.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  await visitor.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { set(p: object): void } } } }).__isodraw.store.getState().set({ dialog: 'account' }));
  const dialog = visitor.getByRole('dialog');
  await expect(dialog).toContainText('At least 12 characters, with upper- and lower-case letters, a number, a symbol.');
  const r = await visitor.evaluate(async (H) => (await fetch('/api/auth/register', { method: 'POST', headers: H, body: JSON.stringify({ email: `weak${Date.now()}@example.com`, password: 'weakpass1' }) })).json(), H);
  expect(r.error).toMatch(/at least 12/);
  expect(await settings(page, `s.security.password = { minLength: 8, mixedCase: false, digit: true, symbol: false };`)).toBe(200);
  await visitor.context().close();
});

test('quick maintenance freezes a visitor’s screen at once and releases it', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signInAdmin(page);
  const visitor = await (await browser.newContext()).newPage();
  await visitor.addInitScript(() => { localStorage.setItem('isodraw.guideSeen', '1'); localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' })); });
  await visitor.goto('/');
  await expect(visitor.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  await openAdmin(page, 'users');
  await page.locator('.maint-quick > .btn').click();
  await page.locator('.maint-pop input').fill('Upgrading the database');
  await page.locator('.maint-pop .btn.primary').click();
  // realtime: the visitor's tab freezes without a reload
  await expect(visitor.locator('.app.frozen')).toBeVisible({ timeout: 15_000 });
  await expect(visitor.getByText('Upgrading the database')).toBeVisible();
  const before = await visitor.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { dialog: unknown; doc: { pages: unknown[] } } } } }).__isodraw.store.getState().doc.pages.length);
  await visitor.locator('[aria-label="New page"]').click({ force: true });
  await visitor.keyboard.press('Control+k');
  await expect(visitor.locator('.cp')).toHaveCount(0);
  expect(await visitor.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { doc: { pages: unknown[] } } } } }).__isodraw.store.getState().doc.pages.length)).toBe(before);
  // Sign in is locked too; admins sign in at /?signin, which opens the dialog
  await visitor.locator('.acct-b').click({ force: true });
  await expect(visitor.getByRole('dialog')).toHaveCount(0);
  await visitor.goto('/?signin');
  await expect(visitor.getByRole('dialog')).toBeVisible();
  await expect(visitor.locator('.app.frozen')).toBeVisible();
  await page.locator('.maint-quick > .btn').click();
  await page.locator('.maint-pop .btn.primary').click();
  await expect(visitor.locator('.app.frozen')).toHaveCount(0, { timeout: 15_000 });
  await visitor.context().close();
});

test('locking a person signs their open tab out in real time', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signInAdmin(page);
  const person = await (await browser.newContext()).newPage();
  await person.addInitScript(() => { localStorage.setItem('isodraw.guideSeen', '1'); localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' })); });
  await person.goto('/');
  await expect(person.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  const email = `locked${Date.now()}@example.com`;
  const id = await person.evaluate(async ([H, email]) => (await (await fetch('/api/auth/register', { method: 'POST', headers: H, body: JSON.stringify({ email, password: 'Locked-2026', name: 'Locked' }) })).json()).user.id, [H, email] as const);
  await person.reload();
  await expect(person.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  await page.waitForTimeout(1500); // the event stream of the reloaded tab is open
  const reloaded = person.waitForEvent('framenavigated', { timeout: 15_000 });
  expect(await page.evaluate(async ([H, id]) => (await fetch(`/api/admin/users/${id}/disable`, { method: 'POST', headers: H, body: JSON.stringify({ disabled: true }) })).status, [H, id] as const)).toBe(200);
  await reloaded;
  await expect(person.getByText('Your account was locked by an administrator')).toBeVisible({ timeout: 10_000 });
  await person.context().close();
});

test('audit date range supports exact seconds and dismisses one popup per Escape', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signInAdmin(page);
  await openAdmin(page, 'audit');
  const from = page.getByRole('button', { name: 'From', exact: true });
  await from.click();
  const picker = page.locator('.datef-pop');
  await expect(picker).toBeVisible();
  for (const [label, value] of [['Hour', '13'], ['Minute', '17'], ['Second', '43']]) {
    await picker.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: value, exact: true }).click();
  }
  await picker.getByRole('button', { name: 'Done' }).click();
  await expect(from).toContainText('13:17:43');
  await from.click();
  await picker.getByRole('combobox', { name: 'Second' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.paper-select-menu')).toHaveCount(0);
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Admin panel' })).toBeVisible();
});
