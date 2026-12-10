import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/core/model';
import { linkedPageId, makeSubDiagram } from '../../src/core/subdiagram';

describe('sub-diagrams', () => {
  it('folds a selection into its own page and reconnects crossing connectors to one linked block', () => {
    const doc = createDocument('S'); const p = doc.pages[0]; const L = p.layers[0].id;
    const a = createNode('server', 0, 0, L), b = createNode('database', 300, 0, L), c = createNode('cache', 300, 200, L), out = createNode('user', -300, 0, L);
    p.nodes.push(a, b, c, out);
    p.edges.push(createEdge(a.id, b.id, L), createEdge(b.id, c.id, L), createEdge(out.id, a.id, L));
    const { cmd, result } = makeSubDiagram(p.id, [a.id, b.id, c.id], 'Data tier');
    const next = cmd.apply(doc);
    expect(next.pages.length).toBe(2);
    const [overview, detail] = next.pages;
    expect(detail.name).toBe('Data tier');
    expect(detail.nodes.map((n) => n.id).sort()).toEqual([a.id, b.id, c.id].sort());
    expect(detail.edges.length).toBe(2);
    expect(detail.nodes.every((n) => n.layerId === detail.layers[0].id)).toBe(true);
    const block = overview.nodes.find((n) => n.id === result()!.blockId)!;
    expect(linkedPageId(block.link, next.pages)).toBe(detail.id);
    expect(block.style.multiple).toBe(true);
    expect(overview.nodes.map((n) => n.id).sort()).toEqual([out.id, block.id].sort());
    expect(overview.edges.length).toBe(1);
    expect(overview.edges[0].source.nodeId).toBe(out.id);
    expect(overview.edges[0].target.nodeId).toBe(block.id);
    expect(doc.pages.length).toBe(1); // original document untouched (undo = previous doc)
  });
  it('resolves page links by id or by name', () => {
    const pages = [{ id: 'p1', name: 'Overview' }, { id: 'p2', name: 'Detail' }];
    expect(linkedPageId('#page:p2', pages)).toBe('p2');
    expect(linkedPageId('#page:Detail', pages)).toBe('p2');
    expect(linkedPageId('https://x.y', pages)).toBeUndefined();
  });
});
