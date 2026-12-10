/** Fixed diagrams for the visual regression tests (e2e/visual.spec.ts). Built with the app's own
 *  model functions, so they stay valid as the document format evolves. */
import { createDocument, createEdge, createNode, createPage } from '../src/core/model';
import type { DiagramDocument, DiagramNode, DiagramPage } from '../src/core/types';

export interface Scene {
  name: string;
  doc: () => DiagramDocument;
  mode: '2d' | '3d';
  theme?: 'paper' | 'dark' | 'contrast';
  /** move the mouse over this node (by title) before the screenshot */
  hover?: string;
  /** screenshot the whole window instead of only the canvas (popovers live on <body>) */
  fullPage?: boolean;
  wait?: number;
}

function basePage(page: DiagramPage) {
  const L = page.layers[0].id;
  const add = (type: string, x: number, y: number, title: string, init: Parameters<typeof createNode>[4] = {}) => {
    const n = createNode(type, x, y, L, { ...init, text: { title, ...(init.text ?? {}) } });
    page.nodes.push(n); return n;
  };
  return { L, add };
}

function architecture(): DiagramDocument {
  const doc = createDocument('Visual · architecture');
  const page = doc.pages[0]; page.name = 'Architecture';
  const { L, add } = basePage(page);
  const vpc = add('container', 420, 300, 'Production VPC', { transform: { width: 520, height: 300 } });
  const lb = add('lb', 120, 300, 'Load Balancer');
  const api = add('server', 330, 230, 'API');
  const worker = add('server', 330, 370, 'Worker');
  const db = add('database', 560, 300, 'Orders DB');
  const cache = add('cache', 560, 420, 'Cache');
  for (const n of [api, worker, db, cache]) n.parentId = vpc.id;
  const user = add('user', -80, 300, 'Customer');
  const link = (a: DiagramNode, b: DiagramNode, label?: string) => page.edges.push(createEdge(a.id, b.id, L, label ? { label } : {}));
  link(user, lb, 'HTTPS'); link(lb, api); link(api, db, 'SQL'); link(api, cache); link(worker, db);
  return doc;
}

function sketchIcons(): DiagramDocument {
  const doc = createDocument('Visual · sketch & icons');
  const page = doc.pages[0]; page.name = 'Sketch';
  const { add } = basePage(page);
  const a = add('rounded', 0, 0, 'Sketch + icon', { transform: { width: 170, height: 110 } });
  a.icon = 'server'; a.style = { ...a.style, sketch: true };
  const b = add('rounded', 240, 0, 'Multiple + icon', { transform: { width: 170, height: 110 } });
  b.icon = 'database'; b.style = { ...b.style, multiple: true, sketch: true };
  const c = add('rounded', 480, 0, 'Moved icon', { transform: { width: 170, height: 110 } });
  c.icon = 'cloud'; c.iconOffsetX = 40; c.iconOffsetY = -18; c.iconScale = 1.6;
  const d = add('process', 120, 180, 'Plain process');
  d.icon = 'gear';
  return doc;
}

function paperA4(): DiagramDocument {
  const doc = architecture();
  doc.name = 'Visual · paper';
  doc.pages[0].paper = { size: 'A4', orientation: 'landscape', marginMm: 10 };
  return doc;
}

function subProcess(): DiagramDocument {
  const doc = architecture();
  doc.name = 'Visual · sub-process';
  const detail = createPage('Checkout detail');
  const { L, add } = basePage(detail);
  const a = add('process', 0, 0, 'Validate cart'), b = add('process', 220, 0, 'Charge card'), c = add('terminator', 440, 0, 'Done');
  detail.edges.push(createEdge(a.id, b.id, L), createEdge(b.id, c.id, L));
  doc.pages.push(detail);
  const block = doc.pages[0].nodes.find((n) => n.text.title === 'API')!;
  block.link = '#page:' + detail.id;
  return doc;
}

export const SCENES: Scene[] = [
  { name: 'architecture-3d', doc: architecture, mode: '3d' },
  { name: 'architecture-2d', doc: architecture, mode: '2d' },
  { name: 'architecture-dark-3d', doc: architecture, mode: '3d', theme: 'dark' },
  { name: 'hover-container-3d', doc: architecture, mode: '3d', hover: 'Production VPC' },
  { name: 'sketch-icons-3d', doc: sketchIcons, mode: '3d' },
  { name: 'sketch-icons-2d', doc: sketchIcons, mode: '2d' },
  { name: 'paper-a4-3d', doc: paperA4, mode: '3d' },
  { name: 'subprocess-peek', doc: subProcess, mode: '3d', hover: 'API', fullPage: true, wait: 900 },
];
