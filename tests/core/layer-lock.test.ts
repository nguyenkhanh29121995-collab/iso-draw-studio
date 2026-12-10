import { expect, test } from 'vitest';
import { createDocument, createEdge, createLayer, createNode } from '../../src/core/model';
import { addNodes, deleteItems, moveNodes, replaceAllText, setPageProps, setStyle, updateEdges, updateLayer, updateNodes } from '../../src/core/ops';
import { command, editDoc } from '../../src/core/history';
import { useEditor } from '../../src/state/store';
import { buildShowcase } from '../../src/core/showcase';

test('locked layers block direct and bulk edits while other layers remain editable', () => {
  const doc = createDocument('Layers');
  const page = doc.pages[0], background = page.layers[0];
  const foreground = createLayer('Foreground');
  const a = createNode('rect', 0, 0, background.id, { text: { title: 'Protected' } });
  const b = createNode('rect', 200, 0, foreground.id);
  const edge = createEdge(a.id, b.id, background.id);
  page.layers.push(foreground);
  page.nodes.push(a, b);
  page.edges.push(edge);
  useEditor.getState().setDoc(doc);
  const editor = useEditor.getState();
  editor.run(updateLayer(page.id, background.id, { locked: true }));
  const locked = useEditor.getState().doc;

  expect(editor.run(updateNodes(page.id, [a.id], (n) => { n.text.title = 'Changed'; }))).toBe(false);
  expect(editor.run(updateEdges(page.id, [edge.id], (e) => { e.label = 'Changed'; }))).toBe(false);
  expect(editor.run(deleteItems(page.id, [b.id]))).toBe(false); // would delete a locked connector
  expect(editor.run(replaceAllText('Protected', 'Changed'))).toBe(false);
  expect(editor.run(addNodes(page.id, [createNode('rect', 400, 0, background.id)]))).toBe(false);
  expect(useEditor.getState().doc).toBe(locked);
  expect(editor.run(updateNodes(page.id, [b.id], (n) => { n.text.title = 'Editable'; }))).toBe(true);
  expect(editor.run(updateLayer(page.id, background.id, { locked: false }))).toBe(true);
  expect(editor.run(deleteItems(page.id, [a.id]))).toBe(true);
});

test('locking every layer freezes page metadata, snapshot and components until unlocked', () => {
  const doc = createDocument('Locked page');
  const p = doc.pages[0];
  useEditor.getState().setDoc(doc);
  const editor = useEditor.getState();
  expect(editor.run(updateLayer(p.id, p.layers[0].id, { locked: true }))).toBe(true);
  expect(useEditor.getState().doc.pages[0].locked).toBe(true);
  expect(editor.run(setPageProps(p.id, { name: 'Changed' }))).toBe(false);
  expect(editor.run(command('Snapshot', (d) => editDoc(d, (draft) => { draft.dataSnapshot = { count: 5 }; })))).toBe(false);
  expect(editor.run(command('Components', (d) => editDoc(d, (draft) => { draft.components = []; })))).toBe(false);
  expect(editor.run(updateLayer(p.id, p.layers[0].id, { locked: false }))).toBe(true);
  expect(useEditor.getState().doc.pages[0].locked).toBe(false);
  expect(editor.run(setPageProps(p.id, { name: 'Changed' }))).toBe(true);
});

test('explicit page lock blocks inspector commands, data and components but can be unlocked', () => {
  const doc = createDocument('Protected');
  const page = doc.pages[0];
  const node = createNode('rect', 40, 60, page.activeLayerId);
  page.nodes.push(node);
  useEditor.getState().setDoc(doc);
  const editor = useEditor.getState();
  expect(editor.run(setPageProps(page.id, { locked: true }))).toBe(true);
  expect(useEditor.getState().doc.pages[0].layers.every((layer) => layer.locked)).toBe(true);
  expect(editor.run(updateNodes(page.id, [node.id], (n) => { n.style.fill = '#ff0000'; }))).toBe(false);
  expect(editor.run(setPageProps(page.id, { name: 'Changed' }))).toBe(false);
  expect(editor.run(command('Data', (d) => editDoc(d, (draft) => { draft.dataSnapshot = { count: 1 }; })))).toBe(false);
  expect(editor.run(command('Components', (d) => editDoc(d, (draft) => { draft.components = []; })))).toBe(false);
  expect(editor.run(setPageProps(page.id, { locked: false }))).toBe(true);
  expect(useEditor.getState().doc.pages[0].layers.every((layer) => !layer.locked)).toBe(true);
  expect(editor.run(updateNodes(page.id, [node.id], (n) => { n.style.fill = '#ff0000'; }))).toBe(true);
});

test('layer lock and Lock entire page stay in sync on a page with two layers', () => {
  const doc = createDocument('Two layers'), page = doc.pages[0];
  const second = createLayer('Details'); page.layers.push(second);
  const firstNode = createNode('rect', 0, 0, page.layers[0].id);
  const secondNode = createNode('rect', 180, 0, second.id);
  page.nodes.push(firstNode, secondNode);
  useEditor.getState().setDoc(doc);
  const editor = useEditor.getState();
  expect(editor.run(updateLayer(page.id, page.layers[0].id, { locked: true }))).toBe(true);
  expect(useEditor.getState().doc.pages[0].locked).toBe(false);
  expect(useEditor.getState().doc.pages[0].layers[1].locked).toBe(false);
  expect(editor.run(updateNodes(page.id, [firstNode.id], (node) => { node.text.title = 'Cannot edit'; }))).toBe(false);
  expect(editor.run(updateNodes(page.id, [secondNode.id], (node) => { node.text.title = 'Can edit'; }))).toBe(true);
  expect(editor.run(updateLayer(page.id, second.id, { locked: true }))).toBe(true);
  expect(useEditor.getState().doc.pages[0].locked).toBe(true);
  expect(editor.run(updateLayer(page.id, second.id, { locked: false }))).toBe(true);
  expect(useEditor.getState().doc.pages[0].locked).toBe(false);
  expect(editor.run(setPageProps(page.id, { locked: true }))).toBe(true);
  expect(useEditor.getState().doc.pages[0].layers.every((layer) => layer.locked)).toBe(true);
  expect(editor.run(updateNodes(page.id, [firstNode.id], (node) => { node.text.title = 'Cannot edit'; }))).toBe(false);
  expect(editor.run(updateNodes(page.id, [secondNode.id], (node) => { node.text.title = 'Cannot edit'; }))).toBe(false);
  expect(editor.run(setPageProps(page.id, { name: 'Cannot rename' }))).toBe(false);
  expect(editor.run(setPageProps(page.id, { locked: false }))).toBe(true);
  expect(useEditor.getState().doc.pages[0].layers.every((layer) => !layer.locked)).toBe(true);
});

test('locking selected shapes prevents property edits and all-shape lock freezes the page', () => {
  const doc = createDocument('Selected locks'), page = doc.pages[0];
  const node = createNode('rect', 0, 0, page.activeLayerId);
  page.nodes.push(node);
  useEditor.getState().setDoc(doc);
  const editor = useEditor.getState();
  expect(editor.run(updateNodes(page.id, [node.id], (n) => { n.locked = true; }))).toBe(true);
  expect(editor.run(updateNodes(page.id, [node.id], (n) => { n.text.title = 'Edited'; }))).toBe(false);
  expect(editor.run(setPageProps(page.id, { name: 'Edited' }))).toBe(false);
  expect(editor.run(updateNodes(page.id, [node.id], (n) => { n.locked = false; }))).toBe(true);
  expect(editor.run(setPageProps(page.id, { name: 'Edited' }))).toBe(true);
});

test('locking one nested container does not freeze its sibling containers', () => {
  const doc = createDocument('Systems'), systems = buildShowcase().pages[2];
  doc.pages = [systems]; useEditor.getState().setDoc(doc);
  const groups = systems.nodes.filter((n) => n.kind === 'container');
  expect(groups).toHaveLength(3);
  const [first, second, third] = groups;
  const editor = useEditor.getState();
  expect(editor.run(updateNodes(systems.id, [first.id], (n) => { n.locked = true; }))).toBe(true);
  expect(editor.run(updateNodes(systems.id, [second.id], (n) => { n.text.title = 'Editable group'; }))).toBe(true);
  expect(editor.run(updateNodes(systems.id, [third.id], (n) => { n.style.fill = '#ddeeff'; }))).toBe(true);
  expect(editor.run(setStyle(systems.id, [second.id], { fill: '#ffeecc' }))).toBe(true);
  expect(editor.run(moveNodes(systems.id, [second.id], 10, 0))).toBe(true);
  const current = useEditor.getState().doc.pages[0];
  expect(current.nodes.find((n) => n.id === second.id)?.text.title).toBe('Editable group');
  expect(current.nodes.find((n) => n.id === third.id)?.style.fill).toBe('#ddeeff');
  expect(editor.run(updateNodes(systems.id, [first.id], (n) => { n.text.title = 'Cannot edit'; }))).toBe(false);
  expect(editor.run(updateNodes(systems.id, [second.id], (n) => { n.locked = true; }))).toBe(true);
  expect(editor.run(updateNodes(systems.id, [third.id], (n) => { n.text.subtitle = 'Still free'; }))).toBe(true);
  expect(editor.run(updateNodes(systems.id, [second.id], (n) => { n.locked = false; }))).toBe(true);
});
