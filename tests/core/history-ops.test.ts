import { describe, expect, it } from 'vitest';
import { command, History } from '../../src/core/history';
import { createDocument, createEdge, createNode, descendantsOf } from '../../src/core/model';
import {
  addEdge, addNodes, alignNodes, copyFragment, deleteItems, distributeNodes, dropInto, groupNodes, moveNodes, pasteFragment,
  reorder, resizeNode, ungroupNodes, moveToLayer, addLayer, removeLayer, applyStyle, pickStyle, setStyle
} from '../../src/core/ops';
import { checkIntegrity } from '../../src/core/schema';
import type { DiagramDocument } from '../../src/core/types';

function setup(count = 3) {
  let doc = createDocument('t');
  const page = doc.pages[0];
  const L = page.layers[0].id;
  const nodes = Array.from({ length: count }, (_, i) => createNode('process', 100 + i * 200, 100, L));
  const h = new History();
  doc = h.execute(doc, addNodes(page.id, nodes));
  return { doc, h, pid: page.id, L, ids: nodes.map((n) => n.id) };
}
const page = (d: DiagramDocument) => d.pages[0];
const node = (d: DiagramDocument, id: string) => page(d).nodes.find((n) => n.id === id)!;

describe('history', () => {
  it('undo then redo returns an equivalent document', () => {
    let { doc, h, pid, ids } = setup();
    const before = JSON.stringify(doc.pages);
    doc = h.execute(doc, moveNodes(pid, ids, 30, 40));
    const after = JSON.stringify(doc.pages);
    doc = h.undo(doc)!;
    expect(JSON.stringify(doc.pages)).toBe(before);
    doc = h.redo(doc)!;
    expect(JSON.stringify(doc.pages)).toBe(after);
  });

  it('a 100-node drag is one transaction; one undo restores all positions', () => {
    let { doc, h, pid, ids } = setup(100);
    const before = page(doc).nodes.map((n) => [n.transform.x, n.transform.y]);
    const undoBefore = h.size;
    h.begin(doc, 'Move');
    for (let k = 0; k < 30; k++) doc = h.execute(doc, moveNodes(pid, ids, 2, 1));
    h.commit(doc);
    expect(h.size).toBe(undoBefore + 1);
    doc = h.undo(doc)!;
    expect(page(doc).nodes.map((n) => [n.transform.x, n.transform.y])).toEqual(before);
  });

  it('cancel (Escape) restores the base document without a history entry', () => {
    let { doc, h, pid, ids } = setup();
    const base = doc, size = h.size;
    h.begin(doc, 'Move');
    doc = h.execute(doc, moveNodes(pid, ids, 50, 50));
    const restored = h.cancel();
    expect(restored).toBe(base);
    expect(h.size).toBe(size);
  });

  it('unchanged commands do not create history entries', () => {
    const { doc, h, pid, ids } = setup();
    const size = h.size;
    const next = h.execute(doc, moveNodes(pid, ids, 0, 0));
    expect(next).toBe(doc);
    expect(h.size).toBe(size);
  });

  it('commands keep structural sharing (untouched nodes keep identity)', () => {
    const { doc, h, pid, ids } = setup();
    const next = h.execute(doc, moveNodes(pid, [ids[0]], 10, 0));
    expect(page(next).nodes[1]).toBe(page(doc).nodes[1]);
    expect(page(next).nodes[0]).not.toBe(page(doc).nodes[0]);
  });
});

describe('graph integrity', () => {
  it('deleting a node removes its connectors', () => {
    let { doc, h, pid, L, ids } = setup();
    doc = h.execute(doc, addEdge(pid, createEdge(ids[0], ids[1], L)));
    doc = h.execute(doc, addEdge(pid, createEdge(ids[1], ids[2], L)));
    doc = h.execute(doc, deleteItems(pid, [ids[1]]));
    expect(page(doc).edges).toHaveLength(0);
    expect(checkIntegrity(doc)).toEqual([]);
  });

  it('refuses self-loops and dangling connectors', () => {
    const { doc, h, pid, L, ids } = setup();
    expect(h.execute(doc, addEdge(pid, createEdge(ids[0], ids[0], L)))).toBe(doc);
    expect(h.execute(doc, addEdge(pid, createEdge(ids[0], 'missing', L)))).toBe(doc);
  });

  it('copy/paste remaps ids, parents and connector endpoints', () => {
    let { doc, h, pid, L, ids } = setup();
    doc = h.execute(doc, addEdge(pid, createEdge(ids[0], ids[1], L)));
    doc = h.execute(doc, groupNodes(pid, [ids[0], ids[1]], 'g1'));
    const frag = copyFragment(page(doc), ['g1']);
    expect(frag.nodes).toHaveLength(3);
    expect(frag.edges).toHaveLength(1);
    const { cmd, ids: pasted } = pasteFragment(pid, frag, { x: 40, y: 40 });
    doc = h.execute(doc, cmd);
    expect(pasted).toHaveLength(1);
    const newGroup = node(doc, pasted[0]);
    expect(newGroup.kind).toBe('group');
    const kids = descendantsOf(page(doc), newGroup.id);
    expect(kids).toHaveLength(2);
    const newEdge = page(doc).edges.find((e) => kids.some((k) => k.id === e.source.nodeId))!;
    expect(kids.map((k) => k.id)).toContain(newEdge.target.nodeId);
    expect(checkIntegrity(doc)).toEqual([]);
  });

  it('random operation sequences keep every invariant', () => {
    let { doc, h, pid, L } = setup(6);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let k = 0; k < 300; k++) {
      const ns = page(doc).nodes.filter((n) => n.kind !== 'group');
      const pick = () => ns[Math.floor(rnd() * ns.length)]?.id;
      const op = Math.floor(rnd() * 9);
      if (op === 0) doc = h.execute(doc, addNodes(pid, [createNode('rounded', rnd() * 800, rnd() * 600, L)]));
      if (op === 1 && ns.length > 1) { const a = pick(), b = pick(); if (a && b) doc = h.execute(doc, addEdge(pid, createEdge(a, b, L))); }
      if (op === 2 && ns.length) doc = h.execute(doc, moveNodes(pid, [pick()!], rnd() * 40 - 20, rnd() * 40 - 20));
      if (op === 3 && ns.length > 2) doc = h.execute(doc, groupNodes(pid, [pick()!, pick()!]));
      if (op === 4) { const g = page(doc).nodes.find((n) => n.kind === 'group'); if (g) doc = h.execute(doc, ungroupNodes(pid, [g.id])); }
      if (op === 5 && ns.length > 3) doc = h.execute(doc, deleteItems(pid, [pick()!]));
      if (op === 6) doc = h.undo(doc) ?? doc;
      if (op === 7) doc = h.redo(doc) ?? doc;
      if (op === 8 && ns.length) doc = h.execute(doc, reorder(pid, [pick()!], rnd() > .5 ? 'front' : 'back'));
      expect(checkIntegrity(doc)).toEqual([]);
    }
  });
});

describe('arrange', () => {
  it('align left and distribute horizontally', () => {
    let { doc, h, pid, ids } = setup(3);
    doc = h.execute(doc, moveNodes(pid, [ids[1]], 0, 80));
    doc = h.execute(doc, alignNodes(pid, ids, 'top'));
    expect(new Set(ids.map((id) => node(doc, id).transform.y)).size).toBe(1);
    doc = h.execute(doc, moveNodes(pid, [ids[1]], 120, 0));
    doc = h.execute(doc, distributeNodes(pid, ids, 'h'));
    const xs = ids.map((id) => node(doc, id).transform).sort((a, b) => a.x - b.x);
    const gap1 = xs[1].x - (xs[0].x + xs[0].width), gap2 = xs[2].x - (xs[1].x + xs[1].width);
    expect(Math.abs(gap1 - gap2)).toBeLessThan(0.001);
  });

  it('resizing a group scales children proportionally', () => {
    let { doc, h, pid, ids } = setup(2);
    doc = h.execute(doc, groupNodes(pid, ids, 'g'));
    const g = node(doc, 'g').transform;
    doc = h.execute(doc, resizeNode(pid, 'g', { x: g.x, y: g.y, width: g.width * 2, height: g.height * 2 }));
    const a = node(doc, ids[0]).transform, b = node(doc, ids[1]).transform;
    expect(a.width).toBeCloseTo(280, 5);
    expect(b.x - g.x).toBeCloseTo((200) * 2, 5);
    const g2 = node(doc, 'g').transform;
    expect(g2.width).toBeCloseTo(g.width * 2, 5);
  });

  it('nested groups: ungroup keeps the inner group under the outer parent', () => {
    let { doc, h, pid, ids } = setup(3);
    doc = h.execute(doc, groupNodes(pid, [ids[0], ids[1]], 'inner'));
    doc = h.execute(doc, groupNodes(pid, ['inner', ids[2]], 'outer'));
    expect(node(doc, 'inner').parentId).toBe('outer');
    expect(descendantsOf(page(doc), 'outer')).toHaveLength(4);
    doc = h.execute(doc, ungroupNodes(pid, ['outer']));
    expect(node(doc, 'inner').parentId).toBeUndefined();
    expect(page(doc).nodes.some((n) => n.id === 'outer')).toBe(false);
  });

  it('z-order front/back', () => {
    let { doc, h, pid, ids } = setup(3);
    doc = h.execute(doc, reorder(pid, [ids[0]], 'front'));
    expect(page(doc).nodes[2].id).toBe(ids[0]);
    doc = h.execute(doc, reorder(pid, [ids[0]], 'back'));
    expect(page(doc).nodes[0].id).toBe(ids[0]);
  });

  it('dropping a shape into a container reparents it and grows the container', () => {
    let { doc, h, pid, L, ids } = setup(1);
    const c = createNode('container', 120, 100, L, { transform: { width: 200, height: 160 } });
    doc = h.execute(doc, addNodes(pid, [c]));
    expect(page(doc).nodes[0].id).toBe(c.id); // containers go to the back
    expect(node(doc, ids[0]).parentId).toBeUndefined(); // inserting a frame does not capture shapes (draw.io)
    doc = h.execute(doc, dropInto(pid, [ids[0]]));
    expect(node(doc, ids[0]).parentId).toBe(c.id);
    doc = h.execute(doc, moveNodes(pid, [ids[0]], 60, 0));
    doc = h.execute(doc, dropInto(pid, [ids[0]]));
    const ct = node(doc, c.id).transform, nt = node(doc, ids[0]).transform;
    expect(ct.x + ct.width).toBeGreaterThan(nt.x + nt.width);
  });
});

describe('layers & styles', () => {
  it('move to layer and delete layer removes its shapes', () => {
    let { doc, h, pid, ids } = setup(2);
    const { cmd, id } = addLayer(pid, 'Data');
    doc = h.execute(doc, cmd);
    doc = h.execute(doc, moveToLayer(pid, [ids[0]], id));
    expect(node(doc, ids[0]).layerId).toBe(id);
    doc = h.execute(doc, removeLayer(pid, id));
    expect(page(doc).nodes.some((n) => n.id === ids[0])).toBe(false);
    expect(checkIntegrity(doc)).toEqual([]);
  });

  it('copy / paste style', () => {
    let { doc, h, pid, ids } = setup(2);
    doc = h.execute(doc, setStyle(pid, [ids[0]], { fill: '#ff0000', shadow: false }));
    const clip = pickStyle(node(doc, ids[0]));
    doc = h.execute(doc, applyStyle(pid, [ids[1]], clip));
    expect(node(doc, ids[1]).style.fill).toBe('#ff0000');
    expect(node(doc, ids[1]).style.shadow).toBe(false);
  });
});

describe('history entries (History panel)', () => {
  it('lists past and future labels in order', () => {
    const h = new History(10);
    let d = createDocument('h');
    const pid = d.pages[0].id, layer = d.pages[0].layers[0].id;
    d = h.execute(d, addNodes(pid, [createNode('rect', 0, 0, layer)], [], 'A'));
    d = h.execute(d, addNodes(pid, [createNode('rect', 200, 0, layer)], [], 'B'));
    d = h.execute(d, addNodes(pid, [createNode('rect', 400, 0, layer)], [], 'C'));
    d = h.undo(d)!;
    expect(h.entries()).toEqual({ past: ['A', 'B'], future: ['C'] });
    d = h.undo(d)!;
    expect(h.entries()).toEqual({ past: ['A'], future: ['B', 'C'] });
    expect(d.pages[0].nodes.length).toBe(1);
  });
});

import { addComment, addGuide, clearGuides, commentPoint, deleteComment, duplicatePageData as dupPage, moveGuide, removeGuide, replyComment, updateComment } from '../../src/core/ops';

describe('comments & guides', () => {
  it('pins follow their shape, survive undo/redo and page duplication', () => {
    const h = new History(50);
    let d = createDocument('c');
    const pg = d.pages[0], layer = pg.layers[0].id;
    const n = createNode('rect', 100, 100, layer);
    d = h.execute(d, addNodes(pg.id, [n]));
    const node = d.pages[0].nodes[0];
    const { cmd, id } = addComment(pg.id, { x: node.transform.x + 10, y: node.transform.y + 5, text: 'Why sync?', author: 'An' }, node);
    d = h.execute(d, cmd);
    d = h.execute(d, moveNodes(pg.id, [node.id], 50, 0));
    expect(commentPoint(d.pages[0], d.pages[0].comments![0])).toEqual({ x: node.transform.x + 60, y: node.transform.y + 5, nodeId: node.id });
    d = h.execute(d, replyComment(pg.id, id, { text: 'Latency', author: 'Bo' }));
    d = h.execute(d, updateComment(pg.id, id, { resolved: true }, 'Resolve'));
    expect(d.pages[0].comments![0].replies.length).toBe(1);
    expect(d.pages[0].comments![0].resolved).toBe(true);
    const copy = dupPage(d.pages[0]);
    expect(copy.comments![0].nodeId).toBe(copy.nodes[0].id);
    expect(copy.comments![0].id).not.toBe(id);
    d = h.execute(d, deleteComment(pg.id, id));
    expect(d.pages[0].comments!.length).toBe(0);
    d = h.undo(d)!;
    expect(d.pages[0].comments!.length).toBe(1);
  });
  it('guides add, move, remove and clear as single history steps', () => {
    const h = new History(50);
    let d = createDocument('g');
    const pid = d.pages[0].id;
    d = h.execute(d, addGuide(pid, 'x', 120.4, 'g1'));
    d = h.execute(d, addGuide(pid, 'y', 80, 'g2'));
    d = h.execute(d, moveGuide(pid, 'g1', 300));
    expect(d.pages[0].guides).toEqual([{ id: 'g1', axis: 'x', pos: 300 }, { id: 'g2', axis: 'y', pos: 80 }]);
    const same = h.execute(d, moveGuide(pid, 'g1', 300));
    expect(same).toBe(d); // no-op does not create a history entry
    d = h.execute(d, removeGuide(pid, 'g2'));
    d = h.execute(d, clearGuides(pid));
    expect(d.pages[0].guides).toEqual([]);
    d = h.undo(d)!; d = h.undo(d)!;
    expect(d.pages[0].guides!.length).toBe(2);
  });
});

describe('merge-aware undo (collaboration)', () => {
  const make = () => {
    const doc = createDocument('t');
    const L = doc.pages[0].layers[0].id;
    const a = createNode('box', 0, 0, L, { text: { title: 'A' } });
    const b = createNode('box', 200, 0, L, { text: { title: 'B' } });
    doc.pages[0].nodes.push(a, b);
    return { doc, a, b };
  };
  const moveNode = (doc: DiagramDocument, id: string, x: number): DiagramDocument => ({
    ...doc,
    pages: doc.pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => (n.id === id ? { ...n, transform: { ...n.transform, x } } : n)) }))
  });

  it('solo: patch-based undo/redo matches classic results exactly', () => {
    const { doc, a } = make();
    const h = new History();
    let cur = h.execute(doc, command('Move A', (d) => moveNode(d, a.id, 111)));
    cur = h.execute(cur, command('Move A again', (d) => moveNode(d, a.id, 222)));
    const back1 = h.undo(cur)!;
    expect(JSON.stringify(back1)).toBe(JSON.stringify(moveNode(doc, a.id, 111)));
    const back2 = h.undo(back1)!;
    expect(JSON.stringify(back2)).toBe(JSON.stringify(doc));
    const fwd1 = h.redo(back2)!;
    expect(JSON.stringify(fwd1)).toBe(JSON.stringify(moveNode(doc, a.id, 111)));
    const fwd2 = h.redo(fwd1)!;
    expect(JSON.stringify(fwd2)).toBe(JSON.stringify(cur));
  });

  it('keeps a collaborator edit on another shape when undoing mine', () => {
    const { doc, a, b } = make();
    const h = new History();
    let cur = h.execute(doc, command('Move A', (d) => moveNode(d, a.id, 111)));
    // a collaborator moves B meanwhile (applied outside history, like remote ops)
    cur = moveNode(cur, b.id, 999);
    const undone = h.undo(cur)!;
    const nodes = undone.pages[0].nodes;
    expect(nodes.find((n) => n.id === a.id)!.transform.x).toBe(a.transform.x); // my change reverted
    expect(nodes.find((n) => n.id === b.id)!.transform.x).toBe(999); // theirs kept
    // redo re-applies my move, still keeping theirs
    const redone = h.redo(undone)!;
    const nodes2 = redone.pages[0].nodes;
    expect(nodes2.find((n) => n.id === a.id)!.transform.x).toBe(111);
    expect(nodes2.find((n) => n.id === b.id)!.transform.x).toBe(999);
  });
});
