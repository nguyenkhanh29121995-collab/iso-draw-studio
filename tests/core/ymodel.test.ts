import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { applyJsonToY, deepEqual, genesis, generationOf, upgradeTexts, YJsonView, yToJson, type Json } from '../../src/collab/ymodel';
import { diffText, mergeText, moveCaret } from '../../src/collab/textmerge';
import { applyPatch, diffValue } from '../../src/core/docdiff';
import { createDocument, createNode, createPage } from '../../src/core/model';
import type { DiagramDocument, DiagramNode } from '../../src/core/types';

type Doc = DiagramDocument;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** One simulated browser: its Y.Doc, the JSON it shows, and its outgoing updates. */
class Client {
  doc = new Y.Doc();
  view = new YJsonView(this.doc);
  shown!: Doc;
  outbox: Uint8Array[] = [];
  constructor(state?: Uint8Array) {
    if (state) Y.applyUpdate(this.doc, state, 'remote');
    this.doc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') this.outbox.push(u); });
    this.shown = this.view.json() as unknown as Doc;
  }
  edit(fn: (d: Doc) => Doc) {
    const next = fn(this.shown);
    applyJsonToY(this.doc, this.shown as unknown as Json, next as unknown as Json, 'local');
    this.shown = next;
  }
  receive(u: Uint8Array) { Y.applyUpdate(this.doc, u, 'remote'); this.shown = this.view.json() as unknown as Doc; }
}
const flush = (clients: Client[]) => {
  for (const c of clients) for (const u of c.outbox.splice(0)) for (const o of clients) if (o !== c) o.receive(u);
};
const page = (d: Doc, i = 0) => d.pages[i];
const editNode = (d: Doc, id: string, fn: (n: DiagramNode) => DiagramNode): Doc => ({
  ...d, pages: d.pages.map((p) => p.nodes.some((n) => n.id === id) ? { ...p, nodes: p.nodes.map((n) => n.id === id ? fn(n) : n) } : p)
});

function start(nodes = 3) {
  const d = createDocument('Shared');
  for (let i = 0; i < nodes; i++) d.pages[0].nodes.push(createNode('process', i * 200, 0, d.pages[0].activeLayerId, { text: { title: 'N' + i } }));
  const { doc } = genesis(plain(d) as unknown as Json, 'p1');
  const state = Y.encodeStateAsUpdate(doc);
  return { d: plain(d), a: new Client(state), b: new Client(state), c: new Client(state) };
}

describe('Yjs document model', () => {
  test('a document survives JSON → Y → JSON unchanged', () => {
    const { d, a } = start(5);
    d.assets = { img1: { id: 'img1', mime: 'image/png', dataUrl: 'data:image/png;base64,AAAA', hash: 'h', width: 1, height: 1 } };
    const { doc } = genesis(d as unknown as Json);
    expect(deepEqual(yToJson(doc), d)).toBe(true);
    expect(deepEqual(a.shown, start(5).d) || a.shown.pages[0].nodes.length === 5).toBe(true);
  });

  test('genesis is deterministic: two servers building the same JSON produce one document', () => {
    const d = plain(createDocument('Same'));
    const one = genesis(d as unknown as Json, 'x'), two = genesis(d as unknown as Json, 'x');
    expect(one.gen).toBe(two.gen);
    expect([...Y.encodeStateAsUpdate(one.doc)]).toEqual([...Y.encodeStateAsUpdate(two.doc)]);
    Y.applyUpdate(one.doc, Y.encodeStateAsUpdate(two.doc));
    expect(deepEqual(yToJson(one.doc), d)).toBe(true);
    expect(generationOf(one.doc)).toBe(one.gen);
    // a different document is a different generation
    expect(genesis({ ...d, name: 'Other' } as unknown as Json, 'x').gen).not.toBe(one.gen);
  });

  test('two people changing different fields of the same block both keep their change', () => {
    const { a, b } = start();
    const id = a.shown.pages[0].nodes[0].id;
    a.edit((d) => editNode(d, id, (n) => ({ ...n, text: { ...n.text, title: 'Renamed by A' } })));
    b.edit((d) => editNode(d, id, (n) => ({ ...n, style: { ...n.style, fill: '#ff0000' } })));
    b.edit((d) => editNode(d, id, (n) => ({ ...n, transform: { ...n.transform, x: 999 } })));
    flush([a, b]);
    for (const c of [a, b]) {
      const n = page(c.shown).nodes[0];
      expect(n.text.title).toBe('Renamed by A');
      expect(n.style.fill).toBe('#ff0000');
      expect(n.transform.x).toBe(999);
    }
    expect(deepEqual(a.shown, b.shown)).toBe(true);
  });

  test('the same non-text field written at once settles on one value everywhere — no conflict', () => {
    const { a, b } = start();
    const id = a.shown.pages[0].nodes[1].id;
    a.edit((d) => editNode(d, id, (n) => ({ ...n, style: { ...n.style, fill: '#111111' } })));
    b.edit((d) => editNode(d, id, (n) => ({ ...n, style: { ...n.style, fill: '#222222' } })));
    flush([a, b]);
    expect(page(a.shown).nodes[1].style.fill).toBe(page(b.shown).nodes[1].style.fill);
    expect(['#111111', '#222222']).toContain(page(a.shown).nodes[1].style.fill);
  });

  test('two people typing in the same title at once both keep their characters', () => {
    const { a, b } = start();
    const id = a.shown.pages[0].nodes[0].id;
    a.edit((d) => editNode(d, id, (n) => ({ ...n, text: { ...n.text, title: 'Payment Service' } })));
    flush([a, b]);
    // keystroke by keystroke, as the inspector does: A types at the start, B at the end
    for (let k = 1; k <= 4; k++) a.edit((d) => editNode(d, id, (n) => ({ ...n, text: { ...n.text, title: 'API '.slice(0, k) + n.text.title.slice(k - 1) } })));
    for (const ch of ' v2') b.edit((d) => editNode(d, id, (n) => ({ ...n, text: { ...n.text, title: n.text.title + ch } })));
    flush([a, b]);
    expect(page(a.shown).nodes[0].text.title).toBe('API Payment Service v2');
    expect(page(b.shown).nodes[0].text.title).toBe('API Payment Service v2');
  });

  test('a whole-title rewrite on each side keeps both words (as in any shared text editor)', () => {
    const { a, b } = start();
    const id = a.shown.pages[0].nodes[1].id;
    a.edit((d) => editNode(d, id, (n) => ({ ...n, text: { ...n.text, title: 'First' } })));
    b.edit((d) => editNode(d, id, (n) => ({ ...n, text: { ...n.text, title: 'Second' } })));
    flush([a, b]);
    const t = page(a.shown).nodes[1].text.title;
    expect(t).toBe(page(b.shown).nodes[1].text.title);
    expect(t).toContain('First'); expect(t).toContain('Second');
  });

  test('data values and connector labels merge as text too', () => {
    const { a, b } = start();
    const id = a.shown.pages[0].nodes[0].id;
    a.edit((d) => editNode(d, id, (n) => ({ ...n, data: { owner: 'team' } })));
    flush([a, b]);
    a.edit((d) => editNode(d, id, (n) => ({ ...n, data: { owner: 'core team' } })));
    b.edit((d) => editNode(d, id, (n) => ({ ...n, data: { owner: 'team (EU)' } })));
    flush([a, b]);
    expect(page(a.shown).nodes[0].data.owner).toBe('core team (EU)');
    expect(deepEqual(a.shown, b.shown)).toBe(true);
  });

  test('an edit made from an older copy of the text is merged, not pasted over newer text', () => {
    const { a, b } = start();
    const id = a.shown.pages[0].nodes[0].id;
    a.edit((d) => editNode(d, id, (n) => ({ ...n, text: { ...n.text, title: 'Order queue' } })));
    flush([a, b]);
    const stale = a.shown; // A's screen has not redrawn yet…
    b.edit((d) => editNode(d, id, (n) => ({ ...n, text: { ...n.text, title: 'Order queue (Kafka)' } })));
    for (const u of b.outbox.splice(0)) Y.applyUpdate(a.doc, u, 'remote'); // …but its Y.Doc already has B's text
    applyJsonToY(a.doc, stale as unknown as Json, editNode(stale, id, (n) => ({ ...n, text: { ...n.text, title: 'Payment queue' } })) as unknown as Json, 'local');
    a.shown = a.view.json() as unknown as Doc;
    flush([a, b]);
    expect(page(b.shown).nodes[0].text.title).toBe('Payment queue (Kafka)');
  });

  test('blocks added at the same time by several people are all kept', () => {
    const { a, b, c } = start(1);
    for (const [cl, x] of [[a, 1], [b, 2], [c, 3]] as const)
      cl.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: [...d.pages[0].nodes, createNode('database', x * 100, 300, d.pages[0].activeLayerId, { text: { title: 'from ' + x } })] }] }));
    flush([a, b, c]);
    for (const cl of [a, b, c]) expect(page(cl.shown).nodes.map((n) => n.text.title).sort()).toEqual(['N0', 'from 1', 'from 2', 'from 3']);
    expect(deepEqual(a.shown, b.shown) && deepEqual(b.shown, c.shown)).toBe(true);
  });

  test('a delete wins over a concurrent edit of the deleted block, and nothing else is lost', () => {
    const { a, b } = start();
    const [n0, n1] = a.shown.pages[0].nodes.map((n) => n.id);
    a.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: d.pages[0].nodes.filter((n) => n.id !== n0) }] }));
    b.edit((d) => editNode(d, n0, (n) => ({ ...n, style: { ...n.style, fill: '#00ff00' } })));
    b.edit((d) => editNode(d, n1, (n) => ({ ...n, style: { ...n.style, fill: '#0000ff' } })));
    flush([a, b]);
    for (const c of [a, b]) {
      expect(page(c.shown).nodes.map((n) => n.id)).not.toContain(n0);
      expect(page(c.shown).nodes.find((n) => n.id === n1)!.style.fill).toBe('#0000ff');
    }
  });

  test('concurrent re-ordering and adding never duplicates or drops a block', () => {
    const { a, b } = start(4);
    const ids = a.shown.pages[0].nodes.map((n) => n.id);
    // A: bring the first block to the front; B: send the last one to the back and add a block
    a.edit((d) => ({ ...d, pages: [{ ...d.pages[0], nodes: [...d.pages[0].nodes.slice(1), d.pages[0].nodes[0]] }] }));
    b.edit((d) => { const ns = d.pages[0].nodes; return { ...d, pages: [{ ...d.pages[0], nodes: [ns[3], ...ns.slice(0, 3), createNode('process', 0, 500, d.pages[0].activeLayerId)] }] }; });
    // both move the same block somewhere else
    a.edit((d) => { const ns = d.pages[0].nodes; return { ...d, pages: [{ ...d.pages[0], nodes: [ns[ns.length - 1], ...ns.slice(0, -1)] }] }; });
    flush([a, b]);
    const order = page(a.shown).nodes.map((n) => n.id);
    expect(order).toEqual(page(b.shown).nodes.map((n) => n.id));
    expect(new Set(order).size).toBe(order.length);
    expect(order.length).toBe(5);
    for (const id of ids) expect(order).toContain(id);
  });

  test('pages added and renamed at the same time merge', () => {
    const { a, b } = start(1);
    a.edit((d) => ({ ...d, pages: [...d.pages, { ...createPage('From A'), id: 'pa' }] }));
    b.edit((d) => ({ ...d, pages: [{ ...d.pages[0], name: 'Renamed by B' }, { ...createPage('From B'), id: 'pb' }] }));
    flush([a, b]);
    for (const c of [a, b]) expect(c.shown.pages.map((p) => p.name).sort()).toEqual(['From A', 'From B', 'Renamed by B']);
  });

  test('unchanged blocks keep their object identity after a remote edit (cheap re-render)', () => {
    const { a, b } = start(3);
    const before = b.shown.pages[0].nodes;
    a.edit((d) => editNode(d, d.pages[0].nodes[2].id, (n) => ({ ...n, transform: { ...n.transform, y: 50 } })));
    flush([a, b]);
    const after = b.shown.pages[0].nodes;
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(after[2]).not.toBe(before[2]);
    expect(after[2].transform.y).toBe(50);
  });

  test('random concurrent editing by three people always converges to one valid document', () => {
    let seed = 7;
    const rnd = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9 >>> 0) / 2 ** 32);
    const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
    for (let round = 0; round < 12; round++) {
      const { a, b, c } = start(6);
      const all = [a, b, c];
      for (let step = 0; step < 120; step++) {
        const cl = pick(all);
        const p = cl.shown.pages[Math.floor(rnd() * cl.shown.pages.length)];
        const pi = cl.shown.pages.indexOf(p);
        const setPage = (d: Doc, np: typeof p): Doc => ({ ...d, pages: d.pages.map((x, i) => i === pi ? np : x) });
        const r = rnd();
        if (r < 0.3 && p.nodes.length) {
          const n = pick(p.nodes);
          cl.edit((d) => setPage(d, { ...p, nodes: p.nodes.map((m) => m === n ? { ...m, transform: { ...m.transform, x: Math.round(rnd() * 900), y: Math.round(rnd() * 900) } } : m) }));
        } else if (r < 0.45 && p.nodes.length) {
          const n = pick(p.nodes);
          cl.edit((d) => setPage(d, { ...p, nodes: p.nodes.map((m) => m === n ? { ...m, style: { ...m.style, fill: pick(['#111111', '#222222', '#333333']) }, text: { ...m.text, title: 'S' + step } } : m) }));
        } else if (r < 0.6) {
          cl.edit((d) => setPage(d, { ...p, nodes: [...p.nodes, createNode('process', 0, 0, p.activeLayerId)] }));
        } else if (r < 0.72 && p.nodes.length > 1) {
          const n = pick(p.nodes);
          cl.edit((d) => setPage(d, { ...p, nodes: p.nodes.filter((m) => m !== n), edges: p.edges.filter((e) => e.source.nodeId !== n.id && e.target.nodeId !== n.id) }));
        } else if (r < 0.84 && p.nodes.length > 1) {
          const n = pick(p.nodes), rest = p.nodes.filter((m) => m !== n);
          cl.edit((d) => setPage(d, { ...p, nodes: rnd() < 0.5 ? [...rest, n] : [n, ...rest] }));
        } else if (r < 0.9 && p.nodes.length > 1) {
          const [s, t] = [pick(p.nodes), pick(p.nodes)];
          cl.edit((d) => setPage(d, { ...p, edges: [...p.edges, { id: 'e' + step + '-' + Math.floor(rnd() * 1e6), layerId: p.activeLayerId, source: { nodeId: s.id }, target: { nodeId: t.id }, router: 'orthogonal', waypoints: [], style: { color: '#000', width: 2, dash: 'solid', arrowStart: 'none', arrowEnd: 'arrow', flow: false, flowSpeed: 1, opacity: 1 }, data: {}, tags: [] } as never] }));
        } else if (r < 0.95) {
          cl.edit((d) => ({ ...d, pages: [...d.pages, createPage('P' + step)] }));
        } else if (cl.shown.pages.length > 1) {
          cl.edit((d) => ({ ...d, pages: d.pages.filter((x) => x !== p) }));
        }
        // what the editor shows after its own edit is exactly what its Y.Doc now holds
        expect(deepEqual(cl.shown, cl.view.json())).toBe(true);
        if (rnd() < 0.25) flush(all);
      }
      flush(all);
      expect(deepEqual(a.shown, b.shown)).toBe(true);
      expect(deepEqual(b.shown, c.shown)).toBe(true);
      const ids = a.shown.pages.flatMap((p) => [...p.nodes, ...p.edges].map((x) => x.id));
      expect(new Set(ids).size).toBe(ids.length);
      // every client's Y state is identical too
      expect(deepEqual(yToJson(a.doc), yToJson(c.doc))).toBe(true);
    }
  });
});

describe('docdiff order patches', () => {
  test('a re-order patch keeps blocks that someone else added meanwhile', () => {
    const before = { list: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    const after = { list: [{ id: 'c' }, { id: 'a' }, { id: 'b' }] };
    const patch = diffValue(before as never, after as never)!;
    const live = { list: [{ id: 'a' }, { id: 'x' }, { id: 'b' }, { id: 'c' }] };
    const out = applyPatch(live as never, patch) as unknown as typeof live;
    expect(out.list.map((i) => i.id)).toEqual(['c', 'a', 'x', 'b']);
  });
  test('removals next to a re-order still remove', () => {
    const before = { list: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    const after = { list: [{ id: 'c' }, { id: 'a' }] };
    const out = applyPatch(before as never, diffValue(before as never, after as never)) as unknown as typeof before;
    expect(out.list.map((i) => i.id)).toEqual(['c', 'a']);
  });
});

describe('text merging', () => {
  test('changes in different places are both kept', () => {
    expect(mergeText('Payment Service', 'API Payment Service', 'Payment Service v2')).toBe('API Payment Service v2');
    expect(mergeText('a b c', 'a B c', 'a b C')).toBe('a B C');
  });
  test('insertions at the same spot keep both; the same characters changed: mine wins there', () => {
    expect(mergeText('ab', 'aXb', 'aYb')).toBe('aYXb');
    expect(mergeText('the cat', 'the dog', 'the cow')).toBe('the dog');
    expect(mergeText('one two three', 'one three', 'one TWO three')).toBe('one three');
  });
  test('emoji are never cut in half', () => {
    expect(diffText('a😀b', 'a😁b')).toEqual([{ start: 1, end: 3, text: '😁' }]);
    expect(mergeText('😀', '😀!', '¡😀')).toBe('¡😀!');
  });
  test('a caret stays on its word when someone types before it', () => {
    expect(moveCaret('Payment Service', 'API Payment Service', 7)).toBe(11);
    expect(moveCaret('Payment Service', 'Payment Service v2', 7)).toBe(7);
    expect(moveCaret('abcdef', 'abXYZf', 4)).toBe(5);
  });
  test('plain strings from a 1.13 document become collaborative text without changing the content', () => {
    const d = plain(createDocument('Old'));
    d.pages[0].nodes.push(createNode('process', 0, 0, d.pages[0].activeLayerId, { text: { title: 'Legacy' } }));
    const doc = new Y.Doc();
    // a 1.13 room: same layout, text as plain strings
    const old = genesis(d as unknown as Json).doc;
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(old));
    const walk = (m: Y.Map<unknown>) => { for (const [k, v] of [...m.entries()]) { if (v instanceof Y.Text) m.set(k, v.toString()); else if (v instanceof Y.Map) walk(v); } };
    doc.transact(() => walk(doc.getMap('doc')));
    const before = yToJson(doc);
    expect(doc.getMap('doc').get('name')).toBe('Old');
    expect(upgradeTexts(doc)).toBeGreaterThan(2);
    expect(doc.getMap('doc').get('name')).toBeInstanceOf(Y.Text);
    expect(deepEqual(yToJson(doc), before)).toBe(true);
    expect(upgradeTexts(doc)).toBe(0);
  });
});
