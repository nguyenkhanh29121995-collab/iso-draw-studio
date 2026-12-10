/** v1.23 against the real API (E2E_API=1, like admin.spec.ts): the Admin panel downloads a backup as a
 *  stream the browser saves (.json.gz) and restores it by uploading the file as it is; the Vietnamese
 *  words load before the app shows anything, the Admin panel's with the panel; the timeline editor and
 *  the text importers arrive when first used. Screenshots go to test-results/v123/. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { presentMenu } from './helpers';

const ADMIN = process.env.E2E_ADMIN_EMAIL ?? 'e2e-admin@example.com';
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'E2e-admin-2026';
const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw' };
const RUN = Date.now().toString(36);
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/v123/${name}.png` });

test.skip(!process.env.E2E_API, 'needs the API server (E2E_API=1)');
test.describe.configure({ mode: 'serial' });

let adminCookies: Parameters<BrowserContext['addCookies']>[0] = [];
test.beforeAll(async ({ playwright }, info) => {
  if (!process.env.E2E_API) return;
  const api = await playwright.request.newContext({ baseURL: info.project.use.baseURL, extraHTTPHeaders: { 'X-Requested-With': 'isodraw' } });
  let r = await api.post('/api/auth/login', { data: { email: ADMIN, password: PASSWORD } });
  if (!r.ok()) r = await api.post('/api/auth/register', { data: { email: ADMIN, password: PASSWORD, name: 'E2E admin' } });
  if (r.ok()) adminCookies = (await api.storageState()).cookies;
  await api.dispose();
});

async function boot(page: Page, lang: 'en' | 'vi' = 'en') {
  await page.addInitScript((lang) => { localStorage.setItem('isodraw.guideSeen', '1'); localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: lang })); }, lang);
  if (adminCookies.length) await page.context().addCookies(adminCookies);
  await page.goto('/');
  await expect(page.getByRole('tablist', { name: lang === 'vi' ? 'Trang' : 'Pages' })).toBeVisible();
  await page.waitForLoadState('networkidle').catch(() => undefined);
}
async function call(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  for (let i = 0; ; i++) {
    try {
      return await page.evaluate(async ([H, method, path, body]) => {
        const r = await fetch(path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: r.status, body: await r.json().catch(() => null) };
      }, [H, method, path, body] as const);
    } catch (e) { if (i > 3 || !/context was destroyed|navigation/i.test(String(e))) throw e; await page.waitForLoadState('load'); }
  }
}
async function openAdmin(page: Page, section: string, title = /Admin panel|Trang quản trị/) {
  await expect(async () => {
    await page.evaluate((sec) => localStorage.setItem('isodraw.admin.section', sec), section);
    await page.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { set(p: object): void } } } }).__isodraw.store.getState().set({ dialog: 'admin' }));
    await expect(page.getByRole('dialog', { name: title })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
}
const doc = (label: string) => ({ pages: [{ id: 'pg1', name: 'Trang 1', nodes: [{ id: 'n1', type: 'server', label, x: 0, y: 0 }], edges: [] }], activePageId: 'pg1' });

test('backup: the browser saves the stream, and the same file restores (with its counts shown first)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page);
  const id = 'bk-' + RUN;
  expect((await call(page, 'POST', '/api/projects', { id, name: 'Backup ' + RUN, data: doc('before') })).status).toBe(201);
  await openAdmin(page, 'backup');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^isodraw-backup-[\d-]+\.json\.gz$/);
  const file = info.outputPath('backup.json.gz');
  await download.saveAs(file);
  const d = JSON.parse(gunzipSync(readFileSync(file)).toString());
  expect(d.counts.projects).toBe(d.projects.length);
  expect(d.projects.some((p: { id: string }) => p.id === id)).toBe(true);
  // change the project, then bring it back from the file
  const cur = await call(page, 'GET', `/api/projects/${id}`);
  expect((await call(page, 'PUT', `/api/projects/${id}`, { name: 'Changed', data: doc('after'), baseVersion: cur.body.version })).status).toBe(200);
  await page.locator('.asec input[type=file]').setInputFiles(file);
  const confirm = page.locator('.restore-confirm');
  await expect(confirm).toContainText('backup.json.gz');
  await expect(confirm).toContainText(`${d.counts.projects} projects`);
  await confirm.scrollIntoViewIfNeeded();
  await shot(page, '01-restore-confirm');
  await page.getByRole('button', { name: 'Restore now' }).click();
  await expect(page.locator('.ok-note')).toContainText(`Restored: ${d.counts.users} accounts, ${d.counts.projects} projects`, { timeout: 30_000 });
  await shot(page, '02-restored');
  expect((await call(page, 'GET', `/api/projects/${id}`)).body.name).toBe('Backup ' + RUN);
  // a file that is not a backup is refused before anything is sent
  await page.locator('.asec input[type=file]').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":"world"}') });
  await expect(page.getByRole('alert')).toContainText('not an Iso Draw Studio backup');
});

test('Vietnamese: words before the first paint, the Admin panel brings its own; nothing is asked too early', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const early: string[] = [];
  page.on('console', (m) => { if (m.text().includes('[i18n]')) early.push(m.text()); });
  await boot(page, 'vi');
  await expect(page.getByRole('button', { name: 'Trình chiếu' })).toBeVisible();
  await openAdmin(page, 'backup');
  await expect(page.getByRole('button', { name: 'Tải bản sao lưu' })).toBeVisible();
  await expect(page.getByText('Thưa dần phiên bản tự động cũ')).toHaveCount(0); // on the Limits page, not here
  await page.getByRole('navigation', { name: /Admin sections|mục quản trị/i }).getByRole('button', { name: 'Giới hạn & AI', exact: true }).click(); // v1.28: Limits and AI share one entry
  await expect(page.getByText('Thưa dần phiên bản tự động cũ')).toBeVisible();
  await shot(page, '03-vi-limits');
  expect(early).toEqual([]);
});

test('the timeline editor arrives on its own (when idle, or when opened); the import dialog still recognises text', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const loaded = new Set<string>();
  page.on('request', (r) => { const m = /\/(TimelineEditor)[^/]*\.(tsx|ts|js)/.exec(r.url()); if (m) loaded.add(m[1]); });
  await boot(page);
  await presentMenu(page, 'Timeline');
  await expect(page.locator('.timeline-body')).toBeVisible();
  expect(loaded.has('TimelineEditor')).toBe(true);
  await presentMenu(page, 'Timeline');
  await page.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { set(p: object): void } } } }).__isodraw.store.getState().set({ dialog: 'import' }));
  await page.locator('textarea').first().fill('graph TD\n  A[Web] --> B[API]\n  B --> C[(DB)]');
  await expect(page.getByText(/Detected: mermaid/i)).toBeVisible();
});
