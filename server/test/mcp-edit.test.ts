/** v1.39 — edit_diagram (several changes in one step, one undo) and the compact, paged get_page. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import * as X from '../src/mcp/executor.js';
import { createPage } from '../src/mcp/nodeFactory.js';

type Doc = Parameters<typeof X.addBlocks>[0];
const empty = () => ({ id: 'd', name: 'Shop', pages: [createPage('Main')], assets: {} }) as unknown as Doc;

it('edit_diagram: blocks with refs, connectors between refs, an update and a layout in one change', () => {
  const doc = empty();
  const r = X.editDiagram(doc, {
    blocks: [{ ref: 'web', type: 'webapp', title: 'Web' }, { ref: 'api', type: 'api', title: 'API' }, { ref: 'db', type: 'database', title: 'DB' }],
    connectors: [{ source: 'web', target: 'api' }, { source: 'api', target: 'db', label: 'SQL' }],
    updates: [{ id: 'db', subtitle: 'Postgres' }],
    layout: 'LR'
  });
  const page = r.doc.pages[0];
  assert.equal(page.nodes.length, 3); assert.equal(page.edges.length, 2);
  const byTitle = Object.fromEntries(page.nodes.map((n) => [n.text.title, n]));
  assert.equal(byTitle.DB.text.subtitle, 'Postgres');
  assert.deepEqual(page.edges.map((e) => [e.source.nodeId, e.target.nodeId]), [[byTitle.Web.id, byTitle.API.id], [byTitle.API.id, byTitle.DB.id]]);
  // laid out left → right in connector order
  assert.ok(byTitle.Web.transform.x < byTitle.API.transform.x && byTitle.API.transform.x < byTitle.DB.transform.x);
  // one change: every new item from "nothing" to its final state (an update or a layout of a new block is part of its "after")
  assert.equal(Object.keys(r.change.nodes).length, 3); assert.equal(Object.keys(r.change.edges).length, 2);
  for (const v of Object.values(r.change.nodes)) assert.equal(v.before, null);
  assert.equal((r.change.nodes[byTitle.DB.id].after as { text: { subtitle: string } }).text.subtitle, 'Postgres');
  // Claude gets the ids by ref, and counts
  assert.deepEqual((r.result.created as { ref: string }[]).map((c) => c.ref), ['web', 'api', 'db']);
  assert.equal((r.result.connectors as string[]).length, 2); assert.equal(r.result.updated, 1);
  // undo of the whole step takes everything away
  const undone = X.applyChange(r.doc, r.change, 'before');
  assert.equal(undone.doc.pages[0].nodes.length, 0); assert.equal(undone.doc.pages[0].edges.length, 0); assert.deepEqual(undone.skipped, []);
  // and redo puts it back
  assert.equal(X.applyChange(undone.doc, r.change, 'after').doc.pages[0].nodes.length, 3);
});

it('edit_diagram: deletions and moves of existing blocks; all or nothing', () => {
  const base = X.editDiagram(empty(), { blocks: [{ ref: 'a', title: 'A', x: 100, y: 100 }, { ref: 'b', title: 'B', x: 400, y: 100 }, { ref: 'c', title: 'C', x: 700, y: 100 }], connectors: [{ source: 'a', target: 'b' }] });
  const [a, b, c] = base.doc.pages[0].nodes;
  const r = X.editDiagram(base.doc, { deleteBlocks: [b.id], moves: [{ id: a.id, dx: 50 }], connectors: [{ source: a.id, target: c.id }] });
  const p = r.doc.pages[0];
  assert.deepEqual(p.nodes.map((n) => n.text.title), ['A', 'C']);
  assert.equal(p.edges.length, 1); assert.equal(p.edges[0].target.nodeId, c.id); // the a→b connector went with b
  assert.equal(r.result.deletedBlocks, 1); assert.equal(r.result.moved, 1);
  // undo restores b, its connector, a's place, and removes the new connector
  const u = X.applyChange(r.doc, r.change, 'before').doc.pages[0];
  assert.deepEqual(u.nodes.map((n) => n.text.title).sort(), ['A', 'B', 'C']);
  assert.equal(u.edges.length, 1); assert.equal(u.edges[0].target.nodeId, b.id);
  assert.equal(u.nodes.find((n) => n.id === a.id)!.transform.x, a.transform.x);
  // a bad part: nothing is applied (the input document is never changed)
  assert.throws(() => X.editDiagram(base.doc, { blocks: [{ title: 'D' }], connectors: [{ source: 'nope', target: a.id }] }), /not a block/);
  assert.equal(base.doc.pages[0].nodes.length, 3);
  assert.throws(() => X.editDiagram(base.doc, {}), /Nothing to do/);
});

it('get_page: a compact table, in parts of 300 blocks', () => {
  const blocks = Array.from({ length: 200 }, (_, i) => ({ title: 'S' + i, x: i * 10, y: 0 }));
  let doc = empty();
  for (let k = 0; k < 4; k++) doc = X.addBlocks(doc, { blocks }).doc; // 800 blocks
  const first = X.getPage(doc, {}).result as { totalBlocks: number; blocks: { columns: string[]; rows: unknown[][] }; next?: { offset: number } };
  assert.equal(first.totalBlocks, 800); assert.equal(first.blocks.rows.length, 300); assert.deepEqual(first.next, { offset: 300, limit: 300 });
  assert.deepEqual(first.blocks.columns.slice(0, 5), ['id', 'type', 'title', 'x', 'y']);
  assert.equal(first.blocks.rows[0].length, 7); // no parent, no subtitle: the trailing empty columns are left out
  const last = X.getPage(doc, { offset: 600 }).result as { blocks: { rows: unknown[][] }; next?: unknown };
  assert.equal(last.blocks.rows.length, 200); assert.equal(last.next, undefined);
  // the same blocks as objects were about 1.5 × the size
  const objects = JSON.stringify(doc.pages[0].nodes.slice(0, 300).map((n) => ({ id: n.id, type: n.type, title: n.text.title, x: n.transform.x, y: n.transform.y, width: n.transform.width, height: n.transform.height })));
  assert.ok(JSON.stringify(first.blocks).length < objects.length * 0.75);
});
