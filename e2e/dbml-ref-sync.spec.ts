import { expect, test } from '@playwright/test';
import { createDocument } from '../src/core/model';
import { pageFromDbml } from '../src/core/dbml/patch';
import { choose } from './helpers';

const schema = 'Table DE_MASTER_DATA { id long [pk] }\nTable DE_CONDITION { field_id long\n operator_id long }\n';
const ref = (column: string, op: string) => `Ref: "DE_MASTER_DATA"."id" ${op} "DE_CONDITION"."${column}"`;
const source = (operator = '<?') => schema + ref('field_id', '<?') + '\n' + ref('operator_id', operator);

test('DBML Ref edits select the exact connector and update Inspector arrows without resetting animation', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' }));
  });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__isodraw);
  const doc = createDocument('Ref Inspector');
  doc.pages[0] = pageFromDbml(doc.pages[0], source()).page;
  const [a, b] = doc.pages[0].edges;
  b.style.flow = true;
  b.style.flowSpeed = 2;
  await page.evaluate(({ doc, a }) => {
    const s = (window as any).__isodraw.store.getState();
    s.setDoc(doc);
    s.set({ dbmlOpen: true, rightOpen: true, inspectorTab: 'style', mode: '2d' });
    s.select([a]);
  }, { doc, a: a.id });
  const editor = page.getByRole('textbox', { name: 'DBML code', exact: true });
  await expect(editor).toBeVisible();
  const start = page.getByRole('combobox', { name: 'Start arrow', exact: true });
  const end = page.getByRole('combobox', { name: 'End arrow', exact: true });
  await editor.fill(source('?>?'));
  await editor.press('Control+End');
  await expect(start).toHaveAttribute('data-value', 'zeroMany');
  await expect(end).toHaveAttribute('data-value', 'zeroOne');
  await expect.poll(() => page.evaluate(() => [...(window as any).__isodraw.store.getState().selection])).toEqual([b.id]);
  await expect.poll(() => page.evaluate((id) => {
    const s = (window as any).__isodraw.store.getState();
    return s.doc.pages[0].edges.find((e: any) => e.id === id).style.flow;
  }, b.id)).toBe(true);
  await choose(end, 'many');
  await expect(editor).toHaveValue(/\?<> "DE_CONDITION"\.(?:"operator_id"|operator_id)/);
  await expect(start).toHaveAttribute('data-value', 'zeroMany');
  await expect(end).toHaveAttribute('data-value', 'many');
});
