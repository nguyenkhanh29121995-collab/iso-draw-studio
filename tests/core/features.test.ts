import { describe, expect, it } from 'vitest';
import { History } from '../../src/core/history';
import { libraryToDrawio, libraryToJson, parseLibrary } from '../../src/core/io/library';
import { addTextChunks, diagramFromPng, readTextChunks } from '../../src/core/io/png';
import { pageToSvg } from '../../src/core/io/svg';
import { createDocument, createEdge, createNode, foldCollapsed, isNodeVisible, COLLAPSED_HEIGHT } from '../../src/core/model';
import { addNodes, countMatches, dropInto, replaceAllText, setCollapsed } from '../../src/core/ops';
import { POLYS, SHAPES, SHAPE_GROUPS, shapeDef } from '../../src/core/shapes';
import { resolvePlaceholders } from '../../src/core/text';

// 1×1 transparent PNG
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));

describe('shape library', () => {
  it('has 200+ shapes with unique ids, known groups and valid polygons', () => {
    expect(SHAPES.length).toBeGreaterThan(200);
    expect(new Set(SHAPES.map((s) => s.type)).size).toBe(SHAPES.length);
    for (const s of SHAPES) {
      expect(SHAPE_GROUPS as readonly string[]).toContain(s.group);
      expect(s.drawio.length).toBeGreaterThan(3);
      if (s.geom === 'poly') { expect(s.poly!.length).toBeGreaterThan(2); for (const [x, y] of s.poly!) { expect(x).toBeGreaterThanOrEqual(-0.001); expect(x).toBeLessThanOrEqual(1.001); expect(y).toBeGreaterThanOrEqual(-0.001); expect(y).toBeLessThanOrEqual(1.001); } }
    }
    expect(Object.keys(POLYS).length).toBeGreaterThan(40);
  });
  it('applies per-shape defaults and renders every shape to SVG', () => {
    const cls = createNode('umlClass', 0, 0, 'l');
    expect(cls.kind).toBe('table'); expect(cls.columns!.some((c) => c.name === '+ save()')).toBe(true);
    const end = createNode('bpmnEnd', 0, 0, 'l'); expect(end.style.strokeWidth).toBe(4);
    const btn = createNode('uiButton', 0, 0, 'l'); expect(btn.textStyle.color).toBe('#ffffff');
    const doc = createDocument('all'); const pg = doc.pages[0];
    pg.nodes = SHAPES.map((s, i) => createNode(s.type, (i % 20) * 200, Math.floor(i / 20) * 200, pg.layers[0].id));
    const { svg } = pageToSvg(pg, doc);
    expect(svg).toContain('<polygon');
    expect(svg.match(/data-id|<g|<rect|<polygon|<ellipse|<path/g)!.length).toBeGreaterThan(200);
    expect(shapeDef('star').poly).toEqual(POLYS.star5);
  });
});

describe('placeholders', () => {
  it('resolves own data, ancestors, built-ins; keeps unknown keys and %%', () => {
    const doc = createDocument('Shop'); const pg = doc.pages[0]; const l = pg.layers[0].id;
    const c = createNode('container', 0, 0, l, { data: { env: 'prod' } });
    const n = createNode('server', 0, 0, l, { data: { ip: '10.0.0.5' } }); n.parentId = c.id;
    pg.nodes = [c, n];
    expect(resolvePlaceholders('%ip% in %env% (%page%, %project%) %nope% 100%%', n, pg, doc)).toBe('10.0.0.5 in prod (Page 1, Shop) %nope% 100%');
    expect(resolvePlaceholders('no vars', n, pg, doc)).toBe('no vars');
    const svg = pageToSvg({ ...pg, nodes: [{ ...n, parentId: undefined, text: { title: 'IP %ip%' } }] }, doc).svg;
    expect(svg).toContain('IP 10.0.0.5');
  });
});

describe('collapsible containers', () => {
  it('collapse hides children, re-attaches connectors, expand restores size; undoable', () => {
    const h = new History(20);
    let doc = createDocument('c'); const pid = doc.pages[0].id, l = doc.pages[0].layers[0].id;
    const box = createNode('container', 300, 300, l, { transform: { width: 400, height: 300 } });
    const a = createNode('rect', 260, 300, l), b = createNode('rect', 900, 300, l);
    doc = h.execute(doc, addNodes(pid, [box, a, b], [createEdge(a.id, b.id, l, { id: 'e1' })]));
    doc = h.execute(doc, dropInto(pid, [a.id]));
    expect(doc.pages[0].nodes.find((n) => n.id === a.id)!.parentId).toBe(box.id);
    doc = h.execute(doc, setCollapsed(pid, [box.id], true));
    const pg = doc.pages[0], c = pg.nodes.find((n) => n.id === box.id)!;
    expect(c.collapsed).toBe(true); expect(c.transform.height).toBe(COLLAPSED_HEIGHT);
    expect(isNodeVisible(pg, pg.nodes.find((n) => n.id === a.id)!)).toBe(false);
    const folded = foldCollapsed(pg);
    expect(folded.edges[0].source.nodeId).toBe(box.id);
    expect(foldCollapsed(pg)).toBe(folded); // memoised
    doc = h.execute(doc, setCollapsed(pid, [box.id], false));
    expect(doc.pages[0].nodes.find((n) => n.id === box.id)!.transform.height).toBe(300);
    expect(foldCollapsed(doc.pages[0])).toBe(doc.pages[0]);
    doc = h.undo(doc)!; expect(doc.pages[0].nodes.find((n) => n.id === box.id)!.collapsed).toBe(true);
  });
});

describe('find & replace', () => {
  it('replaces across labels with case/whole-word options in one step', () => {
    let doc = createDocument('r'); const pg = doc.pages[0], l = pg.layers[0].id;
    pg.nodes = [createNode('rect', 0, 0, l, { text: { title: 'Order Service', subtitle: 'orders' } }), createNode('rect', 0, 0, l, { text: { title: 'Reorder' }, data: { owner: 'Order team' } })];
    pg.edges = [createEdge(pg.nodes[0].id, pg.nodes[1].id, l, { label: 'order created' })];
    expect(countMatches(doc, 'order')).toBe(4);
    expect(countMatches(doc, 'order', { wholeWord: true })).toBe(2);
    expect(countMatches(doc, 'Order', { matchCase: true, includeData: true })).toBe(2);
    const h = new History(5);
    doc = h.execute(doc, replaceAllText('order', 'Purchase', { wholeWord: true }));
    expect(doc.pages[0].nodes[0].text.title).toBe('Purchase Service');
    expect(doc.pages[0].nodes[1].text.title).toBe('Reorder');
    expect(doc.pages[0].edges[0].label).toBe('Purchase created');
    expect(h.size).toBe(1);
    expect(h.execute(doc, replaceAllText('zzz', 'x'))).toBe(doc);
  });
});

describe('editable PNG', () => {
  it('embeds and reads back our JSON (zTXt) and draw.io XML (tEXt)', async () => {
    const json = JSON.stringify({ hello: 'xin chào', n: 1 });
    const out = await addTextChunks(PNG, [{ keyword: 'isodraw', text: json, compress: true }, { keyword: 'mxfile', text: encodeURIComponent('<mxfile>ồ</mxfile>') }]);
    expect(out.length).toBeGreaterThan(PNG.length);
    const t = await readTextChunks(out);
    expect(t.isodraw).toBe(json);
    expect(decodeURIComponent(t.mxfile)).toBe('<mxfile>ồ</mxfile>');
    expect((await diagramFromPng(out))!.kind).toBe('isodraw');
    // re-embedding replaces instead of duplicating
    const again = await addTextChunks(out, [{ keyword: 'isodraw', text: '{}', compress: true }]);
    expect((await readTextChunks(again)).isodraw).toBe('{}');
    expect(await diagramFromPng(PNG)).toBe(null);
  });
});

describe('shape libraries', () => {
  it('round-trips our JSON and reads draw.io <mxlibrary> files', async () => {
    const doc = createDocument('lib'); const l = doc.pages[0].layers[0].id;
    const lib = { id: 'x', name: 'Mine', items: [{ id: 'i1', name: 'Pair', nodes: [createNode('server', 50, 50, l), createNode('database', 250, 50, l)], edges: [] }] };
    const back = await parseLibrary(libraryToJson(lib));
    expect(back.name).toBe('Mine'); expect(back.items[0].nodes.length).toBe(2);
    const dl = libraryToDrawio(lib, doc);
    expect(dl.startsWith('<mxlibrary>')).toBe(true);
    const fromDl = await parseLibrary(dl, 'Mine.xml');
    expect(fromDl.items[0].name).toBe('Pair');
    expect(fromDl.items[0].nodes.length).toBeGreaterThanOrEqual(2);
    const img = await parseLibrary('<mxlibrary>[{"data":"data:image/png;base64,AAAA","w":40,"h":30,"title":"Logo"}]</mxlibrary>', 'icons.xml', doc.assets);
    expect(img.items[0].nodes[0].kind).toBe('image');
    await expect(parseLibrary('nope')).rejects.toThrow();
  });
});
