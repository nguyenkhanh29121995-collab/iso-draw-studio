import { describe, expect, it } from 'vitest';
import { createEdge, createNode, createPage } from '../../src/core/model';
import { duplicatePageData } from '../../src/core/ops';
import { remapSimulation, type Simulation } from '../../src/core/simulation';

describe('a copied page keeps a working simulation', () => {
  it('duplicatePageData points every step at the new ids', () => {
    const page = createPage('Net');
    const layer = page.layers[0].id;
    const a = createNode('server', 0, 0, layer), b = createNode('database', 300, 0, layer);
    const e = createEdge(a.id, b.id, layer);
    page.nodes.push(a, b); page.edges.push(e);
    page.simulation = { version: 1, autoAdvance: true, loop: false, steps: [{
      id: 's1', title: 'Load', durationMs: 2000,
      changes: [{ id: 'c1', targetId: a.id, prop: 'meter', value: 80 }, { id: 'c2', targetId: e.id, prop: 'line', value: 'error' }],
      flows: [{ id: 'f1', route: [e.id], kind: 'request', intervalMs: 500, speed: 1 }],
      focusIds: [b.id], annotations: [{ id: 'an1', anchorId: b.id, text: 'hot' }, { id: 'an2', text: 'free' }],
    }] };
    const copy = duplicatePageData(page);
    const [na, nb] = copy.nodes, [ne] = copy.edges;
    expect(na.id).not.toBe(a.id);
    const step = copy.simulation!.steps[0];
    expect(step.changes!.map((c) => c.targetId)).toEqual([na.id, ne.id]);
    expect(step.flows![0].route).toEqual([ne.id]);
    expect(step.focusIds).toEqual([nb.id]);
    expect(step.annotations!.map((x) => x.anchorId)).toEqual([nb.id, undefined]);
    // the original is untouched
    expect(page.simulation.steps[0].changes![0].targetId).toBe(a.id);
  });

  it('drops what points outside the copy', () => {
    const sim: Simulation = { version: 1, autoAdvance: true, loop: false, steps: [{
      id: 's', title: 'x', durationMs: 1000,
      changes: [{ id: 'c', targetId: 'gone', prop: 'meter', value: 1 }],
      flows: [{ id: 'f', route: ['e1', 'gone'], kind: 'request', intervalMs: 500, speed: 1 }], focusIds: ['gone'],
    }] };
    const step = remapSimulation(sim, new Map([['e1', 'E1']]))!.steps[0];
    expect(step.changes).toBeUndefined(); expect(step.flows).toBeUndefined(); expect(step.focusIds).toBeUndefined();
  });
});
