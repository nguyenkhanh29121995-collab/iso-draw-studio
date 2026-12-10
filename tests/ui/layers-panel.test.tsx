// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test } from 'vitest';
import { createDocument, createLayer, createNode } from '../../src/core/model';
import { useEditor } from '../../src/state/store';
import { LayersPanel } from '../../src/ui/LayersPanel';
import { buildShowcase } from '../../src/core/showcase';
import { updateNodes } from '../../src/core/ops';

const hosts: HTMLElement[] = [];
afterEach(() => { hosts.forEach((host) => host.remove()); hosts.length = 0; });

test('page root owns page lock while sibling layer locks remain independent', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const doc = createDocument('Outline'), page = doc.pages[0];
  page.layers[0].name = 'Journey';
  const callouts = createLayer('Callouts'); page.layers.push(callouts);
  page.nodes.push(createNode('rect', 0, 0, page.layers[0].id), createNode('rect', 200, 0, callouts.id));
  useEditor.getState().setDoc(doc);
  const host = document.createElement('div'); document.body.append(host); hosts.push(host);
  const root = createRoot(host);
  await act(async () => root.render(<LayersPanel />));
  expect(host.querySelectorAll('.page-root')).toHaveLength(1);
  expect(host.querySelectorAll('.row.layer')).toHaveLength(2);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Lock layer Callouts"]')!.click());
  let current = useEditor.getState().doc.pages[0];
  expect(current.layers.map((layer) => layer.locked)).toEqual([false, true]);
  expect(current.locked).toBe(false);
  expect(host.querySelector('[aria-label="Lock layer Journey"]')).not.toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('.page-root [aria-label="Lock entire page"]')!.click());
  current = useEditor.getState().doc.pages[0];
  expect(current.layers.every((layer) => layer.locked)).toBe(true);
  await act(async () => host.querySelector<HTMLButtonElement>('.page-root [aria-label="Unlock entire page"]')!.click());
  expect(useEditor.getState().doc.pages[0].layers.every((layer) => !layer.locked)).toBe(true);
  await act(async () => root.unmount());
});

test('locking a nested group keeps sibling groups editable and selecting a group highlights its row', async () => {
  const doc = createDocument('System'), page = buildShowcase().pages[2]; doc.pages = [page];
  useEditor.getState().setDoc(doc);
  const host = document.createElement('div'); document.body.append(host); hosts.push(host);
  const root = createRoot(host);
  await act(async () => root.render(<LayersPanel />));
  const rows = () => [...host.querySelectorAll<HTMLElement>('[data-outline-kind="parent"]')];
  const named = (name: string) => rows().find((row) => row.textContent?.includes(name))!;
  await act(async () => (named('CUSTOMER CHANNELS').querySelector('[aria-label="Lock group CUSTOMER CHANNELS"]') as HTMLButtonElement).click());
  expect(named('CUSTOMER CHANNELS').classList.contains('on')).toBe(true);
  const salesRow = [...host.querySelectorAll<HTMLElement>('[data-outline-kind="item"]')].find((row) => row.textContent?.includes('Sales portal'))!;
  expect(salesRow.classList.contains('locked-row')).toBe(true);
  expect(salesRow.querySelector<HTMLButtonElement>('[aria-label="Locked shape Sales portal"]')?.disabled).toBe(true);
  const sales = page.nodes.find((node) => node.text.title === 'Sales portal')!;
  let blocked = false;
  await act(async () => { blocked = useEditor.getState().run(updateNodes(page.id, [sales.id], (node) => { node.text.title = 'Cannot edit'; })); });
  expect(blocked).toBe(false);
  expect(named('LOAN ORIGINATION PLATFORM').querySelector<HTMLButtonElement>('[aria-label="Lock group LOAN ORIGINATION PLATFORM"]')?.disabled).toBe(false);
  const other = page.nodes.find((node) => node.text.title === 'LOAN ORIGINATION PLATFORM')!;
  let changed = false;
  await act(async () => { changed = useEditor.getState().run(updateNodes(page.id, [other.id], (node) => { node.text.title = 'Still editable'; })); });
  expect(changed).toBe(true);
  await act(async () => named('DATA & INTEGRATION').click());
  expect(named('DATA & INTEGRATION').classList.contains('on')).toBe(true);
  expect(named('CUSTOMER CHANNELS').classList.contains('on')).toBe(false);
  await act(async () => root.unmount());
});

test('double-clicking a row button (lock, eye) toggles it twice and never opens the label editor', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const doc = createDocument('Locks'), page = doc.pages[0];
  const queue = createNode('process', 0, 0, page.layers[0].id, { text: { title: 'Queue' } });
  page.nodes.push(queue);
  useEditor.getState().setDoc(doc);
  useEditor.setState({ editingId: undefined, readOnly: false, present: false });
  const host = document.createElement('div'); document.body.append(host); hosts.push(host);
  const root = createRoot(host);
  await act(async () => root.render(<LayersPanel />));
  const row = () => host.querySelector<HTMLElement>(`[data-outline-id="${queue.id}"]`)!;
  // the browser sends click, click, dblclick for a double-click
  const doubleClick = async (el: HTMLElement) => {
    await act(async () => { el.click(); });
    await act(async () => { el.click(); });
    await act(async () => { el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  };
  for (const label of ['Lock shape Queue', 'Hide']) {
    await doubleClick(row().querySelector<HTMLElement>(`[aria-label="${label}"]`)!);
    expect(useEditor.getState().editingId).toBeUndefined();
  }
  const node = () => useEditor.getState().doc.pages[0].nodes[0];
  expect(node().locked).toBeFalsy(); // locked, then unlocked again
  expect(node().hidden).toBeFalsy();
  // the name still opens the label editor…
  await act(async () => { row().querySelector('.nm')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  expect(useEditor.getState().editingId).toBe(queue.id);
  useEditor.setState({ editingId: undefined });
  // …but not on a locked shape
  await act(async () => row().querySelector<HTMLElement>('[aria-label="Lock shape Queue"]')!.click());
  expect(node().locked).toBe(true);
  await act(async () => { row().querySelector('.nm')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  expect(useEditor.getState().editingId).toBeUndefined();
  await act(async () => root.unmount());
});
