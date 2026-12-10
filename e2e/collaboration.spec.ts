import { expect, test, type Page } from '@playwright/test';
import { inspectorTab, openLayers } from './helpers';
import { createDocument, createNode } from '../src/core/model';

/** Run an editor command inside the app (the Vite dev server serves the same module instances). */
const inApp = <T>(page: Page, fn: string, arg?: unknown) => page.evaluate(async ([body, a]) => {
  const store = await import('/src/state/store.ts' as string);
  const ops = await import('/src/core/ops.ts' as string);
  const cloud = await import('/src/state/cloud.ts' as string);
  return new Function('store', 'ops', 'cloud', 'arg', `return (${body})(store, ops, cloud, arg);`)(store, ops, cloud, a);
}, [fn, arg] as const) as Promise<T>;

test('two people edit the same diagram live: edits merge, nothing conflicts', async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== 'desktop' || !process.env.ISODRAW_COLLAB_E2E, 'Requires the development API on port 8787');
  test.setTimeout(90_000);
  const a = await browser.newContext({ baseURL });
  const b = await browser.newContext({ baseURL });
  const headers = { 'X-Requested-With': 'isodraw' };
  try {
    const suffix = Date.now();
    for (const [context, name] of [[a, 'Designer'], [b, 'Reviewer']] as const) {
      const result = await context.request.post('/api/auth/register', { headers, data: { email: `${name}${suffix}@example.test`, name, password: 'Testing-123456' } });
      expect(result.status()).toBe(201);
    }
    const doc = createDocument('Shared canvas');
    const p = doc.pages[0];
    for (let i = 0; i < 4; i++) p.nodes.push(createNode('process', i * 220, 0, p.activeLayerId, { text: { title: i ? 'Step ' + i : 'Shared step' } }));
    const saved = await a.request.post('/api/projects', { headers, data: { id: doc.id, name: doc.name, data: doc } });
    expect(saved.status()).toBe(201);
    const shared = await a.request.post(`/api/projects/${doc.id}/shares`, { headers, data: { role: 'edit' } });
    expect(shared.status()).toBe(201);
    const { token } = await shared.json();
    const pa = await a.newPage(), pb = await b.newPage();
    await Promise.all([pa, pb].map(async (page) => {
      await page.addInitScript(() => localStorage.setItem('isodraw.guideSeen', '1'));
      await page.goto('/?share=' + token);
      await expect(page.locator('.lbl .t').first()).toBeVisible();
    }));
    await expect(pa.getByRole('button', { name: '2 online' })).toBeVisible({ timeout: 15000 });

    // live cursors still work
    await pb.bringToFront();
    const box = await pb.locator('canvas.gl').boundingBox();
    if (!box) throw new Error('Canvas unavailable');
    await pb.mouse.move(box.x + 170, box.y + 180, { steps: 3 });
    await expect(pa.locator('.presence-cursors span').filter({ hasText: 'Reviewer' })).toBeVisible();

    // a UI edit reaches the other side
    await (await openLayers(pa)).getByText('Shared step', { exact: true }).click();
    await inspectorTab(pa, 'Text');
    await pa.getByRole('textbox', { name: 'Title', exact: true }).fill('Updated by Designer');
    await expect(pb.locator('.lbl .t').filter({ hasText: 'Updated by Designer' })).toBeVisible({ timeout: 12000 });

    // the case that used to end in "Someone else changed this project": both change the SAME block at once
    const ids = doc.pages[0].nodes.map((n) => n.id);
    await Promise.all([
      inApp(pa, `(store, ops, cloud, id) => { const s = store.useEditor.getState(); s.run(ops.updateNodes(s.doc.pages[0].id, [id], (n) => { n.text = { ...n.text, subtitle: 'note from Designer' }; })); }`, ids[1]),
      inApp(pb, `(store, ops, cloud, id) => { const s = store.useEditor.getState(); s.run(ops.setStyle(s.doc.pages[0].id, [id], { fill: '#ff7a00' })); }`, ids[1])
    ]);
    // and a burst of concurrent moves, adds and deletes from both
    await Promise.all([pa, pb].map((page, k) => inApp(page, `async (store, ops, cloud, k) => {
      for (let i = 0; i < 25; i++) {
        const s = store.useEditor.getState(), pg = s.doc.pages[0];
        const n = pg.nodes[(i * 7 + k) % pg.nodes.length];
        if (i % 6 === 5) s.run(ops.addNodes(pg.id, [{ ...n, id: 'k' + k + '-' + i, transform: { ...n.transform, y: 300 + i * 10 } }]));
        else s.run(ops.moveNodes(pg.id, [n.id], k ? 5 : -5, 3));
        await new Promise((r) => setTimeout(r, 15));
      }
    }`, k)));
    // two people typing in the same title at the same time, keystroke by keystroke: both keep their text
    await Promise.all([
      inApp(pa, `async (store, ops, cloud, id) => {
        for (let k = 1; k <= 5; k++) {
          const s = store.useEditor.getState();
          s.run(ops.updateNodes(s.doc.pages[0].id, [id], (n) => { n.text = { ...n.text, title: 'Core '.slice(0, k) + n.text.title.slice(k - 1) }; }, 'Edit text'));
          await new Promise((r) => setTimeout(r, 40));
        }
      }`, ids[2]),
      inApp(pb, `async (store, ops, cloud, id) => {
        for (const ch of ' (EU)') {
          const s = store.useEditor.getState();
          s.run(ops.updateNodes(s.doc.pages[0].id, [id], (n) => { n.text = { ...n.text, title: n.text.title + ch }; }, 'Edit text'));
          await new Promise((r) => setTimeout(r, 40));
        }
      }`, ids[2])
    ]);
    const state = (page: Page) => inApp<{ doc: string; sync: string }>(page, `(store, ops, cloud) => ({ doc: JSON.stringify(store.useEditor.getState().doc.pages[0].nodes.map((n) => [n.id, n.transform.x, n.transform.y, n.style.fill, n.text.title, n.text.subtitle ?? ''])), sync: cloud.useCloud.getState().sync })`);
    await expect.poll(async () => (await state(pa)).doc === (await state(pb)).doc, { timeout: 15000 }).toBe(true);
    const final = JSON.parse((await state(pa)).doc) as [string, number, number, string, string, string][];
    expect(final.find((n) => n[0] === ids[1])).toEqual(expect.arrayContaining(['#ff7a00', 'note from Designer']));
    expect(final.filter((n) => n[0].startsWith('k')).length).toBe(8); // 4 additions from each side
    expect(final.find((n) => n[0] === ids[2])![4]).toBe('Core Step 2 (EU)');
    for (const page of [pa, pb]) {
      await expect.poll(async () => (await state(page)).sync, { timeout: 10000 }).toBe('synced');
      await expect(page.getByText('Someone else changed this project')).toHaveCount(0);
    }
    // v1.15: a drag in progress is seen by the other person before the drop, and is never stored
    await inApp(pa, `(store, ops, cloud, id) => { const s = store.useEditor.getState(); s.begin('Move'); s.preview(ops.moveNodes(s.doc.pages[0].id, [id], 0, 400)); }`, ids[3]);
    const yOf = (page: Page) => inApp<number>(page, `(store, ops, cloud, id) => store.useEditor.getState().doc.pages[0].nodes.find((n) => n.id === id).transform.y`, ids[3]);
    const y0 = await yOf(pb);
    await expect.poll(() => yOf(pb), { timeout: 10000 }).toBe(y0 + 400);
    const during = await (await a.request.get(`/api/projects/${doc.id}`, { headers })).json() as { data: { pages: { nodes: { id: string; transform: { y: number } }[] }[] } };
    expect(during.data.pages[0].nodes.find((n) => n.id === ids[3])!.transform.y).toBe(y0); // not stored while dragging
    await inApp(pa, `(store) => store.useEditor.getState().commit()`);
    // a picture travels by key: uploaded once to the picture store, filled in at the other side
    const pic = await inApp<{ key: string; dataUrl: string }>(pa, `async (store, ops) => {
      const blobs = await import('/src/collab/blobs.ts');
      const c = document.createElement('canvas'); c.width = c.height = 48;
      const g = c.getContext('2d'); g.fillStyle = '#2a9d8f'; g.fillRect(0, 0, 48, 48); g.fillStyle = '#e9c46a'; g.fillRect(12, 12, 24, 24);
      const dataUrl = c.toDataURL('image/png'), key = await blobs.blobKeyOf(dataUrl);
      store.useEditor.getState().run(ops.addAsset({ id: 'a-e2e', mime: 'image/png', dataUrl, hash: 'e2e', width: 48, height: 48, blob: key }));
      return { key, dataUrl };
    }`);
    await expect.poll(() => inApp<string>(pb, `(store) => store.useEditor.getState().doc.assets['a-e2e']?.dataUrl ?? ''`), { timeout: 15000 }).toBe(pic.dataUrl);
    expect(await (await a.request.get('/api/blobs/' + pic.key)).text()).toBe(pic.dataUrl);
    await expect.poll(() => yOf(pa), { timeout: 10000 }).toBe(y0 + 400);
    await expect.poll(() => (async () => (await state(pa)).doc === (await state(pb)).doc)(), { timeout: 15000 }).toBe(true);

    // the server copy (what REST, exports and versions read) is the same document
    const server = await (await a.request.get(`/api/projects/${doc.id}`, { headers })).json() as { data: { pages: { nodes: { id: string }[] }[]; assets: Record<string, { dataUrl: string; blob?: string }> } };
    expect(server.data.pages[0].nodes.map((n) => n.id).sort()).toEqual(final.map((n) => n[0]).sort());
    expect(server.data.assets['a-e2e']).toMatchObject({ blob: pic.key, dataUrl: '' }); // the picture is stored once, by key
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
});
