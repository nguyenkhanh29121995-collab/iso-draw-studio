/** v1.31: typing bursts in the undo history, routes put in order or drawn on the canvas, and the
 *  timing edits behind the step strip (step length, a change's moment, a flow's window). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { command, History, MERGE_MS, typing } from '../../src/core/history';
import { createDocument } from '../../src/core/model';
import { extendRoute, orderRoute, resolveRoute, routeProblem, type RouteEdge } from '../../src/core/simPackets';
import type { Simulation } from '../../src/core/simulation';
import { changeAt, shiftFlow } from '../../src/state/sim';
import type { DiagramDocument } from '../../src/core/types';

const rename = (name: string, merge?: string) => {
  const cmd = command('Rename', (d: DiagramDocument) => ({ ...d, name }));
  return merge ? typing(cmd, merge) : cmd;
};

describe('typing bursts', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
  afterEach(() => vi.useRealTimers());

  it('letters typed into one field undo together', () => {
    const h = new History();
    let doc = createDocument('');
    const start = doc;
    for (const name of ['H', 'He', 'Hel', 'Hell', 'Hello']) { doc = h.execute(doc, rename(name, 'title')); vi.advanceTimersByTime(120); }
    expect(h.size).toBe(1);
    doc = h.undo(doc)!;
    expect(doc.name).toBe(start.name);
  });

  it('a pause, another field, or leaving the field starts a new step', () => {
    const h = new History();
    let doc = createDocument('');
    doc = h.execute(doc, rename('a', 'title'));
    vi.advanceTimersByTime(MERGE_MS + 10);
    doc = h.execute(doc, rename('ab', 'title'));
    expect(h.size).toBe(2);
    doc = h.execute(doc, rename('abc', 'subtitle'));
    expect(h.size).toBe(3);
    h.seal();
    doc = h.execute(doc, rename('abcd', 'subtitle'));
    expect(h.size).toBe(4);
  });

  it('plain commands never merge, and an undo closes the burst', () => {
    const h = new History();
    let doc = createDocument('');
    doc = h.execute(doc, rename('a'));
    doc = h.execute(doc, rename('b'));
    expect(h.size).toBe(2);
    doc = h.execute(doc, rename('c', 'title'));
    doc = h.undo(doc)!;
    doc = h.execute(doc, rename('d', 'title'));
    expect(h.size).toBe(3);
    expect(h.canRedo).toBe(false);
  });

  it('a change from someone else in between is not swallowed by the next keystroke', () => {
    const h = new History();
    let doc = createDocument('');
    doc = h.execute(doc, rename('a', 'title'));
    doc = { ...doc, pages: [...doc.pages] }; // a collaborator's edit arrived
    doc = h.execute(doc, rename('ab', 'title'));
    expect(h.size).toBe(2);
  });
});

const edges = new Map<string, RouteEdge>([
  ['ab', { id: 'ab', source: 'a', target: 'b', back: false }],
  ['bc', { id: 'bc', source: 'b', target: 'c', back: false }],
  ['cd', { id: 'cd', source: 'c', target: 'd', back: false }],
  ['be', { id: 'be', source: 'b', target: 'e', back: false }],
  ['xy', { id: 'xy', source: 'x', target: 'y', back: false }],
  ['ba', { id: 'ba', source: 'b', target: 'a', back: true }], // drawn b → a, arrow points a → b
]);

describe('putting a route in order', () => {
  it('orders connectors picked in any order into one path, following the arrows', () => {
    expect(orderRoute(['cd', 'ab', 'bc'], edges)).toEqual(['ab', 'bc', 'cd']);
    expect(orderRoute(['bc', 'cd', 'ab'], edges)).toEqual(['ab', 'bc', 'cd']);
    const r = resolveRoute(orderRoute(['cd', 'bc', 'ab'], edges)!, edges)!;
    expect(r.nodes).toEqual(['a', 'b', 'c', 'd']);
  });

  it('starts where the arrow leaves even when the end connector was drawn backwards', () => {
    const route = orderRoute(['bc', 'ba'], edges)!;
    expect(resolveRoute(route, edges)!.nodes).toEqual(['a', 'b', 'c']);
  });

  it('refuses branches and separate pieces', () => {
    expect(orderRoute(['ab', 'bc', 'be'], edges)).toBeUndefined();
    expect(orderRoute(['ab', 'xy'], edges)).toBeUndefined();
    expect(orderRoute(['ab', 'nope'], edges)).toBeUndefined();
  });

  it('grows a route from either end, one clicked connector at a time', () => {
    expect(extendRoute([], 'bc', edges)).toEqual(['bc']);
    expect(extendRoute(['bc'], 'cd', edges)).toEqual(['bc', 'cd']);
    expect(extendRoute(['bc', 'cd'], 'ab', edges)).toEqual(['ab', 'bc', 'cd']);
    expect(extendRoute(['ab', 'bc'], 'xy', edges)).toBeUndefined();
    expect(extendRoute(['ab', 'bc'], 'bc', edges)).toBeUndefined();
  });

  it('says what is wrong with a stored route', () => {
    expect(routeProblem(['ab', 'bc'], edges)).toBeUndefined();
    expect(routeProblem(['ab', 'cd'], edges)).toEqual({ at: 1, why: 'gap' });
    expect(routeProblem(['ab', 'gone'], edges)).toEqual({ at: 1, why: 'missing' });
    expect(routeProblem([], edges)).toEqual({ at: 0, why: 'empty' });
  });
});

const sim = (): Simulation => ({
  version: 1, autoAdvance: true, loop: false,
  steps: [{
    id: 's1', title: 'One', durationMs: 4000,
    changes: [{ id: 'c1', targetId: 'n1', prop: 'state', value: 'hot', atMs: 1000 }],
    flows: [{ id: 'f1', route: ['ab'], kind: 'request', intervalMs: 900, speed: 1, startMs: 500, endMs: 1500 }],
  }],
});

describe('timing inside a step', () => {
  it('moves a change in 0.1 s steps and keeps it inside the step', () => {
    expect(changeAt(sim(), 's1', 'c1', 2345).steps[0].changes![0].atMs).toBe(2300);
    expect(changeAt(sim(), 's1', 'c1', 99_999).steps[0].changes![0].atMs).toBe(3900);
    expect('atMs' in changeAt(sim(), 's1', 'c1', -50).steps[0].changes![0]).toBe(false);
  });

  it('slides a flow keeping how long it runs', () => {
    const f = shiftFlow(sim(), 's1', 'f1', 2000).steps[0].flows![0];
    expect([f.startMs, f.endMs]).toEqual([2000, 3000]);
    const late = shiftFlow(sim(), 's1', 'f1', 9000).steps[0].flows![0];
    expect([late.startMs, late.endMs]).toEqual([3000, 4000]);
    const early = shiftFlow(sim(), 's1', 'f1', 0).steps[0].flows![0];
    expect(['startMs' in early, early.endMs]).toEqual([false, 1000]);
  });
});

describe('drawing a route against the arrows', () => {
  it('a connector clicked before the one it leads into goes in front, so packets follow the arrows', () => {
    const route = extendRoute(['bc'], 'ab', edges)!;
    expect(route).toEqual(['ab', 'bc']);
    expect(resolveRoute(route, edges)!.nodes).toEqual(['a', 'b', 'c']);
  });
});
