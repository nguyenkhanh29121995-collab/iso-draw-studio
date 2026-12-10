/**
 * Shape libraries: our own JSON format and draw.io's <mxlibrary> files (custom libraries exported
 * from diagrams.net). Pure functions; the app wires them to the file picker.
 */
import { boundsOf, createLayer, createNode, uid } from '../model';
import type { DiagramDocument, DiagramPage, LibraryItem, LibraryRef } from '../types';
import { escAttr } from './xml';
import { fromDrawioXml, inflateDiagram, toDrawioXml } from './drawio';
import { pageToSvg } from './svg';

export interface LibraryFile { isodrawLibrary: 1; name: string; items: { name: string; nodes: LibraryItem['nodes']; edges: LibraryItem['edges'] }[] }

/** Small SVG preview of a library item, as a data URL. */
export function thumbFor(doc: DiagramDocument, item: Pick<LibraryItem, 'nodes' | 'edges'>): string | undefined {
  try {
    const page: DiagramPage = { id: 'thumb', name: 't', layers: [createLayer()], activeLayerId: '', nodes: item.nodes.map((n) => ({ ...n, layerId: '' })), edges: item.edges.map((e) => ({ ...e, layerId: '' })), viewport: { x: 0, y: 0, zoom: 1 }, background: { color: '', grid: false, gridSize: 10 } };
    page.layers[0].id = ''; page.activeLayerId = '';
    const { svg } = pageToSvg(page, doc, { transparent: true, padding: 6 });
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  } catch { return undefined; }
}

export function libraryToJson(lib: LibraryRef): string {
  const f: LibraryFile = { isodrawLibrary: 1, name: lib.name, items: lib.items.map(({ name, nodes, edges }) => ({ name, nodes, edges })) };
  return JSON.stringify(f, null, 1);
}

/** draw.io-compatible library: each item is an uncompressed mxGraphModel. */
export function libraryToDrawio(lib: LibraryRef, doc: DiagramDocument): string {
  const items = lib.items.map((it) => {
    const page: DiagramPage = { id: 'p', name: it.name, layers: [createLayer()], activeLayerId: '', nodes: it.nodes, edges: it.edges, viewport: { x: 0, y: 0, zoom: 1 }, background: { color: '', grid: true, gridSize: 10 } };
    page.activeLayerId = page.layers[0].id;
    for (const n of page.nodes) n.layerId = page.activeLayerId;
    for (const e of page.edges) e.layerId = page.activeLayerId;
    const xml = toDrawioXml({ ...doc, pages: [page] });
    const model = xml.slice(xml.indexOf('<mxGraphModel'), xml.indexOf('</mxGraphModel>') + 15);
    const b = it.nodes.map(boundsOf).reduce((a, r) => ({ w: Math.max(a.w, r.x + r.width), h: Math.max(a.h, r.y + r.height) }), { w: 0, h: 0 });
    return { xml: model, w: Math.round(b.w), h: Math.round(b.h), title: it.name };
  });
  return `<mxlibrary>${escAttr(JSON.stringify(items)).replace(/&quot;/g, '"')}</mxlibrary>`;
}

/** Parse our JSON or a draw.io <mxlibrary>. Returns a library ready to add to the document. */
export async function parseLibrary(text: string, fileName = 'Library', assets: DiagramDocument['assets'] = {}): Promise<LibraryRef> {
  const t = text.trim();
  const name = fileName.replace(/\.(json|xml|drawiolib|mxlibrary)$/i, '').slice(0, 60) || 'Library';
  if (t.startsWith('{')) {
    const f = JSON.parse(t) as Partial<LibraryFile>;
    if (f.isodrawLibrary !== 1 || !Array.isArray(f.items)) throw new Error('Not an Iso Draw library file');
    return { id: uid('lib-'), name: String(f.name || name).slice(0, 60), items: f.items.slice(0, 500).filter((i) => Array.isArray(i.nodes)).map((i) => ({ id: uid('li-'), name: String(i.name ?? 'Item').slice(0, 60), nodes: i.nodes, edges: Array.isArray(i.edges) ? i.edges : [] })) };
  }
  const m = /<mxlibrary>([\s\S]*)<\/mxlibrary>/i.exec(t);
  if (!m) throw new Error('Unrecognised library (expected Iso Draw JSON or a draw.io <mxlibrary> file)');
  const raw = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')) as { xml?: string; data?: string; w?: number; h?: number; title?: string }[];
  const items: LibraryItem[] = [];
  for (const [i, e] of raw.slice(0, 500).entries()) {
    const title = (e.title || `Item ${i + 1}`).slice(0, 60);
    if (e.xml) {
      let xml = e.xml.trim();
      if (!xml.startsWith('<')) xml = await inflateDiagram(xml);
      const pages = await fromDrawioXml(xml.startsWith('<mxGraphModel') ? `<mxfile><diagram name="${escAttr(title)}">${xml}</diagram></mxfile>` : xml);
      const pg = pages[0]; if (!pg || !pg.nodes.length) continue;
      items.push({ id: uid('li-'), name: title, nodes: pg.nodes, edges: pg.edges });
    } else if (e.data && /^data:image\//.test(e.data)) {
      const id = uid('as-');
      assets[id] = { id, mime: e.data.slice(5, e.data.indexOf(';')), dataUrl: e.data, hash: id, width: e.w ?? 80, height: e.h ?? 80 };
      const n = createNode('image', (e.w ?? 80) / 2, (e.h ?? 80) / 2, '', { assetId: id, text: { title }, transform: { width: e.w ?? 80, height: e.h ?? 80 } });
      items.push({ id: uid('li-'), name: title, nodes: [n], edges: [] });
    }
  }
  if (!items.length) throw new Error('The library has no shapes Iso Draw can read');
  return { id: uid('lib-'), name, items };
}
