/** v1.24 page editors in the browser: a page the owner locked to other people cannot be changed —
 *  not by an edit, a deletion, an undo or a redo — while the person's other pages stay editable. */
import { afterEach, expect, test } from 'vitest';
import { createDocument, createNode, createPage } from '../../src/core/model';
import { addNodes, setPageProps, updateNodes } from '../../src/core/ops';
import { changedLockedPages, keepLockedPages } from '../../src/core/pageAccess';
import { useEditor } from '../../src/state/store';

const twoPages = () => {
  const doc = createDocument('Locks');
  const second = createPage('Second');
  doc.pages.push(second);
  const a = createNode('rect', 0, 0, doc.pages[0].layers[0].id, { text: { title: 'Mine' } });
  const b = createNode('rect', 0, 0, second.layers[0].id, { text: { title: 'Theirs' } });
  doc.pages[0].nodes.push(a); second.nodes.push(b);
  return { doc, first: doc.pages[0], second, a, b };
};
afterEach(() => useEditor.setState({ lockedPages: new Set() }));

test('the rule: changed or removed locked pages count, the viewport and the page order do not', () => {
  const { doc, first, second } = twoPages();
  const locked = new Set([second.id]);
  const renamed = { ...doc, pages: [first, { ...second, name: 'Renamed' }] };
  expect(changedLockedPages(doc, renamed, locked)).toEqual([second.id]);
  expect(changedLockedPages(doc, { ...doc, pages: [first] }, locked)).toEqual([second.id]);
  expect(changedLockedPages(doc, { ...doc, pages: [second, first] }, locked)).toEqual([]);
  expect(changedLockedPages(doc, { ...doc, pages: [first, { ...second, viewport: { x: 4, y: 2, zoom: 2 } }] }, locked)).toEqual([]);
  // keep: the locked page comes back as it was (at its old place when removed), the rest stays
  const both = { ...doc, pages: [{ ...first, name: 'Mine 2' }] };
  const kept = keepLockedPages(doc, both, locked);
  expect(kept.pages.map((p) => p.name)).toEqual(['Mine 2', 'Second']);
  expect(kept.pages[1]).toBe(second);
  expect(keepLockedPages(doc, renamed, new Set())).toBe(renamed);
});

test('the editor refuses edits on a locked page and keeps it through undo and redo', () => {
  const { doc, first, second, a, b } = twoPages();
  const ed = useEditor.getState();
  ed.setDoc(doc);
  // an edit made before the page was locked …
  expect(ed.run(updateNodes(second.id, [b.id], (n) => { n.text.title = 'Before the lock'; }))).toBe(true);
  useEditor.setState({ lockedPages: new Set([second.id]) });
  const at = useEditor.getState().doc;
  // … the locked page is read-only now: edits, new blocks and page renames are refused
  expect(ed.run(updateNodes(second.id, [b.id], (n) => { n.text.title = 'No'; }))).toBe(false);
  expect(ed.run(addNodes(second.id, [createNode('rect', 50, 50, second.layers[0].id)]))).toBe(false);
  expect(ed.run(setPageProps(second.id, { name: 'No' }))).toBe(false);
  expect(useEditor.getState().doc).toBe(at);
  // my own page is mine
  expect(ed.run(updateNodes(first.id, [a.id], (n) => { n.text.title = 'Mine, edited'; }))).toBe(true);
  // undo goes back on my page, and leaves the locked page as it is now (the earlier edit stays)
  useEditor.getState().undo();
  useEditor.getState().undo();
  const after = useEditor.getState().doc;
  expect(after.pages[0].nodes[0].text.title).toBe('Mine');
  expect(after.pages[1].nodes[0].text.title).toBe('Before the lock');
  useEditor.getState().redo();
  expect(useEditor.getState().doc.pages[1].nodes[0].text.title).toBe('Before the lock');
  // opening another project forgets the locks
  useEditor.getState().setDoc(createDocument('Other'));
  expect(useEditor.getState().lockedPages.size).toBe(0);
});
