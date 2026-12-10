// v1.39.3: page and project tools of the MCP — delete / copy / rename a page, rename the project, turn blocks
// into a sub-process page — and that undo and redo put everything back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyChange, deletePage, duplicatePage, extractSubprocess, renamePage, renameProject } from '../src/mcp/executor.js';

type N = { id: string; parentId?: string; transform: { x: number; y: number; width: number; height: number } };
const node = (id: string, x: number, parentId?: string) => ({ id, kind: 'shape', type: 'rect', ...(parentId ? { parentId } : {}), transform: { x, y: 0, width: 120, height: 80, rotation: 0 }, style: {}, text: { title: id }, data: {}, tags: [] });
const edge = (a: string, b: string, label?: string) => ({ id: `${a}-${b}`, source: { nodeId: a }, target: { nodeId: b }, style: {}, ...(label ? { label } : {}) });
const page = (id: string, nodes: unknown[] = [], edges: unknown[] = []) => ({ id, name: id.toUpperCase(), layers: [{ id: 'l' }], activeLayerId: 'l', nodes, edges });
const base = () => ({ id: 'd', name: 'Old name', assets: {}, pages: [page('p1', [node('a', 0), node('b', 200), node('c', 400), node('d', 600)], [edge('a', 'b'), edge('b', 'c'), edge('c', 'd')]), page('p2'), page('p3')] }) as never;
const names = (doc: { pages: { name: string }[] }) => doc.pages.map((p) => p.name);

test('delete_page: undo puts it back where it stood; redo removes it again', () => {
  const d0 = base();
  const r = deletePage(d0, { pageId: 'p2' });
  assert.deepEqual(names(r.doc as never), ['P1', 'P3']);
  const undone = applyChange(r.doc, r.change, 'before');
  assert.deepEqual(names(undone.doc as never), ['P1', 'P2', 'P3']);
  assert.deepEqual(names(applyChange(undone.doc, r.change, 'after').doc as never), ['P1', 'P3']);
  assert.throws(() => deletePage({ pages: [page('only')] } as never, { pageId: 'only' }), /at least one page/);
});

test('rename_page and rename_project can be undone (nothing else moves)', () => {
  const d0 = base();
  const r = renamePage(d0, { pageId: 'p3', name: 'Ba' });
  assert.deepEqual(names(r.doc as never), ['P1', 'P2', 'Ba']);
  assert.deepEqual(names(applyChange(r.doc, r.change, 'before').doc as never), ['P1', 'P2', 'P3']);
  const p = renameProject(d0, { name: 'LOS' });
  assert.equal((p.doc as { name: string }).name, 'LOS');
  assert.equal((applyChange(p.doc, p.change, 'before').doc as { name: string }).name, 'Old name');
  // someone renamed it since: the undo leaves their name
  const theirs = { ...(p.doc as object), name: 'Theirs' } as never;
  assert.equal((applyChange(theirs, p.change, 'before').doc as { name: string }).name, 'Theirs');
});

test('duplicate_page: a copy right after, with fresh ids and its connectors re-wired', () => {
  const r = duplicatePage(base(), { pageId: 'p1' });
  const doc = r.doc as unknown as { pages: { id: string; name: string; nodes: N[]; edges: { source: { nodeId: string }; target: { nodeId: string } }[] }[] };
  assert.deepEqual(doc.pages.map((p) => p.name), ['P1', 'P1 (copy)', 'P2', 'P3']);
  const copy = doc.pages[1], ids = new Set(copy.nodes.map((n) => n.id));
  assert.equal(copy.nodes.length, 4);
  assert.ok(!ids.has('a'));
  assert.ok(copy.edges.every((e) => ids.has(e.source.nodeId) && ids.has(e.target.nodeId)));
  assert.deepEqual(names(applyChange(r.doc, r.change, 'before').doc as never), ['P1', 'P2', 'P3']);
});

test('extract_subprocess: blocks move to a new page; one linked block takes their place; undo restores all', () => {
  const d0 = base();
  const r = extractSubprocess(d0, { pageId: 'p1', ids: ['b', 'c'], name: 'Thẩm định' });
  const doc = r.doc as unknown as { pages: { id: string; name: string; nodes: (N & { type: string; link?: string })[]; edges: { id: string; source: { nodeId: string }; target: { nodeId: string } }[] }[] };
  assert.deepEqual(doc.pages.map((p) => p.name), ['P1', 'Thẩm định', 'P2', 'P3']);
  const [p1, sub] = doc.pages;
  assert.deepEqual(sub.nodes.map((n) => n.id).sort(), ['b', 'c']);
  assert.deepEqual(sub.edges.map((e) => e.id), ['b-c']);
  const block = p1.nodes.find((n) => n.type === 'subprocess')!;
  assert.equal(block.link, '#page:' + sub.id);
  assert.deepEqual(p1.nodes.map((n) => n.id).sort(), ['a', 'd', block.id].sort());
  // a → [b] and [c] → d now end at the sub-process block
  assert.deepEqual(p1.edges.map((e) => [e.source.nodeId, e.target.nodeId]), [['a', block.id], [block.id, 'd']]);
  // undo: the new page goes, the blocks and connectors come back as they were
  const back = applyChange(r.doc, r.change, 'before').doc as unknown as typeof doc;
  assert.deepEqual(back.pages.map((p) => p.name), ['P1', 'P2', 'P3']);
  assert.deepEqual(back.pages[0].nodes.map((n) => n.id).sort(), ['a', 'b', 'c', 'd']);
  assert.deepEqual(back.pages[0].edges.map((e) => e.id).sort(), ['a-b', 'b-c', 'c-d']);
  // redo
  assert.deepEqual(names(applyChange(back as never, r.change, 'after').doc as never), ['P1', 'Thẩm định', 'P2', 'P3']);
});

test('extract_subprocess: children of a picked container come along', () => {
  const d0 = { id: 'd', name: 'x', assets: {}, pages: [page('p1', [node('box', 0), node('in1', 10, 'box'), node('in2', 20, 'box'), node('out', 400)])] } as never;
  const r = extractSubprocess(d0, { pageId: 'p1', ids: ['box', 'in1'] });
  const moved = (r.doc as unknown as { pages: { nodes: N[] }[] }).pages[1].nodes.map((n) => n.id).sort();
  assert.deepEqual(moved, ['box', 'in1', 'in2']);
});
