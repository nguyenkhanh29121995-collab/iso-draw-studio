import { describe, expect, it } from 'vitest';
import { applyPatch, decodeChain, deepEqual, diffValue, encodeChain } from '../../src/core/docdiff';
import { History } from '../../src/core/history';
import { createDocument, createEdge, createNode } from '../../src/core/model';
import { addNodes, deleteItems, moveNodes, setStyle, updateNodes } from '../../src/core/ops';
import type { DiagramDocument } from '../../src/core/types';

type J = Parameters<typeof diffValue>[0];
const rt = (a: unknown, b: unknown) => {
  const p = diffValue(a as J, b as J);
  const out = applyPatch(a as J, p);
  expect(deepEqual(out, b as J)).toBe(true);
  return p;
};

describe('docdiff', () => {
  it('round-trips primitives, objects, arrays and key deletion', () => {
    expect(diffValue(1, 1)).toBeUndefined();
    expect(diffValue({ a: [1, 2] } as unknown as J, { a: [1, 2] } as unknown as J)).toBeUndefined();
    rt({ a: 1, b: 'x' }, { a: 2 });
    rt({ nest: { k: [1, 2, 3] } }, { nest: { k: [1, 2, 4] }, extra: true });
    rt([1, 2, 3], [3, 2, 1]);
    rt('a', { now: 'object' });
  });
  it('diffs id-keyed arrays by id: edit one of many stays small', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ id: 'n' + i, x: i, data: { t: 'tt'.repeat(40) } }));
    const edited = many.map((n) => (n.id === 'n150' ? { ...n, x: 9999 } : n));
    const p = rt(many, edited)!;
    expect(JSON.stringify(p).length).toBeLessThan(120);
    rt(many, [...many.slice(10), { id: 'new', x: -1, data: { t: '' } }]); // remove 10, append 1
    rt(many, [many[5], many[2], many[0]]); // reorder + shrink
  });
  it('encodes/decodes a history chain anchored at the live document', () => {
    const states = [{ v: 0, items: [{ id: 'a', n: 0 }] }, { v: 1, items: [{ id: 'a', n: 1 }] }, { v: 2, items: [{ id: 'a', n: 1 }, { id: 'b', n: 0 }] }];
    const current = { v: 3, items: [{ id: 'b', n: 5 }] };
    const entries = states.map((doc, i) => ({ label: 'step ' + i, doc: doc as unknown as J }));
    const steps = encodeChain(current as unknown as J, entries);
    const back = decodeChain(current as unknown as J, steps);
    expect(back.map((e) => e.label)).toEqual(['step 0', 'step 1', 'step 2']);
    back.forEach((e, i) => expect(deepEqual(e.doc, states[i] as unknown as J)).toBe(true));
  });
});

describe('full history persistence (snapshotDelta / restoreDelta)', () => {
  const build = () => {
    const h = new History(500);
    let doc = createDocument('persist');
    const pid = doc.pages[0].id, layer = doc.pages[0].layers[0].id;
    const a = createNode('rect', 100, 100, layer), b = createNode('server', 400, 100, layer);
    doc = h.execute(doc, addNodes(pid, [a, b], [createEdge(a.id, b.id, layer)], 'Add pair'));
    for (let i = 0; i < 60; i++) doc = h.execute(doc, moveNodes(pid, [a.id], 10, 0));
    doc = h.execute(doc, setStyle(pid, [b.id], { fill: '#123456' }));
    doc = h.execute(doc, updateNodes(pid, [a.id], (n) => { n.text = { ...n.text, title: 'Đã đổi tên' }; }, 'Rename'));
    doc = h.execute(doc, deleteItems(pid, [b.id]));
    doc = h.undo(doc)!; doc = h.undo(doc)!; // leave redo entries too
    return { h, doc };
  };
  it('restores every past and future entry exactly after a reload', () => {
    const { h, doc } = build();
    const delta = h.snapshotDelta(doc);
    expect(delta.past.length).toBe(h.size);
    const json = JSON.stringify(delta);
    // storing full copies would cost entries × doc size; deltas must be at least 10× smaller
    expect(json.length).toBeLessThan((h.size * JSON.stringify(doc).length) / 10);
    const h2 = new History(500);
    h2.restoreDelta(JSON.parse(json), JSON.parse(JSON.stringify(doc)) as DiagramDocument);
    expect(h2.size).toBe(h.size);
    expect(h2.canRedo).toBe(true);
    expect(h2.entries()).toEqual(h.entries());
    // undo all the way down on both copies: identical states
    let d1: DiagramDocument = doc, d2: DiagramDocument = JSON.parse(JSON.stringify(doc));
    while (h.canUndo) { d1 = h.undo(d1)!; d2 = h2.undo(d2)!; expect(deepEqual(d2 as unknown as J, JSON.parse(JSON.stringify(d1)))).toBe(true); }
    expect(d2.pages[0].nodes.length).toBe(0);
    // and redo back up
    while (h.canRedo) { d1 = h.redo(d1)!; d2 = h2.redo(d2)!; expect(deepEqual(d2 as unknown as J, JSON.parse(JSON.stringify(d1)))).toBe(true); }
  });
  it('rejects a snapshot for a different document and tolerates garbage', () => {
    const { h, doc } = build();
    const delta = h.snapshotDelta(doc);
    const other = createDocument('other');
    const h2 = new History(500);
    h2.restoreDelta(delta, other); // ids differ → cleared
    expect(h2.size).toBe(0);
    h2.restoreDelta({ v: 2, docId: doc.id, past: [{ label: 'x', patch: { t: 'set', v: null } }], future: [] }, doc);
    expect(h2.size).toBe(0);
    h2.restoreDelta(undefined, doc);
    expect(h2.size).toBe(0);
  });
});

describe('docdiff fuzz', () => {
  it('random command chains round-trip byte-exactly', () => {
    let seed = 42;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const h = new History(300);
    let doc = createDocument('fuzz');
    const pid = doc.pages[0].id, layer = doc.pages[0].layers[0].id;
    const types = ['rect', 'server', 'database', 'sticky', 'queue'];
    for (let i = 0; i < 80; i++) {
      const nodes = doc.pages[0].nodes;
      const r = rnd();
      if (r < .35 || nodes.length < 3) doc = h.execute(doc, addNodes(pid, [createNode(types[(rnd() * types.length) | 0] ?? 'rect', rnd() * 2000, rnd() * 1500, layer)]));
      else if (r < .55) doc = h.execute(doc, moveNodes(pid, [nodes[(rnd() * nodes.length) | 0].id], (rnd() - .5) * 100, (rnd() - .5) * 100));
      else if (r < .7) doc = h.execute(doc, setStyle(pid, [nodes[(rnd() * nodes.length) | 0].id], { fill: '#' + ((rnd() * 0xffffff) | 0).toString(16).padStart(6, '0') }));
      else if (r < .85) doc = h.execute(doc, updateNodes(pid, [nodes[(rnd() * nodes.length) | 0].id], (n) => { n.text = { ...n.text, title: 'T' + i }; }, 'Rename'));
      else doc = h.execute(doc, deleteItems(pid, [nodes[(rnd() * nodes.length) | 0].id]));
      if (rnd() < .15 && h.canUndo) doc = h.undo(doc)!;
    }
    const delta = JSON.parse(JSON.stringify(h.snapshotDelta(doc)));
    const h2 = new History(300);
    h2.restoreDelta(delta, JSON.parse(JSON.stringify(doc)));
    expect(h2.size).toBe(h.size);
    let d1 = doc, d2: DiagramDocument = JSON.parse(JSON.stringify(doc));
    while (h.canUndo) {
      d1 = h.undo(d1)!; d2 = h2.undo(d2)!;
      expect(JSON.stringify(d2)).toBe(JSON.stringify(JSON.parse(JSON.stringify(d1))));
    }
  });
});
it('live ops: a patch from one editor composes onto a diverged copy (different nodes)', () => {
  const base = { id: 'd', pages: [{ id: 'p', nodes: [{ id: 'a', x: 0 }, { id: 'b', x: 0 }] }] } as unknown as J;
  const alice = JSON.parse(JSON.stringify(base)) as J & { pages: { nodes: { id: string; x: number }[] }[] };
  alice.pages[0].nodes[0].x = 111; // Alice moves node a
  const bob = JSON.parse(JSON.stringify(base)) as J & { pages: { nodes: { id: string; x: number }[] }[] };
  bob.pages[0].nodes[1].x = 222; // Bob moved node b meanwhile
  const patch = diffValue(base, alice as unknown as J);
  const merged = applyPatch(bob as unknown as J, patch) as unknown as typeof bob;
  expect(merged.pages[0].nodes.find((n) => n.id === 'a')!.x).toBe(111);
  expect(merged.pages[0].nodes.find((n) => n.id === 'b')!.x).toBe(222);
});

