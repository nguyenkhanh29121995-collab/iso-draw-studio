import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/core/model';
import { routeAll, type RouteCache } from '../../src/core/routing';
describe('route cache: incremental reuse equals a fresh route', () => {
  it('after random drags, adds and deletes', () => {
    let seed = 5; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const doc = createDocument('E'); const p = doc.pages[0]; const L = p.layers[0].id; const n = 300, cols = 18;
    for (let i = 0; i < n; i++) p.nodes.push(createNode(['process', 'database', 'server'][i % 3], (i % cols) * 200, Math.floor(i / cols) * 150, L, { text: { title: 'N' + i } }));
    for (let i = 0; i < 400; i++) { const a = p.nodes[Math.floor(r() * n)], b = p.nodes[Math.floor(r() * n)]; if (a !== b) p.edges.push(createEdge(a.id, b.id, L, { router: i % 5 ? 'orthogonal' : 'straight' })); }
    const cache: RouteCache = new Map(); routeAll(p, 16, cache);
    let checks = 0;
    for (let step = 0; step < 60; step++) {
      p.nodes = [...p.nodes];
      const k = Math.floor(r() * p.nodes.length), op = r();
      if (op < 0.8) { const m = p.nodes[k]; p.nodes[k] = { ...m, transform: { ...m.transform, x: m.transform.x + (r() - .5) * 300, y: m.transform.y + (r() - .5) * 200 } }; }
      else if (op < 0.9) p.nodes.push(createNode('process', r() * 3000, r() * 2000, L, { text: { title: 'add' } }));
      else { const gone = p.nodes[k].id; p.nodes.splice(k, 1); p.edges = p.edges.filter((e) => e.source.nodeId !== gone && e.target.nodeId !== gone); }
      const inc = routeAll(p, 16, cache);
      const fresh = routeAll(p, 16);
      for (const [id, pts] of fresh) { expect(inc.get(id)).toEqual(pts); checks++; }
      expect(inc.size).toBe(fresh.size);
    }
    expect(checks).toBeGreaterThan(10000);
    {
    }

  });
});
