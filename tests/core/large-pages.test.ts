import { expect, test } from 'vitest';
import { createDocument, createEdge, createNode, isNodeVisible, nodeById } from '../../src/core/model';
import { fromDrawioXml, toDrawioXml } from '../../src/core/io/drawio';
import type { DiagramNode } from '../../src/core/types';

function bigPage(n: number) {
  const doc = createDocument(); const p = doc.pages[0]; const L = p.layers[0].id;
  for (let i = 0; i < n; i++) p.nodes.push(createNode('server', (i % 50) * 160, Math.floor(i / 50) * 140, L, { id: 'n' + i } as never));
  return { doc, p };
}

test('node lookup stays right when the array is changed in place', () => {
  const { p } = bigPage(100);
  expect(nodeById(p, 'n42')?.id).toBe('n42');
  // remove one in place: every later position shifts
  p.nodes.splice(10, 1);
  expect(nodeById(p, 'n42')?.id).toBe('n42');
  expect(nodeById(p, 'n10')).toBeUndefined();
  // replace an object at the same position: the new one is returned
  const fresh = { ...p.nodes[5] } as DiagramNode;
  p.nodes[5] = fresh;
  expect(nodeById(p, fresh.id)).toBe(fresh);
  // an id changed in place is found under its new name and not under the old one
  const renamed = p.nodes[20]; const old = renamed.id; renamed.id = 'renamed';
  expect(nodeById(p, 'renamed')).toBe(renamed);
  expect(nodeById(p, old)).toBeUndefined();
  // a duplicate id: the first one wins, as with find()
  const dup = { ...p.nodes[30], transform: { ...p.nodes[30].transform, x: -1 } } as DiagramNode;
  p.nodes.push(dup);
  expect(nodeById(p, dup.id)).toBe(p.nodes.find((n) => n.id === dup.id));
  // pushed nodes are found
  p.nodes.push({ ...p.nodes[0], id: 'late' } as DiagramNode);
  expect(nodeById(p, 'late')?.id).toBe('late');
});

test('visibility on a large page grows linearly (no lookup scan per block)', () => {
  const time = (n: number) => {
    const { p } = bigPage(n);
    for (let i = 1; i < n; i++) p.nodes[i].parentId = i % 10 ? p.nodes[i - (i % 10)].id : undefined;
    const t0 = performance.now();
    for (let k = 0; k < 3; k++) for (const x of p.nodes) isNodeVisible(p, x);
    return performance.now() - t0;
  };
  time(500); // warm up
  const small = time(1000), large = time(8000);
  // 8× the blocks: well under the 64× a quadratic walk would take
  expect(large / Math.max(small, .5)).toBeLessThan(30);
});

test('draw.io import keeps connector labels and drops empty groups on a large file', async () => {
  const { doc, p } = bigPage(3000);
  const L = p.layers[0].id;
  for (let i = 1; i < 3000; i++) p.edges.push(createEdge('n' + (i - 1), 'n' + i, L, { label: i % 100 ? undefined : 'hop ' + i } as never));
  const xml = toDrawioXml(doc)
    // an edge label stored draw.io's way: a vertex inside the edge cell
    .replace('</root>', `<mxCell id="lbl" value="extra" style="edgeLabel" vertex="1" parent="${p.edges[0].id}"><mxGeometry relative="1" as="geometry"/></mxCell>`
      + '<mxCell id="g-empty" value="" style="group" vertex="1" parent="1"><mxGeometry x="0" y="0" width="10" height="10" as="geometry"/></mxCell></root>');
  const t0 = performance.now();
  const [page] = await fromDrawioXml(xml);
  const took = performance.now() - t0;
  expect(page.nodes.length).toBe(3000);
  expect(page.edges.length).toBe(2999);
  expect(page.edges[0].label).toContain('extra');
  expect(page.nodes.some((n) => n.id === 'lbl' || n.id === 'g-empty')).toBe(false);
  expect(page.edges.find((e) => e.label?.startsWith('hop 100'))).toBeTruthy();
  expect(took).toBeLessThan(3000);
});
