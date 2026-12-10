/** Performance budget for big diagrams (600 shapes, 750 connectors).
 *  Times the hot paths that run on every edit or export; the budgets are
 *  generous (CI machines vary) but catch accidental O(n²)/O(n³) regressions. */
import { describe, expect, it } from 'vitest';
import { applyPatch, diffValue, type Json } from '../../src/core/docdiff';
import { boundsOf, createDocument, createEdge, createNode } from '../../src/core/model';
import { routeAll, type RouteCache } from '../../src/core/routing';
import { SpatialIndex } from '../../src/core/spatial';
import { pageToSvg } from '../../src/core/io/svg';
import { runLayout } from '../../src/core/layout';

function bigDoc(nodes = 600, edges = 750) {
  const doc = createDocument('Perf'); const p = doc.pages[0]; const L = p.layers[0].id;
  const cols = Math.ceil(Math.sqrt(nodes));
  for (let i = 0; i < nodes; i++) p.nodes.push(createNode(i % 7 === 0 ? 'database' : 'process', (i % cols) * 220, Math.floor(i / cols) * 160, L, { text: { title: 'Node ' + i } }));
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < edges; i++) {
    const a = p.nodes[Math.floor(rnd() * nodes)], b = p.nodes[Math.floor(rnd() * nodes)];
    if (a !== b) p.edges.push(createEdge(a.id, b.id, L, { router: i % 3 ? 'orthogonal' : 'straight' }));
  }
  return doc;
}
const time = (fn: () => void) => { const t0 = performance.now(); fn(); return performance.now() - t0; };
const report: string[] = [];

describe('performance with 600 shapes / 750 connectors', () => {
  const doc = bigDoc();
  const page = doc.pages[0];

  it('routes every connector', () => {
    let routes = new Map();
    const ms = time(() => { routes = routeAll(page); });
    report.push(`routeAll: ${ms.toFixed(0)} ms (${routes.size} routes)`);
    expect(routes.size).toBeGreaterThan(700);
    expect(ms).toBeLessThan(8000);
  });

  it('re-routes only touched connectors after a one-shape edit (route cache)', () => {
    const cache: RouteCache = new Map();
    const cold = time(() => { routeAll(page, 16, cache); });
    // an edit replaces only the touched shape (immutable update), like the editor does
    const moved = { ...page, nodes: page.nodes.map((n, i) => (i === 300 ? { ...n, transform: { ...n.transform, x: n.transform.x + 40 } } : n)) };
    let routes = new Map();
    const warm = time(() => { routes = routeAll(moved, 16, cache); });
    const fresh = routeAll(moved);
    report.push(`routeAll with cache: cold ${cold.toFixed(0)} ms → after moving 1 shape ${warm.toFixed(0)} ms`);
    // identical output to an uncached run
    expect(JSON.stringify([...routes])).toBe(JSON.stringify([...fresh]));
    expect(warm).toBeLessThan(cold);
  });

  it('spatial index answers viewport/hit queries fast', () => {
    let idx!: SpatialIndex<(typeof page.nodes)[number]>;
    const build = time(() => { idx = SpatialIndex.from(page.nodes, boundsOf, 200); });
    let hits = 0;
    const q = time(() => { for (let i = 0; i < 2000; i++) hits += idx.query({ x: (i * 37) % 5000, y: (i * 53) % 3500, width: 400, height: 300 }).length; });
    report.push(`spatial index: build ${build.toFixed(1)} ms, 2000 queries ${q.toFixed(1)} ms`);
    expect(hits).toBeGreaterThan(0);
    expect(build + q).toBeLessThan(1500);
  });

  it('a one-shape edit diffs and patches in a few milliseconds', () => {
    const before = structuredClone(doc) as unknown as Json;
    const after = structuredClone(doc); after.pages[0].nodes[300].transform.x += 40;
    let patch: unknown;
    const d = time(() => { patch = diffValue(before, after as unknown as Json); });
    const a = time(() => { applyPatch(before, patch as never); });
    report.push(`docdiff: diff ${d.toFixed(1)} ms, apply ${a.toFixed(1)} ms, patch ${JSON.stringify(patch).length} bytes`);
    expect(JSON.stringify(patch).length).toBeLessThan(400);
    expect(d + a).toBeLessThan(1500);
  });

  it('exports the page to SVG', () => {
    let len = 0;
    const ms = time(() => { len = pageToSvg(page, doc).svg.length; });
    const warm = time(() => { pageToSvg(page, doc); });
    report.push(`pageToSvg: ${ms.toFixed(0)} ms cold, ${warm.toFixed(0)} ms when the canvas already routed it (${(len / 1e6).toFixed(2)} MB)`);
    expect(len).toBeGreaterThan(100_000);
    expect(ms).toBeLessThan(8000);
  });

  for (const kind of ['hierarchical', 'organic'] as const) it(`auto-layouts the whole graph (${kind})`, () => {
    const boxes = page.nodes.map((n) => ({ id: n.id, width: n.transform.width, height: n.transform.height, x: n.transform.x, y: n.transform.y }));
    const links = page.edges.map((e) => ({ from: e.source.nodeId, to: e.target.nodeId }));
    let out = new Map();
    const ms = time(() => { out = runLayout(boxes as never, links as never, { kind } as never); });
    report.push(`runLayout(${kind}): ${ms.toFixed(0)} ms`);
    expect(out.size).toBeGreaterThan(500);
    expect(ms).toBeLessThan(10000);
    if (kind === 'organic') console.log('\n  perf report\n  ' + report.join('\n  '));
  });
});
