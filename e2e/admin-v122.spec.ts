/** v1.22 Admin panel against the real API (same setup as admin.spec.ts, E2E_API=1): grouped navigation
 *  with search, the paged Users list, roles (auditor read-only), a temporary password, looking at a
 *  project, branding, integrations and messages to people. Screenshots go to test-results/v122/. */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

const ADMIN = process.env.E2E_ADMIN_EMAIL ?? 'e2e-admin@example.com';
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'E2e-admin-2026';
const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw' };
const RUN = Date.now().toString(36);
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/v122/${name}.png` });

test.skip(!process.env.E2E_API, 'needs the API server (E2E_API=1)');
test.describe.configure({ mode: 'serial' });

/** The admin signs in once and every test reuses that session: one account may try 10 sign-ins in 15 minutes.
 *  Every sign-in here also comes from one address, so the per-address limit (Security) is lifted for the run. */
let adminCookies: Parameters<BrowserContext['addCookies']>[0] = [];
test.beforeAll(async ({ playwright }, info) => {
  if (!process.env.E2E_API) return;
  const api = await playwright.request.newContext({ baseURL: info.project.use.baseURL, extraHTTPHeaders: { 'X-Requested-With': 'isodraw' } });
  let r = await api.post('/api/auth/login', { data: { email: ADMIN, password: PASSWORD } });
  if (!r.ok()) r = await api.post('/api/auth/register', { data: { email: ADMIN, password: PASSWORD, name: 'E2E admin' } });
  if (r.ok()) {
    const s = (await (await api.get('/api/admin/settings')).json()).settings;
    s.security.authRateLimitPer15m = Math.max(s.security.authRateLimitPer15m, 500);
    expect((await api.put('/api/admin/settings', { data: { settings: s } })).status()).toBe(200);
    adminCookies = (await api.storageState()).cookies;
  }
  await api.dispose();
});

async function boot(page: Page) {
  await page.addInitScript(() => { localStorage.setItem('isodraw.guideSeen', '1'); localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' })); });
  await page.goto('/');
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
}
/** sign in (or register the admin) through the API, then reload so the app knows */
async function signIn(page: Page, email: string, password: string, register = false) {
  if (email === ADMIN && adminCookies.length) await page.context().addCookies(adminCookies);
  await boot(page);
  if (email === ADMIN && adminCookies.length) {
    await page.waitForTimeout(800); await page.waitForLoadState('load'); await page.waitForLoadState('networkidle').catch(() => undefined);
    await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
    return;
  }
  const status = await page.evaluate(async ([H, email, password, register]) => {
    if (register) { const r = await fetch('/api/auth/register', { method: 'POST', headers: H, body: JSON.stringify({ email, password, name: 'E2E admin' }) }); if (r.status !== 409) return r.status; }
    return (await fetch('/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ email, password }) })).status;
  }, [H, email, password, register] as const);
  expect([200, 201]).toContain(status);
  await page.reload();
  // an account with saved preferences reloads once more to apply them
  await page.waitForTimeout(800); await page.waitForLoadState('load'); await page.waitForLoadState('networkidle').catch(() => undefined);
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
}
/** an API call from the page; if the page is reloading (preferences), wait and try again */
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
    await expect(page.getByRole('dialog', { name: /Admin panel|Manage my groups/ })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
}
const fresh = async (browser: Browser) => (await browser.newContext()).newPage();

test('navigation: grouped sections and a search that finds settings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signIn(page, ADMIN, PASSWORD, true);
  await openAdmin(page, 'overview');
  const nav = page.getByRole('navigation', { name: 'Admin sections' });
  for (const h of ['At a glance', 'People & groups', 'Content & features', 'Security & sign-in', 'Operations']) await expect(nav.getByText(h, { exact: true })).toBeVisible();
  await expect(page.getByText('Sign-ins in the last 24 hours')).toBeVisible();
  await shot(page, '01-overview');
  await nav.getByPlaceholder('Find a setting…').fill('siem');
  await expect(nav.getByRole('button', { name: /Integrations/ })).toBeVisible();
  await expect(nav.getByRole('button', { name: /Security/ })).toHaveCount(0);
  await expect(nav.getByText('Operations', { exact: true })).toHaveCount(0); // a flat list of hits while searching
  await nav.getByPlaceholder('Find a setting…').press('Enter');
  await expect(page.getByRole('heading', { name: 'Integrations' })).toBeVisible();
  await nav.getByPlaceholder('Find a setting…').fill('idle');
  await expect(nav.getByRole('button', { name: /Security/ })).toBeVisible();
});

test('users: filter chips with counts, last activity, CSV export, a temporary password', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signIn(page, ADMIN, PASSWORD, true);
  for (const n of ['lan', 'minh', 'tuan']) expect((await call(page, 'POST', '/api/admin/users', { email: `${n}-${RUN}@bank.vn`, name: `${n[0].toUpperCase() + n.slice(1)} ${RUN}`, password: 'Temp-pass-2026', invite: false, mustChangePassword: n === 'lan' })).status).toBe(201);
  const tuan = (await call(page, 'GET', `/api/admin/users?limit=5&q=tuan-${RUN}`)).body.users[0];
  await call(page, 'POST', `/api/admin/users/${tuan.id}/disable`, { disabled: true });
  await openAdmin(page, 'users');
  const chips = page.getByRole('tablist', { name: 'Show' });
  await expect(chips.getByRole('tab', { name: /Locked/ })).toContainText(/\d/);
  await page.getByPlaceholder('Search by name or email…').fill(RUN);
  await expect(page.locator('.admin-user-table tbody tr')).toHaveCount(3);
  await expect(page.locator('.admin-user-table tbody tr', { hasText: 'Lan' }).getByText('temporary password')).toBeVisible();
  await expect(page.locator('.admin-user-table tbody tr', { hasText: 'Minh' }).getByText('never signed in')).toBeVisible();
  await shot(page, '02-users');
  await chips.getByRole('tab', { name: /Locked/ }).click();
  await expect(page.locator('.admin-user-table tbody tr')).toHaveCount(1);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^users-locked-.*\.csv$/);
  // Lan signs in with the temporary password: nothing else until she picks her own
  const lan = await fresh(browser);
  await signIn(lan, `lan-${RUN}@bank.vn`, 'Temp-pass-2026');
  const dlg = lan.getByRole('dialog', { name: 'Choose your own password' });
  await expect(dlg).toBeVisible();
  await shot(lan, '03-forced-password');
  await dlg.getByLabel('Temporary password').fill('Temp-pass-2026');
  await dlg.getByLabel('New password', { exact: true }).fill('Lan-own-pass-1');
  await dlg.getByLabel('New password again').fill('Lan-own-pass-1');
  await dlg.getByRole('button', { name: 'Save and continue' }).click();
  await expect(dlg).toBeHidden();
  await lan.close();
});

test('an admin looks at someone\'s project read-only; it is never stored in their browser', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  const minh = await fresh(browser);
  await signIn(minh, `minh-${RUN}@bank.vn`, 'Temp-pass-2026');
  const doc = { name: 'Core banking ' + RUN, pages: [{ id: 'p1', name: 'Main', nodes: [], edges: [], layers: [] }] };
  expect((await call(minh, 'POST', '/api/projects', { name: doc.name, data: doc })).status).toBe(201);
  await minh.close();
  await signIn(page, ADMIN, PASSWORD, true);
  await openAdmin(page, 'projects');
  await page.getByPlaceholder('Search projects by name…').fill(RUN);
  const row = page.getByRole('row', { name: new RegExp('Core banking ' + RUN) });
  await row.getByRole('button', { name: 'Look' }).click();
  const banner = page.locator('.inspect-banner');
  await expect(banner).toContainText('Core banking ' + RUN);
  await expect(banner).toContainText(`minh-${RUN}@bank.vn`);
  await shot(page, '04-admin-look');
  await banner.getByRole('button', { name: 'Back to my project' }).click();
  await expect(banner).toBeHidden();
  const stored = await page.evaluate(async (name) => {
    const dbs = await indexedDB.databases(); const n = dbs.find((d) => /isodraw/i.test(d.name ?? ''))?.name;
    if (!n) return false;
    return await new Promise<boolean>((res) => { const r = indexedDB.open(n); r.onsuccess = () => { const db = r.result; const tx = db.transaction('projects'); const all = tx.objectStore('projects').getAll(); all.onsuccess = () => res((all.result as { data: string }[]).some((x) => x.data.includes(name))); all.onerror = () => res(false); }; r.onerror = () => res(false); });
  }, 'Core banking ' + RUN);
  expect(stored).toBe(false);
});

test('auditor: sees settings read-only, no backups, no save', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signIn(page, ADMIN, PASSWORD, true);
  const made = await call(page, 'POST', '/api/admin/users', { email: `audit-${RUN}@bank.vn`, name: 'Auditor ' + RUN, password: 'Audit-pass-2026', invite: false, role: 'auditor' });
  expect(made.status).toBe(201);
  const aud = await fresh(browser);
  await signIn(aud, `audit-${RUN}@bank.vn`, 'Audit-pass-2026');
  await openAdmin(aud, 'features');
  await expect(aud.locator('.admin-top').getByText('Auditor — read-only')).toBeVisible();
  await expect(aud.getByText('Read-only: auditors see every setting, an administrator changes them.')).toBeVisible();
  await expect(aud.locator('.ag-head input[type="checkbox"]').first()).toBeDisabled();
  const nav = aud.getByRole('navigation', { name: 'Admin sections' });
  await expect(nav.getByRole('button', { name: /Backup/ })).toHaveCount(0);
  await expect(nav.getByRole('button', { name: /Messages to people/ })).toHaveCount(0);
  await shot(aud, '05-auditor');
  await nav.getByRole('button', { name: /Audit log/ }).click();
  await expect(aud.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  await aud.close();
});

test('branding: logo, colour and sign-in note reach visitors', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signIn(page, ADMIN, PASSWORD, true);
  const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="24"><rect width="80" height="24" rx="4" fill="#1f3b8a"/><text x="8" y="17" font-size="13" fill="#fff" font-family="sans-serif">BANK</text></svg>').toString('base64');
  expect(await settings(page, `Object.assign(s.branding, { logo: ${JSON.stringify(svg)}, color: '#1f3b8a', signInNote: 'Use your bank e-mail', termsUrl: 'https://bank.vn/terms' });`)).toBe(200);
  await openAdmin(page, 'appearance');
  await expect(page.getByText('Your organisation')).toBeVisible();
  await shot(page, '06-appearance');
  const v = await fresh(browser);
  await boot(v);
  await expect(v.locator('.topbar .brand img.brand-img')).toBeVisible();
  expect(await v.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand').trim())).toBe('#1f3b8a');
  await v.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { set(p: object): void } } } }).__isodraw.store.getState().set({ dialog: 'account' }));
  const d = v.getByRole('dialog');
  await expect(d.getByText('Use your bank e-mail')).toBeVisible(); // also while creating an account
  await d.getByRole('button', { name: 'Have an account? Sign in' }).click();
  await expect(d.getByRole('heading', { name: 'Sign in' }).or(d.getByText('Sign in', { exact: true }).first())).toBeVisible();
  await expect(d.getByText('Use your bank e-mail')).toBeVisible();
  await expect(d.getByRole('link', { name: 'the terms of use' })).toHaveAttribute('href', 'https://bank.vn/terms');
  await shot(v, '07-sign-in-branded');
  await v.close();
  expect(await settings(page, `Object.assign(s.branding, { logo: '', color: '', signInNote: '', termsUrl: '' });`)).toBe(200);
});

test('integrations: a token is shown once and can be revoked; system status lists this server', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signIn(page, ADMIN, PASSWORD, true);
  await openAdmin(page, 'integrations');
  await page.getByLabel('Token name').fill('Grafana ' + RUN);
  await page.getByRole('button', { name: 'Create token' }).click();
  const box = page.locator('.ok-box').filter({ hasText: 'copy it now' });
  await expect(box.locator('input')).toHaveValue(/^idt_/);
  const token = await box.locator('input').inputValue();
  const ok = await page.evaluate(async (tk) => (await fetch('/api/admin/stats', { headers: { Authorization: 'Bearer ' + tk } })).status, token);
  expect(ok).toBe(200);
  await shot(page, '08-integrations');
  await box.getByRole('button', { name: 'Done' }).click();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('row', { name: new RegExp('Grafana ' + RUN) }).getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByRole('row', { name: new RegExp('Grafana ' + RUN) })).toContainText('revoked');
  expect(await page.evaluate(async (tk) => (await fetch('/api/admin/stats', { headers: { Authorization: 'Bearer ' + tk } })).status, token)).toBe(401);
  // v1.28 (A5): System status is a tab of the Overview entry
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Overview', exact: true }).click();
  await page.getByRole('tablist', { name: 'Overview' }).getByRole('tab', { name: 'System status' }).click();
  await expect(page.getByRole('heading', { name: /Servers/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Live rooms/ })).toBeVisible();
  await expect(page.getByText('Size on disk')).toBeVisible();
  await shot(page, '09-system');
});

test('messages to people: a group hears it in the bell', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signIn(page, ADMIN, PASSWORD, true);
  const g = await call(page, 'POST', '/api/admin/groups', { name: 'Ops ' + RUN });
  const minh = (await call(page, 'GET', `/api/admin/users?limit=5&q=minh-${RUN}`)).body.users[0];
  await call(page, 'PUT', `/api/admin/groups/${g.body.group.id}`, { members: [{ userId: minh.id }] });
  await openAdmin(page, 'broadcast');
  await page.getByLabel('To', { exact: true }).click();
  await page.getByRole('option', { name: 'A group' }).click();
  await page.getByLabel('Group', { exact: true }).click();
  await page.getByRole('option', { name: `Ops ${RUN} (1)` }).click();
  await expect(page.locator('.recips')).toHaveText('1 people');
  await page.getByLabel('Subject').fill('Upgrade tonight ' + RUN);
  await page.getByLabel('Message', { exact: true }).fill('Read-only from 22:00 to 22:30.');
  await page.getByRole('button', { name: 'Send…' }).click();
  await shot(page, '10-broadcast');
  await page.getByRole('button', { name: 'Yes, send it' }).click();
  await expect(page.getByText('Sent to 1 people in the app.')).toBeVisible();
  const m = await fresh(browser);
  await signIn(m, `minh-${RUN}@bank.vn`, 'Temp-pass-2026');
  await m.locator('.topbar .bell').click();
  await expect(m.getByRole('dialog', { name: 'Notifications' })).toContainText('Upgrade tonight ' + RUN);
  await m.close();
});

// The overview must fetch actual new samples rather than reading the five-minute admin cache.
test('overview refreshes counts without a page reload', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  test.setTimeout(60000);
  await signIn(page, ADMIN, PASSWORD, true);
  let samples = 0;
  await page.route('**/api/admin/stats', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (response.ok()) { body.stats.users = 10000 + ++samples; }
    await route.fulfill({ response, json: body });
  });
  await openAdmin(page, 'overview');
  const card = page.locator('.admin-stat').filter({ hasText: 'Accounts' });
  await expect(card).toContainText('10001');
  await expect(card).toContainText('10002', { timeout: 22000 });
  await expect(page.locator('.overview-checked')).toBeVisible();
});

// Lock/Enable must change the existing Manage form, not tear it down or reset its draft.
test('group management freezes and restores in place on local and remote lock changes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signIn(page, ADMIN, PASSWORD, true);
  const created = await call(page, 'POST', '/api/admin/groups', { name: '000-lock-check-' + RUN });
  expect(created.status).toBe(201);
  const id = created.body.group.id;
  const path = `/api/admin/groups/${id}`;
  try {
    await openAdmin(page, 'groups');
    const card = page.locator(`.au[data-admin-key="${id}"]`);
    await card.getByRole('button', { name: 'Manage', exact: true }).click();
    const name = card.getByLabel('Name', { exact: true });
    const members = card.locator('.gm-list');
    const fields = card.locator('.group-edit-fields');
    const save = card.getByRole('button', { name: 'Save group', exact: true });
    await expect(members).toHaveAttribute('aria-busy', 'false');
    await name.fill('Unsaved draft');
    await card.getByRole('button', { name: 'Lock group', exact: true }).click();
    await expect(card.getByRole('button', { name: 'Enable', exact: true })).toBeEnabled();
    await expect(name).toBeDisabled(); await expect(save).toBeDisabled();
    await expect(fields.locator('input:enabled,button:enabled')).toHaveCount(0);
    await expect(members).toHaveAttribute('aria-busy', 'false');
    expect((await call(page, 'PUT', path, { name: 'Must not save' })).status).toBe(409);
    await card.getByRole('button', { name: 'Enable', exact: true }).click();
    await expect(name).toBeEnabled(); await expect(name).toHaveValue('Unsaved draft');
    // Change via the API without invoking the local toggle; the mounted editor must follow SSE.
    expect((await call(page, 'POST', path + '/lock', { locked: true })).status).toBe(200);
    await expect(name).toBeDisabled({ timeout: 15000 });
    expect((await call(page, 'POST', path + '/lock', { locked: false })).status).toBe(200);
    await expect(name).toBeEnabled({ timeout: 15000 });
    await expect(name).toHaveValue('Unsaved draft');
    await expect(members).toHaveAttribute('aria-busy', 'false');
  } finally {
    await call(page, 'POST', path + '/lock', { locked: false });
    await call(page, 'DELETE', path);
  }
});
