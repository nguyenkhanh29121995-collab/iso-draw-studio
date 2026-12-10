import { expect, test } from 'vitest';
import { visualParents } from '../../src/core/stacking';
import type { DiagramNode, Id } from '../../src/core/types';

/** The scan used up to 1.31: every earlier shape is tested. The grid version must agree exactly. */
function reference(nodes: DiagramNode[]): Map<Id, Id> {
  const overlaps = (a: DiagramNode, b: DiagramNode) => {
    const x = a.transform, y = b.transform;
    const axes = (r: number) => { const t = r * Math.PI / 180; return [[Math.cos(t), Math.sin(t)], [-Math.sin(t), Math.cos(t)]]; };
    const u = axes(x.rotation), v = axes(y.rotation);
    const dx = y.x + y.width / 2 - x.x - x.width / 2, dy = y.y + y.height / 2 - x.y - x.height / 2;
    const radius = (q: number[], basis: number[][], w: number, h: number) => Math.abs(q[0] * basis[0][0] + q[1] * basis[0][1]) * w / 2 + Math.abs(q[0] * basis[1][0] + q[1] * basis[1][1]) * h / 2;
    return [...u, ...v].every((axis) => Math.abs(dx * axis[0] + dy * axis[1]) < radius(axis, u, x.width, x.height) + radius(axis, v, y.width, y.height) - .01);
  };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<Id, Id>();
  nodes.forEach((n, i) => {
    const explicit = n.parentId && byId.has(n.parentId) ? n.parentId : undefined;
    let hit: DiagramNode | undefined;
    for (let j = i - 1; j >= 0; j--) { const a = nodes[j]; if (a.kind === 'text' || a.kind === 'group' || a.type === 'freehand' || a.parentId !== n.parentId) continue; if (overlaps(a, n)) { hit = a; break; } }
    if (hit) out.set(n.id, hit.id); else if (explicit) out.set(n.id, explicit);
  });
  return out;
}

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const kinds = ['shape', 'shape', 'shape', 'container', 'text', 'group'];
function layout(n: number, spread: number): DiagramNode[] {
  const nodes: DiagramNode[] = [];
  for (let i = 0; i < n; i++) {
    const big = rnd() < .03;
    nodes.push({ id: 'n' + i, kind: kinds[Math.floor(rnd() * kinds.length)], type: rnd() < .03 ? 'freehand' : 'rect',
      parentId: rnd() < .2 && i ? 'n' + Math.floor(rnd() * i) : undefined,
      transform: { x: rnd() * spread - spread / 4, y: rnd() * spread - spread / 4, z: 0,
        width: big ? 2000 + rnd() * 30000 : 10 + rnd() * 300, height: big ? 2000 + rnd() * 30000 : 10 + rnd() * 300, depth: 40,
        rotation: rnd() < .3 ? rnd() * 360 : 0 } } as unknown as DiagramNode);
  }
  // exact edge contact and touching corners (not an overlap)
  nodes.push({ ...nodes[0], id: 'touch', parentId: nodes[0].parentId, transform: { ...nodes[0].transform, x: nodes[0].transform.x + nodes[0].transform.width } } as DiagramNode);
  // a broken size falls back to testing everything
  nodes.push({ ...nodes[1], id: 'nan', transform: { ...nodes[1].transform, width: NaN } } as DiagramNode);
  return nodes;
}

test('the grid finds the same support as testing every earlier shape', () => {
  for (const [n, spread] of [[50, 400], [400, 3000], [2000, 12000], [1500, 800]] as const) {
    for (let k = 0; k < 4; k++) {
      const nodes = layout(n, spread);
      expect([...visualParents(nodes)].sort()).toEqual([...reference(nodes)].sort());
    }
  }
});

test('large pages: the grid is much faster than the full scan', () => {
  const nodes = layout(4000, 30000);
  let t0 = performance.now(); visualParents(nodes); const grid = performance.now() - t0;
  t0 = performance.now(); reference(nodes); const scan = performance.now() - t0;
  expect(grid).toBeLessThan(scan);
});
