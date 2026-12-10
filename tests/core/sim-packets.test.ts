import { describe, expect, it } from 'vitest';
import {
  FX_MS, HOT_DWELL_MS, QUEUE_GAP, replyElapsed, resolveRoute, routeBlock, routeLandsHot, schedulePackets, type RouteEdge,
} from '../../src/core/simPackets';
import { APPEAR_MS, DRAW_MS, EXIT_MS, frameAt, type Simulation } from '../../src/core/simulation';

const edges = new Map<string, RouteEdge>([
  ['ab', { id: 'ab', source: 'a', target: 'b', back: false }],
  ['bc', { id: 'bc', source: 'b', target: 'c', back: false }],
  ['dc', { id: 'dc', source: 'd', target: 'c', back: false }],   // drawn the other way round
  ['xy', { id: 'xy', source: 'x', target: 'y', back: false }],   // not connected to the rest
  ['rev', { id: 'rev', source: 'p', target: 'q', back: true }],  // its arrow points q → p
]);

describe('walking a route', () => {
  it('follows the connectors in order and in the right direction', () => {
    expect(resolveRoute(['ab', 'bc'], edges)).toEqual({ hops: [{ edgeId: 'ab', forward: true }, { edgeId: 'bc', forward: true }], nodes: ['a', 'b', 'c'] });
    // the second connector was drawn from d to c, the packet walks it backwards to reach d
    expect(resolveRoute(['ab', 'bc', 'dc'], edges)!.nodes).toEqual(['a', 'b', 'c', 'd']);
    expect(resolveRoute(['ab', 'bc', 'dc'], edges)!.hops[2].forward).toBe(false);
  });

  it('starts from the right end even when the first connector was drawn backwards', () => {
    expect(resolveRoute(['bc', 'ab'], edges)!.nodes).toEqual(['c', 'b', 'a']);
  });

  it('a single connector goes the way its arrow points', () => {
    expect(resolveRoute(['ab'], edges)!.nodes).toEqual(['a', 'b']);
    expect(resolveRoute(['rev'], edges)!.nodes).toEqual(['q', 'p']);
  });

  it('a return trip walks the same connectors backwards', () => {
    const back = resolveRoute(['ab', 'bc'], edges, true)!;
    expect(back.nodes).toEqual(['c', 'b', 'a']);
    expect(back.hops).toEqual([{ edgeId: 'bc', forward: false }, { edgeId: 'ab', forward: false }]);
  });

  it('refuses a route whose connectors do not touch, or that names a missing one', () => {
    expect(resolveRoute(['ab', 'xy'], edges)).toBeUndefined();
    expect(resolveRoute(['ab', 'nope'], edges)).toBeUndefined();
    expect(resolveRoute([], edges)).toBeUndefined();
  });
});

describe('what stops a packet', () => {
  const route = resolveRoute(['ab', 'bc'], edges)!;
  it('a broken connector stops it half way along that connector', () => {
    expect(routeBlock(route, () => undefined, (id) => id === 'bc' ? 'cut' : undefined)).toEqual({ hop: 1, frac: .5, at: 'link', edgeId: 'bc' });
  });
  it('a node that is down stops it just before the node', () => {
    expect(routeBlock(route, (id) => id === 'b' ? 'down' : undefined, () => undefined)).toEqual({ hop: 0, frac: .9, at: 'node', nodeId: 'b' });
  });
  it('the first obstacle wins', () => {
    const b = routeBlock(route, (id) => id === 'c' ? 'down' : undefined, (id) => id === 'ab' ? 'off' : undefined);
    expect(b).toMatchObject({ hop: 0, at: 'link' });
  });
  it('nothing leaves a node that is down', () => {
    expect(routeBlock(route, (id) => id === 'a' ? 'down' : undefined, () => undefined)).toBe('dead');
  });
  it('a hot node at the end makes packets queue', () => {
    expect(routeLandsHot(route, (id) => id === 'c' ? 'hot' : undefined)).toBe(true);
    expect(routeLandsHot(route, () => undefined)).toBe(false);
  });
});

describe('where the packets are', () => {
  const base = { intervalMs: 1000, speed: .1, total: 200 };   // 2 s to cross

  it('leave one per interval and move at a constant speed', () => {
    const list = schedulePackets({ ...base, elapsed: 1500 });
    expect(list.map((p) => [p.k, p.d, p.phase])).toEqual([[0, 150, 'travel'], [1, 50, 'travel']]);
  });

  it('is the same at a moment however the clock got there (scrub, pause, replay)', () => {
    const direct = schedulePackets({ ...base, elapsed: 3700 });
    let walked: ReturnType<typeof schedulePackets> = [];
    for (let t = 0; t <= 3700; t += 37) walked = schedulePackets({ ...base, elapsed: t });
    expect(walked).toEqual(direct);
    // and a replay from zero gives exactly what the first run gave
    expect(schedulePackets({ ...base, elapsed: 3700 })).toEqual(direct);
  });

  it('an arrival leaves a ring for a moment, then the packet is gone', () => {
    const list = schedulePackets({ ...base, elapsed: 2300 });
    expect(list.find((p) => p.k === 0)).toMatchObject({ phase: 'arrived', d: 200, age: 300 });
    expect(schedulePackets({ ...base, elapsed: 2000 + FX_MS + 1 }).some((p) => p.k === 0)).toBe(false);
  });

  it('a packet that hits an obstacle stops there and fails', () => {
    const list = schedulePackets({ ...base, elapsed: 1200, blockD: 100 });
    expect(list.find((p) => p.k === 0)).toMatchObject({ phase: 'blocked', d: 100, age: 200 });
    expect(list.find((p) => p.k === 1)).toMatchObject({ phase: 'travel', d: 20 });
    // nothing ever gets past the obstacle
    for (let t = 0; t < 6000; t += 50) for (const p of schedulePackets({ ...base, elapsed: t, blockD: 100 })) expect(p.d).toBeLessThanOrEqual(100);
  });

  it('a hot node keeps arriving packets in a visible line', () => {
    const list = schedulePackets({ ...base, intervalMs: 300, elapsed: 3000, dwellMs: HOT_DWELL_MS });
    const queued = list.filter((p) => p.phase === 'queued');
    expect(queued.length).toBeGreaterThan(1);
    // one gap between neighbours, oldest at the front
    for (let i = 1; i < queued.length; i++) expect(queued[i - 1].d - queued[i].d).toBe(QUEUE_GAP);
    // and nobody on the way runs into the back of the line
    const tail = Math.min(...queued.map((p) => p.d));
    for (const p of list.filter((x) => x.phase === 'travel')) expect(p.d).toBeLessThanOrEqual(tail);
  });

  it('stops sending at the end of its window, and what was sent still arrives', () => {
    const list = schedulePackets({ ...base, elapsed: 2500, emitUntil: 1200 });
    expect(list.map((p) => p.k)).toEqual([0, 1]);               // k = 2 would have left at 2000
    expect(list[0]).toMatchObject({ phase: 'arrived' });         // its ring is still fading
    expect(list[1]).toMatchObject({ phase: 'travel', d: 150 });
  });

  it('replies leave the far end once a request has been served', () => {
    const at = { elapsed: 2500, speed: .1, total: 200 };
    expect(replyElapsed(at)).toBe(500);                          // request 0 arrived at 2000
    expect(replyElapsed({ ...at, dwellMs: 400 })).toBe(100);     // a hot node serves later
    expect(schedulePackets({ ...base, elapsed: replyElapsed(at) })[0]).toMatchObject({ k: 0, d: 50 });
  });

  it('draws nothing for a route with no length or a flow that has not started', () => {
    expect(schedulePackets({ ...base, total: 0, elapsed: 500 })).toEqual([]);
    expect(schedulePackets({ ...base, elapsed: -1 })).toEqual([]);
  });

  it('caps how many packets one flow can have on screen', () => {
    const list = schedulePackets({ intervalMs: 120, speed: .01, total: 5000, elapsed: 60_000 });
    expect(list.length).toBeLessThanOrEqual(40);
  });
});

describe('blocks entering and leaving', () => {
  const sim = (fx?: 'rise' | 'draw' | 'none'): Simulation => ({ version: 1, autoAdvance: true, loop: false, appear: 'pop', steps: [
    { id: 's1', title: 'Before', durationMs: 2000 },
    { id: 's2', title: 'Arrives', durationMs: 3000, changes: [{ id: 'c1', targetId: 'n', prop: 'hidden', value: false, atMs: 500, ...(fx ? { fx } : {}) }] },
    { id: 's3', title: 'Leaves', durationMs: 3000, changes: [{ id: 'c2', targetId: 'n', prop: 'hidden', value: true }] },
  ] });

  it('animates in from the moment the step shows it, in the chosen style', () => {
    expect(frameAt(sim(), 2400).reveals.get('n')).toBeUndefined();              // not yet
    expect(frameAt(sim(), 2600).reveals.get('n')).toEqual({ kind: 'enter', style: 'pop', since: 100 }); // the simulation's style
    expect(frameAt(sim('rise'), 2600).reveals.get('n')!.style).toBe('rise');    // the change's own style wins
    expect(frameAt(sim(), 2500 + APPEAR_MS + 1).reveals.get('n')).toBeUndefined(); // settled
  });

  it('a "draw" entrance lasts the line and then the block', () => {
    expect(frameAt(sim('draw'), 2500 + DRAW_MS + APPEAR_MS - 10).reveals.get('n')!.kind).toBe('enter');
    expect(frameAt(sim('draw'), 2500 + DRAW_MS + APPEAR_MS + 10).reveals.get('n')).toBeUndefined();
  });

  it('a leaving block stays drawn until its exit has played, then it is hidden', () => {
    const leaving = frameAt(sim(), 5000 + EXIT_MS / 2);
    expect(leaving.reveals.get('n')).toMatchObject({ kind: 'exit' });
    expect(leaving.nodes.get('n')!.hidden).toBe(false);
    expect(frameAt(sim(), 5000 + EXIT_MS + 1).nodes.get('n')!.hidden).toBe(true);
  });

  it('"none" shows and hides at once', () => {
    expect(frameAt(sim('none'), 2600).reveals.size).toBe(0);
  });

  it('scrubbing back before the change undoes it', () => {
    expect(frameAt(sim(), 1000).nodes.get('n')).toBeUndefined();
  });
});
