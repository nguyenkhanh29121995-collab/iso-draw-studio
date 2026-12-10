import { unzipSync, strFromU8 } from 'fflate';
import { createEdge, createNode, createPage } from '../model';
import type { DiagramPage } from '../types';

const direct = (parent: Element, name: string) => [...parent.children].find((child) => child.localName === name);
const children = (parent: Element, name: string) => [...parent.children].filter((child) => child.localName === name);
const cell = (shape: Element, name: string) => children(shape, 'Cell').find((item) => item.getAttribute('N') === name);
const number = (shape: Element, name: string, fallback = 0) => {
  const raw = cell(shape, name)?.getAttribute('V');
  const value = raw === null || raw === undefined ? NaN : Number(raw);
  return Number.isFinite(value) ? value : fallback;
};
const text = (element: Element) => direct(element, 'Text')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const parse = (source: string) => {
  const xml = new DOMParser().parseFromString(source, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('Invalid Visio XML.');
  return xml;
};

/** Import the editable shapes and connection graph from the Open Packaging VSDX format. */
export function fromVsdx(bytes: Uint8Array): DiagramPage[] {
  let archive: Record<string, Uint8Array>;
  try { archive = unzipSync(bytes); } catch { throw new Error('Invalid VSDX ZIP package.'); }
  if (Object.values(archive).reduce((size, entry) => size + entry.byteLength, 0) > 80e6) throw new Error('VSDX uncompressed content is too large.');
  const paths = Object.keys(archive).filter((path) => /^visio\/pages\/page\d+\.xml$/i.test(path)).sort((a, b) => Number(a.match(/page(\d+)/i)?.[1]) - Number(b.match(/page(\d+)/i)?.[1]));
  if (!paths.length) throw new Error('No Visio pages found in the VSDX package.');
  const names = archive['visio/pages/pages.xml'] ? children(parse(strFromU8(archive['visio/pages/pages.xml'])).documentElement, 'Page').map((page) => page.getAttribute('Name') ?? '') : [];
  return paths.map((path, index) => {
    const xml = parse(strFromU8(archive[path]));
    const content = xml.documentElement;
    const page = createPage(names[index] || `Visio page ${index + 1}`);
    const height = number(direct(content, 'PageSheet') ?? content, 'PageHeight', 11) * 96;
    const layerId = page.activeLayerId;
    const byVisioId = new Map<string, ReturnType<typeof createNode>>();
    const lines = new Map<string, Element>();
    const visit = (shape: Element, parentX = 0, parentY = 0, parentHeight = height) => {
      const original = shape.getAttribute('ID') ?? '';
      if (shape.getAttribute('Type') === 'Foreign') return;
      const xform = direct(shape, 'XForm') ?? shape;
      const w = Math.max(12, number(xform, 'Width', .9) * 96), h = Math.max(12, number(xform, 'Height', .5) * 96);
      const x = parentX + number(xform, 'PinX', 0) * 96;
      const y = parentY + parentHeight - number(xform, 'PinY', 0) * 96;
      if (shape.getAttribute('OneD') === '1' || direct(shape, 'XForm1D')) { lines.set(original, shape); return; }
      const title = text(shape);
      const node = createNode(title ? 'process' : 'rect', x, y, layerId, {
        transform: { width: w, height: h, rotation: -number(xform, 'Angle', 0) * 180 / Math.PI },
        text: { title }, data: { visioId: original, ...(shape.getAttribute('Master') ? { visioMaster: shape.getAttribute('Master')! } : {}) }
      });
      page.nodes.push(node); byVisioId.set(original, node);
      const nested = direct(shape, 'Shapes');
      if (nested) for (const child of children(nested, 'Shape')) visit(child, x - w / 2, y - h / 2, h);
    };
    const shapes = direct(content, 'Shapes');
    if (shapes) for (const shape of children(shapes, 'Shape')) visit(shape);
    const pairs = new Map<string, { source?: string; target?: string }>();
    const connections = direct(content, 'Connects');
    if (connections) for (const connection of children(connections, 'Connect')) {
      const id = connection.getAttribute('FromSheet') ?? '', to = connection.getAttribute('ToSheet') ?? '';
      if (lines.has(id) && byVisioId.has(to)) {
        const pair = pairs.get(id) ?? {};
        if ((connection.getAttribute('FromCell') ?? '').startsWith('Begin')) pair.source = to;
        else if ((connection.getAttribute('FromCell') ?? '').startsWith('End')) pair.target = to;
        pairs.set(id, pair);
      }
    }
    for (const [id, pair] of pairs) {
      const source = byVisioId.get(pair.source ?? ''), target = byVisioId.get(pair.target ?? '');
      if (source && target && source !== target) page.edges.push(createEdge(source.id, target.id, layerId, { label: text(lines.get(id)!) }));
    }
    return page;
  });
}
