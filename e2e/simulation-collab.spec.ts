/** v1.31: two people edit one step simulation live. Steps are id-keyed in the shared document, so
 *  edits to different steps — or different parts of one step — made at the same moment both stay;
 *  typing in the step form reaches the other person; previewing is private and changes nothing. */
import { expect, test, type Page } from '@playwright/test';
import { createDocument, createNode } from '../src/core/model';
import type { Simulation } from '../src/core/simulation';

/** Run code inside the app (the Vite dev server serves the same module instances). */
const inApp = <T>(page: Page, fn: string, arg?: unknown) => page.evaluate(async ([body, a]) => {
  const store = await import('/src/state/store.ts' as string);
  const sim = await import('/src/state/sim.ts' as string);
  return new Function('store', 'sim', 'arg', `return (${body})(store, sim, arg);`)(store, sim, a);
}, [fn, arg] as const) as Promise<T>;

const steps = (page: Page) => inApp<{ id: string; title: string; durationMs: number; explanation?: string }[]>(page,
  `(store) => (store.useEditor.getState().doc.pages[0].simulation?.steps ?? []).map((s) => ({ id: s.id, title: s.title, durationMs: s.durationMs, explanation: s.explanation }))`);

test('two people edit one simulation at the same time and both keep their work', async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== 'desktop' || !process.env.ISODRAW_COLLAB_E2E, 'Requires the development API on port 8787');
  test.setTimeout(120_000);
  const a = await browser.newContext({ baseURL });
  const b = await browser.newContext({ baseURL });
  const headers = { 'X-Requested-With': 'isodraw' };
  try {
    const suffix = Date.now();
    for (const [context, name] of [[a, 'Author'], [b, 'Editor']] as const) {
      const result = await context.request.post('/api/auth/register', { headers, data: { email: `sim-${name}${suffix}@example.test`, name, password: 'Testing-123456' } });
      expect(result.status()).toBe(201);
    }
    const doc = createDocument('Shared simulation');
    const p = doc.pages[0];
    const n1 = createNode('server', 0, 0, p.activeLayerId, { text: { title: 'Web' } });
    p.nodes.push(n1);
    const simulation: Simulation = {
      version: 1, autoAdvance: true, loop: false,
      steps: ['s1', 's2', 's3'].map((id, i) => ({ id, title: `Step ${i + 1}`, durationMs: 4000, changes: [{ id: 'c' + i, targetId: n1.id, prop: 'meter', value: 20 * (i + 1) }] })),
    };
    p.simulation = simulation;
    const saved = await a.request.post('/api/projects', { headers, data: { id: doc.id, name: doc.name, data: doc } });
    expect(saved.status()).toBe(201);
    const shared = await a.request.post(`/api/projects/${doc.id}/shares`, { headers, data: { role: 'edit' } });
    const { token } = await shared.json();
    const pa = await a.newPage(), pb = await b.newPage();
    await Promise.all([pa, pb].map(async (page) => {
      await page.addInitScript(() => localStorage.setItem('isodraw.guideSeen', '1'));
      await page.goto('/?share=' + token);
      await expect(page.locator('.lbl .t').first()).toBeVisible();
    }));
    await expect(pa.getByRole('button', { name: '2 online' })).toBeVisible({ timeout: 15000 });

    // typing a step title in the form reaches the other person
    await inApp(pa, `(store) => store.useEditor.getState().set({ simOpen: true })`);
    const title = pa.locator('.sim-panel').getByRole('textbox', { name: 'Title' });
    await title.fill('Users arrive');
    await expect.poll(async () => (await steps(pb))[0]?.title, { timeout: 12000 }).toBe('Users arrive');

    // at the same moment: A explains step 2, B makes step 3 longer and moves it first
    await Promise.all([
      inApp(pa, `(store, sim) => sim.updateStep('s2', { explanation: 'Written by the author' })`),
      inApp(pb, `(store, sim) => { sim.updateStep('s3', { durationMs: 9000 }); sim.moveStep('s3', 0); }`),
    ]);
    const want = [
      { id: 's3', title: 'Step 3', durationMs: 9000 },
      { id: 's1', title: 'Users arrive', durationMs: 4000 },
      { id: 's2', title: 'Step 2', durationMs: 4000, explanation: 'Written by the author' },
    ];
    for (const page of [pa, pb]) await expect.poll(async () => (await steps(page)).map(({ explanation, ...s }) => explanation ? { ...s, explanation } : s), { timeout: 15000 }).toEqual(want);

    // a preview on one side is that person's own: nobody's document changes and the other side is not playing
    const before = await inApp<string>(pb, `(store) => JSON.stringify(store.useEditor.getState().doc.pages[0])`);
    await inApp(pa, `(store, sim) => { sim.simStart(0); sim.simSeek(6000); }`);
    await pa.waitForTimeout(600);
    expect(await inApp<boolean>(pb, `(store) => store.useEditor.getState().sim.on`)).toBe(false);
    expect(await inApp<string>(pb, `(store) => JSON.stringify(store.useEditor.getState().doc.pages[0])`)).toBe(before);
    await inApp(pa, `(store, sim) => sim.simStop()`);

    // the server copy is the same simulation
    await expect.poll(async () => {
      const server = await (await a.request.get(`/api/projects/${doc.id}`, { headers })).json() as { data: { pages: { simulation: Simulation }[] } };
      return server.data.pages[0].simulation.steps.map((s) => s.id).join(',');
    }, { timeout: 15000 }).toBe('s3,s1,s2');
    for (const page of [pa, pb]) await expect(page.getByText('Someone else changed this project')).toHaveCount(0);
  } finally {
    await a.close();
    await b.close();
  }
});
