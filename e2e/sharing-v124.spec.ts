/** v1.24 sharing inside the organisation against the real API (E2E_API=1, same setup as admin-v122):
 *  people and groups with view / edit / manage from the Share dialog, "Who can edit this page" on a
 *  page tab and what an editor then sees, team projects from Projects → Team, the admin's switches and
 *  sharing rules — plus the two v1.24 fixes: one checkbox style in the Admin panel, and the admin-view
 *  banner on one row. Screenshots go to test-results/v124/. */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { choose, gotoPage } from './helpers';

const ADMIN = process.env.E2E_ADMIN_EMAIL ?? 'e2e-admin@example.com';
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'E2e-admin-2026';
const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw' };
const RUN = Date.now().toString(36);
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/v124/${name}.png` });

test.skip(!process.env.E2E_API, 'needs the API server (E2E_API=1)');
test.describe.configure({ mode: 'serial' });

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
async function settle(page: Page) {
  await page.waitForTimeout(800); await page.waitForLoadState('load'); await page.waitForLoadState('networkidle').catch(() => undefined);
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
}
async function signIn(page: Page, email: string, password = PASSWORD, name = 'Person') {
  if (email === ADMIN && adminCookies.length) { await page.context().addCookies(adminCookies); await boot(page); await settle(page); return; }
  await boot(page);
  const status = await page.evaluate(async ([H, email, password, name]) => {
    const r = await fetch('/api/auth/register', { method: 'POST', headers: H, body: JSON.stringify({ email, password, name }) });
    if (r.status !== 409) return r.status;
    return (await fetch('/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ email, password }) })).status;
  }, [H, email, password, name] as const);
  expect([200, 201]).toContain(status);
  await page.reload();
  await settle(page);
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
const store = (page: Page, patch: object) => page.evaluate((p) => (window as unknown as { __isodraw: { store: { getState(): { set(p: object): void } } } }).__isodraw.store.getState().set(p), patch);
async function openAdmin(page: Page, section: string) {
  await expect(async () => {
    await page.evaluate((sec) => localStorage.setItem('isodraw.admin.section', sec), section);
    await store(page, { dialog: 'admin' });
    await expect(page.getByRole('dialog', { name: /Admin panel|Manage my groups/ })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
}
/** a complete document with two pages, as the app makes them */
const twoPages = (name: string, id = 'd') => {
  const pg = (id: string, n: string) => ({ id, name: n, layers: [{ id: 'l-' + id, name: 'Background', visible: true, locked: false }], activeLayerId: 'l-' + id, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, background: { color: '', grid: true, gridSize: 10 } });
  return { schemaVersion: 5, id, name, themeId: 'paper', pages: [pg('p1', 'Overview'), pg('p2', 'Payments')], assets: {}, libraries: [{ id: 'scratchpad', name: 'Scratchpad', items: [] }], updatedAt: Date.now() };
};
const people = { lan: `lan-${RUN}@bank.vn`, minh: `minh-${RUN}@bank.vn` };
let pid = '', groupId = '';

test('the Share dialog: add a person and a whole group, change a role, see who has access', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  for (const [who, email] of Object.entries(people)) { const p = await (await browser.newContext()).newPage(); await signIn(p, email, 'Pass-word-2026', who === 'lan' ? 'Lan' : 'Minh'); await p.close(); }
  await signIn(page, ADMIN);
  const ids = Object.fromEntries(await Promise.all(Object.entries(people).map(async ([k, email]) => [k, (await call(page, 'GET', `/api/admin/users?q=${encodeURIComponent(email)}&limit=5`)).body.users.find((u: { email: string }) => u.email === email).id] as const)));
  groupId = (await call(page, 'POST', '/api/admin/groups', { name: 'Sales ' + RUN })).body.group.id;
  expect((await call(page, 'PUT', `/api/admin/groups/${groupId}`, { members: [{ userId: ids.lan, isManager: false }, { userId: ids.minh, isManager: true }] })).status).toBe(200);
  pid = 'v124-' + RUN;
  expect((await call(page, 'POST', '/api/projects', { id: pid, name: 'Loan journey ' + RUN, data: twoPages('Loan journey ' + RUN, pid) })).status).toBe(201);
  await page.goto('/?project=' + pid); await settle(page);
  await expect(page.getByRole('button', { name: 'Loan journey ' + RUN })).toBeVisible();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByRole('menu').getByRole('button', { name: 'Share…' }).click();
  const dlg = page.getByRole('dialog', { name: /Share/ });
  await expect(dlg.getByText('Who has access')).toBeVisible();
  // a person by name: the list suggests people of my groups and every group (the rule is "anyone")
  const search = dlg.getByRole('combobox', { name: 'Add people or groups' });
  await search.fill('Lan');
  await dlg.getByRole('option', { name: new RegExp(people.lan) }).click();
  await expect(dlg.getByText(/Lan can now edit/)).toBeVisible();
  // a whole group, view only
  await choose(dlg.getByRole('combobox', { name: 'Role' }), 'view');
  await search.fill('Sales ' + RUN);
  await dlg.getByRole('option', { name: new RegExp('Sales ' + RUN) }).click();
  await expect(dlg.getByText(new RegExp(`Everyone in Sales ${RUN} can now view`))).toBeVisible();
  const list = dlg.locator('.access-list');
  await expect(list).toContainText('Sales ' + RUN);
  await expect(list).toContainText('Lan');
  await shot(page, '01-share');
  // the API agrees
  const access = (await call(page, 'GET', `/api/projects/${pid}/access`)).body;
  expect(access.members.map((m: { email: string; role: string }) => [m.email, m.role])).toEqual([[people.lan, 'edit']]);
  expect(access.groups.map((g: { name: string; role: string }) => [g.name, g.role])).toEqual([['Sales ' + RUN, 'view']]);
  // Minh manages: the group gave view, a personal grant raises it
  expect((await call(page, 'POST', `/api/projects/${pid}/members`, { email: people.minh, role: 'manage' })).body.member.role).toBe('manage');
});

test('who can edit a page: the owner picks one person on the tab menu, other editors see it read-only', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop' || !pid);
  await signIn(page, ADMIN);
  await page.goto('/?project=' + pid); await settle(page);
  // the current page's tab is always shown: go there, then its tab opens the page menu
  await gotoPage(page, /Payments/);
  await page.getByRole('tab', { name: /Payments/ }).click();
  await page.getByRole('menuitem', { name: 'Who can edit this page…' }).click();
  const dlg = page.getByRole('dialog', { name: /Who can edit “Payments”/ });
  await dlg.getByRole('radio', { name: 'Only the people and groups I choose' }).check();
  await expect(dlg.getByRole('checkbox', { name: /Minh/ })).toBeChecked(); // a manager always edits
  await expect(dlg.getByRole('checkbox', { name: /Minh/ })).toBeDisabled();
  await shot(page, '02-page-editors');
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('[data-page-tab][data-locked="some"]')).toHaveCount(1); // a lock on the tab, for the owner too
  // Lan (an editor) on that page: a note, a lock on the tab, and an edit is refused
  const lan = await (await browser.newContext()).newPage();
  await signIn(lan, people.lan, 'Pass-word-2026', 'Lan');
  await lan.goto('/?project=' + pid); await settle(lan);
  await gotoPage(lan, /Payments/);
  await expect(lan.locator('.pg-lock-note')).toContainText('View only on this page');
  await expect(lan.locator('[data-page-tab][data-locked="me"]')).toHaveCount(1);
  await shot(lan, '03-locked-for-editor');
  const ok = await lan.evaluate(() => {
    const s = (window as unknown as { __isodraw: { store: { getState(): { pageId: string; doc: { pages: { id: string }[] }; run(c: unknown): boolean } } } }).__isodraw.store.getState();
    return s.run({ label: 'Rename', apply: (d: { pages: { id: string; name: string }[] }) => ({ ...d, pages: d.pages.map((p) => (p.id === s.pageId ? { ...p, name: 'Hacked' } : p)) }) });
  });
  expect(ok).toBe(false);
  await expect(lan.getByText(/This page is locked/)).toBeVisible();
  // her own page is hers
  await gotoPage(lan, /Overview/);
  await expect(lan.locator('.pg-lock-note')).toHaveCount(0);
  // the server refuses a direct write too
  const cur = (await call(lan, 'GET', `/api/projects/${pid}`)).body;
  const data = { ...cur.data, pages: cur.data.pages.map((p: { id: string; name: string }) => (p.id === 'p2' ? { ...p, name: 'Hacked' } : p)) };
  expect((await call(lan, 'PUT', `/api/projects/${pid}`, { name: cur.name, data, baseVersion: cur.version })).status).toBe(403);
  await lan.close();
});

test('team projects: made from Projects → Team, opened at once, and the group sees it', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop' || !groupId);
  const minh = page;
  await signIn(minh, people.minh, 'Pass-word-2026', 'Minh');
  await store(minh, { dialog: 'projects' });
  const dlg = minh.getByRole('dialog', { name: 'Projects' });
  await dlg.getByRole('radio', { name: /^Team \(/ }).or(dlg.getByRole('button', { name: /^Team \(/ })).first().click();
  await dlg.getByPlaceholder('New team project name…').fill('Branch network ' + RUN);
  await dlg.getByRole('button', { name: 'Create team project' }).click();
  await expect(dlg).toBeHidden();
  await expect(minh.locator('.docbtn')).toContainText('Branch network ' + RUN); // opened at once
  const team = (await call(minh, 'GET', '/api/projects')).body.projects.find((p: { name: string }) => p.name === 'Branch network ' + RUN);
  expect([team.scope, team.groupName, team.role]).toEqual(['team', 'Sales ' + RUN, 'owner']);
  const lan = await (await browser.newContext()).newPage();
  await signIn(lan, people.lan, 'Pass-word-2026', 'Lan');
  await store(lan, { dialog: 'projects' });
  const ldlg = lan.getByRole('dialog', { name: 'Projects' });
  await ldlg.getByRole('radio', { name: /^Team \(/ }).or(ldlg.getByRole('button', { name: /^Team \(/ })).first().click();
  await expect(ldlg.getByText('Branch network ' + RUN)).toBeVisible();
  await shot(lan, '04-team-tab');
  await lan.close();
});

test('admin: the new switches and sharing rules; every checkbox is the same 17px square', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await signIn(page, ADMIN);
  await openAdmin(page, 'features');
  for (const label of ['Share with people', 'Share with groups', 'Team projects', 'Manage role', 'Page editors', 'Editors may add people']) await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.getByText('Sharing rules')).toBeVisible();
  await expect(page.getByText('Who can be added to a project')).toBeVisible();
  await shot(page, '05-admin-features');
  // the boxes: same size everywhere (they used to be 18×17, and 24×17 ovals inside form fields)
  for (const section of ['features', 'integrations', 'security', 'connectors', 'broadcast', 'appearance']) {
    await openAdmin(page, section);
    await page.waitForTimeout(400);
    const sizes = await page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>('input.pcheck')].filter((x) => x.offsetParent).map((x) => { const r = x.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}`; }));
    expect(new Set(sizes), section).toEqual(new Set(sizes.length ? ['17x17'] : []));
    await store(page, { dialog: null });
  }
});

test('the admin-view banner: icon, text and both buttons on one row', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  const lan = await (await browser.newContext()).newPage();
  await signIn(lan, people.lan, 'Pass-word-2026', 'Lan');
  const name = 'A rather long project name to make the banner wrap ' + RUN;
  expect((await call(lan, 'POST', '/api/projects', { name, data: twoPages(name) })).status).toBe(201);
  await lan.close();
  await signIn(page, ADMIN);
  await openAdmin(page, 'projects');
  await page.getByPlaceholder('Search projects by name…').fill(RUN);
  await page.getByRole('row', { name: new RegExp('A rather long project') }).getByRole('button', { name: 'Look' }).click();
  const banner = page.locator('.inspect-banner');
  await expect(banner).toContainText(name);
  await expect(banner.locator('.ib-acts .btn')).toHaveCount(2);
  await page.waitForTimeout(400); // let it settle (it fades in) before measuring
  const box = async (sel: string) => (await banner.locator(sel).boundingBox())!;
  const icon = await box('svg'), text = await box('.ib-text'), back = await box('.ib-acts .btn >> nth=0'), adminBtn = await box('.ib-acts .btn >> nth=1');
  expect(icon.x).toBeLessThan(text.x);
  expect(back.x).toBeGreaterThan(text.x + text.width - 1);
  expect(Math.abs(back.y - adminBtn.y)).toBeLessThan(2); // the two buttons side by side
  expect(icon.y).toBeLessThan(text.y + text.height);
  await shot(page, '06-admin-view-banner');
  await banner.getByRole('button', { name: 'Back to my project' }).click();
  await expect(banner).toBeHidden();
});
