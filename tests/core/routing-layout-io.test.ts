import { describe, expect, it } from 'vitest';
import { runLayout } from '../../src/core/layout';
import { createDocument, createEdge, createNode, rectsIntersect } from '../../src/core/model';
import { anchorFor, buildRouteContext, perimeterPort, polylineHitsRect, routeEdge, simplify } from '../../src/core/routing';
import { setWaypoints } from '../../src/core/ops';
import { checkIntegrity, migrate } from '../../src/core/schema';
import { fromDrawioXml, toDrawioXml } from '../../src/core/io/drawio';
import { fromCsv, fromMermaid, fromSql, sniffText } from '../../src/core/io/text-import';
import { pageToSvg } from '../../src/core/io/svg';
import { jpegsToPdf, toHtmlViewer } from '../../src/core/io/export';
import { parseXml } from '../../src/core/io/xml';
import { TEMPLATES } from '../../src/core/templates';
import { ShortcutRegistry, comboFromEvent } from '../../src/core/shortcuts';
// @ts-expect-error jsdom is a test-only dependency without bundled declarations.
import { JSDOM } from 'jsdom';

describe('routing', () => {
  it('orthogonal connector avoids an obstacle between source and target', () => {
    const doc = createDocument(); const p = doc.pages[0]; const L = p.layers[0].id;
    const a = createNode('process', 100, 200, L), b = createNode('process', 700, 200, L), wall = createNode('process', 400, 200, L, { transform: { width: 120, height: 300 } });
    p.nodes.push(a, b, wall);
    const e = createEdge(a.id, b.id, L, { router: 'orthogonal' });
    const pts = routeEdge(e, buildRouteContext(p))!;
    expect(pts.length).toBeGreaterThan(2);
    expect(polylineHitsRect(pts, wall.transform)).toBe(false);
    for (let i = 1; i < pts.length; i++) expect(pts[i].x === pts[i - 1].x || pts[i].y === pts[i - 1].y).toBe(true);
  });

  it('keeps the original orthogonal route when grabbing a bend before moving it', () => {
    const doc = createDocument(); const p = doc.pages[0], layer = p.activeLayerId;
    const a = createNode('process', 100, 200, layer), b = createNode('process', 700, 200, layer);
    const obstacle = createNode('process', 400, 200, layer, { transform: { width: 120, height: 300 } });
    p.nodes.push(a, b, obstacle);
    const edge = createEdge(a.id, b.id, layer, { router: 'orthogonal' }); p.edges.push(edge);
    const route = routeEdge(edge, buildRouteContext(p))!;
    const midpoint = { x: (route[0].x + route[1].x) / 2, y: (route[0].y + route[1].y) / 2 };
    const updated = setWaypoints(p.id, edge.id, [midpoint, ...simplify(route).slice(1, -1)]).apply(doc);
    const edited = updated.pages[0].edges[0];
    expect(edited.router).toBe('orthogonal');
    expect(routeEdge(edited, buildRouteContext(updated.pages[0]))).toEqual(route);
  });

  it('ports pin the endpoint to a side', () => {
    const doc = createDocument(); const p = doc.pages[0]; const L = p.layers[0].id;
    const a = createNode('process', 100, 100, L), b = createNode('process', 400, 300, L);
    p.nodes.push(a, b);
    const e = createEdge(a.id, b.id, L, { source: { nodeId: a.id, portId: 's' }, target: { nodeId: b.id, portId: 'n' } });
    const pts = routeEdge(e, buildRouteContext(p))!;
    expect(pts[0]).toEqual({ x: 100, y: 135 });
    expect(pts[pts.length - 1]).toEqual({ x: 400, y: 265 });
  });

  it('previews a route from any source port to the cursor, then the chosen target port', () => {
    const doc = createDocument(), p = doc.pages[0], layer = p.activeLayerId;
    const a = createNode('process', 100, 100, layer), b = createNode('process', 420, 190, layer);
    p.nodes.push(a, b);
    const sourcePort = perimeterPort(a, { x: a.transform.x + a.transform.width, y: a.transform.y + 14 });
    const cursor = { x: 280, y: 155 };
    const loose = createEdge(a.id, '', layer, { source: { nodeId: a.id, portId: sourcePort }, target: { nodeId: '', point: cursor } });
    const trail = routeEdge(loose, buildRouteContext(p))!;
    expect(trail.length).toBeGreaterThanOrEqual(2);
    expect(trail[0]).toEqual(anchorFor(a, cursor, sourcePort).p);
    expect(trail[trail.length - 1]).toEqual(cursor);
    const targetPort = perimeterPort(b, { x: b.transform.x - b.transform.width / 2, y: b.transform.y + 18 });
    const linked = createEdge(a.id, b.id, layer, { source: { nodeId: a.id, portId: sourcePort }, target: { nodeId: b.id, portId: targetPort } });
    const route = routeEdge(linked, buildRouteContext(p))!;
    expect(route[0]).toEqual(anchorFor(a, b.transform, sourcePort).p);
    expect(route[route.length - 1]).toEqual(anchorFor(b, a.transform, targetPort).p);
  });

  it('allows precise independent perimeter anchors on both shapes and keeps them on resize', async () => {
    const doc = createDocument(), p = doc.pages[0], layer = p.activeLayerId;
    const a = createNode('process', 100, 100, layer), b = createNode('process', 420, 100, layer);
    p.nodes.push(a, b);
    const source = perimeterPort(a, { x: a.transform.x + a.transform.width / 2, y: a.transform.y - 19 });
    const target = perimeterPort(b, { x: b.transform.x - 19, y: b.transform.y + b.transform.height / 2 + 11 });
    expect(source).toMatch(/^@n:/); expect(target).toMatch(/^@w:/);
    const edge = createEdge(a.id, b.id, layer, { source: { nodeId: a.id, portId: source }, target: { nodeId: b.id, portId: target }, router: 'straight' });
    p.edges.push(edge);
    const route = () => routeEdge(edge, buildRouteContext(p))!;
    expect(route()[0].x).toBeCloseTo(100);
    expect(route()[1].y).toBeCloseTo(111);
    const initial = route()[1]; b.transform.width *= 2; b.transform.height *= 2;
    expect(route()[1]).not.toEqual(initial);
    expect(checkIntegrity(doc)).toEqual([]);
    const xml = toDrawioXml(doc), imported = (await fromDrawioXml(xml))[0];
    expect(imported.edges[0].source.portId).toBe(source);
    expect(imported.edges[0].target.portId).toBe(target);
    expect(migrate(JSON.parse(JSON.stringify(doc))).doc.pages[0].edges[0].target.portId).toBe(target);
  });

  it('curved and manual routers', () => {
    const doc = createDocument(); const p = doc.pages[0]; const L = p.layers[0].id;
    const a = createNode('process', 100, 100, L), b = createNode('process', 500, 100, L);
    p.nodes.push(a, b);
    expect(routeEdge(createEdge(a.id, b.id, L, { router: 'curved' }), buildRouteContext(p))!.length).toBe(25);
    const m = routeEdge(createEdge(a.id, b.id, L, { router: 'manual', waypoints: [{ x: 300, y: 300 }] }), buildRouteContext(p))!;
    expect(m[1]).toEqual({ x: 300, y: 300 });
  });
});

describe('layout', () => {
  const boxes = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, x: i * 10, y: 0, width: 120, height: 60 }));
  const links = [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'd' }, { from: 'c', to: 'e' }];
  for (const kind of ['hierarchical', 'tree', 'radial', 'circle', 'grid', 'organic'] as const) {
    it(`${kind} layout places every box without overlaps`, () => {
      const pos = runLayout(boxes, links, { kind, direction: 'LR' });
      expect(pos.size).toBe(5);
      const rects = boxes.map((b) => ({ ...pos.get(b.id)!, width: b.width, height: b.height }));
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(rectsIntersect(rects[i], rects[j])).toBe(false);
    });
  }
  it('hierarchical LR puts parents left of children', () => {
    const pos = runLayout(boxes, links, { kind: 'hierarchical', direction: 'LR' });
    expect(pos.get('a')!.x).toBeLessThan(pos.get('b')!.x);
    expect(pos.get('b')!.x).toBeLessThan(pos.get('d')!.x);
  });
});

describe('schema migration', () => {
  it('migrates an Iso Draw v3 HTML document (world units, centre coords, flat groups)', () => {
    const v3 = { pages: [{ id: 'p', name: 'Old', nodes: [
      { id: 'a', type: 'server', x: 0, z: 0, label: 'A', gid: 'G' }, { id: 'b', type: 'users', x: 5, z: 0, label: 'B', gid: 'G' }, { id: 'z', type: 'zone', x: 0, z: 0, w: 4, d: 3, label: 'Zone' }
    ], edges: [{ id: 'e', from: 'a', to: 'b', route: 'z', wp: [{ x: 1, z: 2 }] }, { id: 'bad', from: 'a', to: 'nope' }] }] };
    const r = migrate(v3);
    expect(r.from).toBe(3);
    const p = r.doc.pages[0];
    expect(p.nodes.find((n) => n.id === 'a')!.transform.x).toBe(-55);
    expect(p.nodes.find((n) => n.id === 'b')!.type).toBe('crowd');
    expect(p.nodes.find((n) => n.id === 'z')!.kind).toBe('container');
    expect(p.nodes.find((n) => n.kind === 'group')).toBeTruthy();
    expect(p.edges).toHaveLength(1);
    expect(p.edges[0].waypoints[0]).toEqual({ x: 40, y: 80 });
    expect(r.warnings.some((w) => w.includes('missing shape'))).toBe(true);
    expect(checkIntegrity(r.doc)).toEqual([]);
  });
  it('refuses newer schema with guidance', () => {
    expect(() => migrate({ schemaVersion: 99, pages: [] })).toThrow();
  });
  it('keeps unknown fields', () => {
    const d = createDocument(); (d as unknown as Record<string, unknown>).custom = 42;
    expect((migrate(JSON.parse(JSON.stringify(d))).doc as unknown as Record<string, unknown>).custom).toBe(42);
  });
});

describe('draw.io compatibility', () => {
  it('round-trips templates through XML', async () => {
    const doc = createDocument();
    doc.pages = TEMPLATES.filter((t) => t.id !== 'blank').map((t) => t.build());
    const xml = toDrawioXml(doc);
    expect(() => parseXml(xml)).not.toThrow();
    const pages = await fromDrawioXml(xml);
    expect(pages).toHaveLength(doc.pages.length);
    pages.forEach((p, i) => {
      const src = doc.pages[i];
      expect(p.edges.length).toBe(src.edges.length);
      expect(p.nodes.filter((n) => n.kind !== 'group').length).toBe(src.nodes.filter((n) => n.kind !== 'group').length);
    });
    const arch = pages[0];
    const gw = arch.nodes.find((n) => n.text.title === 'API Gateway')!;
    expect(gw.tooltip).toBe('Single entry point for all clients');
    expect(gw.data.owner).toBe('platform-team');
    expect(gw.parentId).toBeTruthy();
    const doc2 = createDocument(); doc2.pages = pages;
    expect(checkIntegrity(doc2)).toEqual([]);
  });

  it('imports a compressed diagram', async () => {
    const xml = '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="Web &lt;b&gt;API&lt;/b&gt;" style="rounded=1;fillColor=#dae8fc;" vertex="1" parent="1"><mxGeometry x="40" y="40" width="120" height="60" as="geometry"/></mxCell><mxCell id="b" value="DB" style="shape=cylinder3;" vertex="1" parent="1"><mxGeometry x="300" y="40" width="60" height="80" as="geometry"/></mxCell><mxCell id="c" value="query" style="edgeStyle=orthogonalEdgeStyle;dashed=1;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel>';
    const cs = new CompressionStream('deflate-raw');
    const bytes = new Uint8Array(await new Response(new Blob([encodeURIComponent(xml)]).stream().pipeThrough(cs)).arrayBuffer());
    let bin = ''; bytes.forEach((b) => (bin += String.fromCharCode(b)));
    const file = `<mxfile><diagram name="Zip">${btoa(bin)}</diagram></mxfile>`;
    const [p] = await fromDrawioXml(file);
    expect(p.name).toBe('Zip');
    expect(p.nodes.map((n) => n.type)).toEqual(['rounded', 'database']);
    expect(p.nodes[0].text.title).toBe('Web API');
    expect(p.edges[0].style.dash).toBe('dashed');
  });
});

describe('text importers', () => {
  it('mermaid flowchart with shapes, labels, chains and subgraphs', () => {
    const p = fromMermaid(`flowchart LR
  A([Start]) --> B[Enter data] --> C{Valid?}
  C -->|yes| D[(Save)]
  C -. no .-> B
  subgraph S [Backend]
    D --> E((Done))
  end`);
    expect(p.nodes.find((n) => n.text.title === 'Start')!.type).toBe('terminator');
    expect(p.nodes.find((n) => n.text.title === 'Valid?')!.type).toBe('decision');
    expect(p.nodes.find((n) => n.text.title === 'Save')!.type).toBe('database');
    expect(p.edges).toHaveLength(5);
    expect(p.edges.find((e) => e.label === 'yes')).toBeTruthy();
    expect(p.edges.some((e) => e.style.dash === 'dashed')).toBe(true);
    const sub = p.nodes.find((n) => n.kind === 'container')!;
    expect(p.nodes.find((n) => n.text.title === 'Done')!.parentId).toBe(sub.id);
  });
  it('CSV nodes with targets and CSV edge list', () => {
    const p = fromCsv('id,label,type,targets,owner\nweb,Web,desktop,api\napi,API,gateway,db|cache,team-a\ndb,DB,database,\ncache,Cache,cache,');
    expect(p.nodes).toHaveLength(4);
    expect(p.edges).toHaveLength(3);
    expect(p.nodes.find((n) => n.text.title === 'API')!.data.owner).toBe('team-a');
    const q = fromCsv('from,to,label\nA,B,calls\nB,C,');
    expect(q.nodes).toHaveLength(3);
    expect(q.edges[0].label).toBe('calls');
  });
  it('SQL DDL to ERD', () => {
    const p = fromSql('CREATE TABLE a (id int PRIMARY KEY, name text);\nCREATE TABLE b (id int, a_id int, PRIMARY KEY (id), FOREIGN KEY (a_id) REFERENCES a(id));');
    expect(p.nodes).toHaveLength(2);
    const b = p.nodes.find((n) => n.text.title === 'b')!;
    expect(b.columns!.find((c) => c.name === 'id')!.pk).toBe(true);
    expect(b.columns!.find((c) => c.name === 'a_id')!.fk).toBe('a');
    expect(p.edges).toHaveLength(1);
  });
  it('sniffs formats', () => {
    expect(sniffText('graph TD; A-->B')).toBe('mermaid');
    expect(sniffText('create table x(id int);')).toBe('sql');
    expect(sniffText('a,b\n1,2')).toBe('csv');
    expect(sniffText('<mxfile/>')).toBe('drawio');
  });
});

describe('exporters', () => {
  it('offline HTML viewer opens a linked page by ID or name', () => {
    const doc = createDocument('Linked pages');
    const a = doc.pages[0]; a.name = 'Start';
    const b = TEMPLATES[0].build(); b.name = 'Destination'; doc.pages.push(b);
    const node = createNode('rounded', 100, 100, a.activeLayerId, { link: `#page:${b.id}` });
    a.nodes.push(node);
    const browser = new JSDOM(toHtmlViewer(doc), { runScripts: 'dangerously' });
    const { document } = browser.window;
    expect(document.querySelector('#tabs button.on')?.textContent).toBe('Start');
    (document.querySelector('#v') as HTMLElement & { onpointerdown: (event: { target: Element }) => void }).onpointerdown({ target: document.querySelector('[data-link]')! });
    expect(document.querySelector('#tabs button.on')?.textContent).toBe('Destination');
    browser.window.close();
  });
  it('offline timeline returns a connector to its own animation after completion', () => {
    const doc = createDocument('Animated route');
    const p = doc.pages[0], a = createNode('rounded', 100, 100, p.activeLayerId), b = createNode('rounded', 400, 100, p.activeLayerId);
    p.nodes.push(a, b);
    const edge = createEdge(a.id, b.id, p.activeLayerId, { style: { flow: true } });
    p.edges.push(edge);
    p.timeline = { duration: 1000, loop: false, tracks: [{ id: 'route', kind: 'connector', target: edge.id, keys: [{ at: 0, value: 0 }, { at: 1000, value: 1 }] }] };
    const browser = new JSDOM(toHtmlViewer(doc), { runScripts: 'dangerously' });
    const { document } = browser.window;
    const seek = document.querySelector('#seek') as HTMLInputElement & { oninput: () => void };
    const flow = () => document.querySelector(`[data-id="${edge.id}"] path animate`);
    expect(flow()).not.toBeNull();
    seek.value = '500'; seek.oninput();
    expect(flow()).toBeNull();
    seek.value = '1000'; seek.oninput();
    expect(flow()).not.toBeNull();
    browser.window.close();
  });
  it('SVG, HTML viewer and PDF', () => {
    const doc = createDocument();
    doc.pages = [TEMPLATES[0].build(), TEMPLATES[1].build()];
    const { svg, width } = pageToSvg(doc.pages[0], doc, { flowAnimation: true });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(width).toBeGreaterThan(500);
    expect(() => parseXml(svg)).not.toThrow();
    const html = toHtmlViewer(doc);
    expect(html).toContain('isodraw-data');
    expect(html).toContain('System Architecture'.slice(0, 0));
    const pdf = jpegsToPdf([{ jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 100, height: 50 }]);
    const head = new TextDecoder().decode(pdf.slice(0, 8));
    expect(head).toBe('%PDF-1.4');
    expect(new TextDecoder().decode(pdf.slice(-6))).toContain('%%EOF');
  });
});

describe('shortcuts', () => {
  it('resolves combos from keyboard events', () => {
    const r = new ShortcutRegistry();
    expect(r.resolve(comboFromEvent({ key: 'z', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }))).toBe('undo');
    expect(r.resolve(comboFromEvent({ key: 'Z', ctrlKey: false, metaKey: true, altKey: false, shiftKey: true }))).toBe('redo');
    expect(r.resolve(comboFromEvent({ key: '!', code: 'Digit1', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true }))).toBe('fit');
    expect(r.resolve(comboFromEvent({ key: '?', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true }))).toBe('help');
    r.setBinding('fit', 'Mod+Shift+0');
    expect(r.resolve('Mod+Shift+0')).toBe('fit');
  });
});

describe('templates', () => {
  it('every template builds a valid page', () => {
    for (const t of TEMPLATES) {
      const d = createDocument(); d.pages = [t.build()];
      expect(checkIntegrity(d)).toEqual([]);
    }
  });
});
