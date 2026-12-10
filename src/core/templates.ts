/** Seed templates. Each builds a fresh page (new ids every time). */
import { createEdge, createNode, createPage, type EdgeInit, type NodeInit } from './model';
import { fromSql } from './io/text-import';
import { buildShowcase } from './showcase';
import { pageLink } from './subdiagram';
import type { SimStep } from './simulation';
import type { DiagramDocument, DiagramNode, DiagramPage } from './types';

/** A simulation step for the built-in templates (v1.29). */
const simStep = (id: string, title: string, durationMs: number, rest: Partial<SimStep>): SimStep => ({ id, title, durationMs, ...rest });

class PageBuilder {
  page: DiagramPage;
  constructor(name: string) { this.page = createPage(name); }
  get L() { return this.page.layers[0].id; }
  /** cx, cy = centre in px */
  n(type: string, cx: number, cy: number, title: string, o: NodeInit & { parent?: DiagramNode; sub?: string } = {}): DiagramNode {
    const node = createNode(type, cx, cy, this.L, { ...o, text: { title, subtitle: o.sub }, parentId: o.parent?.id });
    if (node.kind === 'container' || node.kind === 'swimlane') this.page.nodes.unshift(node); else this.page.nodes.push(node);
    return node;
  }
  /** container from top-left/size */
  box(type: string, x: number, y: number, w: number, h: number, title: string, o: NodeInit & { parent?: DiagramNode; sub?: string } = {}): DiagramNode {
    return this.n(type, x + w / 2, y + h / 2, title, { ...o, transform: { width: w, height: h, ...o.transform } });
  }
  e(a: DiagramNode, b: DiagramNode, o: EdgeInit = {}) { const e = createEdge(a.id, b.id, this.L, o); this.page.edges.push(e); return e; }
  /** containers must be drawn under their children: keep containers first, outer before inner */
  done(): DiagramPage {
    const depth = (n: DiagramNode) => { let d = 0, p = n.parentId; while (p) { d++; p = this.page.nodes.find((m) => m.id === p)?.parentId; } return d; };
    const zones = this.page.nodes.filter((n) => n.kind === 'container' || n.kind === 'swimlane').sort((a, b) => depth(a) - depth(b));
    this.page.nodes = [...zones, ...this.page.nodes.filter((n) => !zones.includes(n))];
    return this.page;
  }
}

const TEAL = '#0ea59a', PURPLE = '#7a5cc7', ORANGE = '#e0873f', BLUE = '#3d6fd6';


/** Order-to-cash process whose big steps are sub-processes, each drawn on its own page and
 *  linked from the overview (Alt/⌥+click on the canvas, a click in Present mode / HTML). */
function buildSubprocessBundle(): { pages: DiagramPage[]; install: (doc: DiagramDocument) => void } {
  const ov = new PageBuilder('Order to cash — overview');
  const credit = new PageBuilder('Sub-process · Check credit');
  const fulfil = new PageBuilder('Sub-process · Fulfil order');
  const invoice = new PageBuilder('Sub-process · Invoice & payment');
  const sub = (b: PageBuilder, cx: number, cy: number, title: string, target: PageBuilder) => b.n('subprocess', cx, cy, title, {
    sub: 'Sub-process · Alt/⌥+click', link: pageLink(target.page.id), icon: 'layers', tooltip: 'Opens the “' + title + '” sub-process',
    transform: { width: 190, height: 84 }, style: { multiple: true, fill: '#dff7f2', stroke: TEAL },
  });
  const back = (b: PageBuilder) => b.n('text', 190, 30, '↩ Back to the order-to-cash overview', { link: pageLink(ov.page.id), transform: { width: 340, height: 30 }, textStyle: { fontSize: 13, color: TEAL, align: 'left', underline: true } });

  // overview
  {
    const b = ov;
    const s = b.n('terminator', 90, 200, 'Order received');
    const r = b.n('process', 270, 200, 'Validate order');
    const c = sub(b, 480, 200, 'Check credit', credit);
    const d = b.n('decision', 680, 200, 'Approved?');
    const f = sub(b, 920, 200, 'Fulfil order', fulfil);
    const i = sub(b, 1170, 200, 'Invoice & payment', invoice);
    const e = b.n('terminator', 1390, 200, 'Order closed');
    const n = b.n('document', 680, 380, 'Notify customer');
    const x = b.n('terminator', 900, 380, 'Order cancelled', { style: { fill: '#f29c9c' } });
    b.e(s, r, { router: 'straight' }); b.e(r, c, { router: 'straight' }); b.e(c, d, { router: 'straight' });
    b.e(d, f, { router: 'straight', label: 'Yes' }); b.e(f, i, { router: 'straight' }); b.e(i, e, { router: 'straight' });
    b.e(d, n, { router: 'straight', label: 'No', style: { color: '#d8442f' } }); b.e(n, x, { router: 'straight' });
    b.n('note', 300, 380, 'Teal stacked blocks are sub-processes: Alt/⌥+click one to open its own page.', { transform: { width: 300, height: 90 } });
  }
  // check credit
  {
    const b = credit; back(b);
    const s = b.n('terminator', 90, 160, 'Start');
    const p = b.n('process', 270, 160, 'Load customer profile');
    const q = b.n('process', 470, 160, 'Query credit bureau', { icon: 'bank' });
    const sc = b.n('process', 670, 160, 'Compute score', { icon: 'gauge' });
    const d = b.n('decision', 870, 160, 'Score ≥ 650?');
    const ok = b.n('terminator', 1070, 160, 'Approved', { style: { fill: '#a9d98b' } });
    const mr = b.n('process', 870, 340, 'Manual review', { icon: 'user' });
    const d2 = b.n('decision', 1070, 340, 'Reviewer OK?');
    const no = b.n('terminator', 1270, 340, 'Rejected', { style: { fill: '#f29c9c' } });
    b.e(s, p, { router: 'straight' }); b.e(p, q, { router: 'straight' }); b.e(q, sc, { router: 'straight' }); b.e(sc, d, { router: 'straight' });
    b.e(d, ok, { router: 'straight', label: 'Yes' }); b.e(d, mr, { router: 'straight', label: 'No' }); b.e(mr, d2, { router: 'straight' });
    b.e(d2, ok, { label: 'Yes' }); b.e(d2, no, { router: 'straight', label: 'No', style: { color: '#d8442f' } });
  }
  // fulfil order — swimlanes
  {
    const b = fulfil; back(b);
    const sw = b.box('swimlane', 40, 70, 1000, 360, 'Fulfilment', { lanes: [{ id: 'l1', title: 'Warehouse', size: 120 }, { id: 'l2', title: 'Carrier', size: 120 }, { id: 'l3', title: 'Customer', size: 120 }] });
    const pick = b.n('process', 220, 130, 'Pick items', { parent: sw, icon: 'box' });
    const pack = b.n('process', 420, 130, 'Pack & label', { parent: sw, icon: 'package' });
    const ship = b.n('process', 620, 250, 'Ship', { parent: sw, icon: 'truck' });
    const dlv = b.n('process', 820, 250, 'Deliver', { parent: sw, icon: 'pin' });
    const ok = b.n('terminator', 900, 370, 'Delivery confirmed', { parent: sw });
    b.e(pick, pack, { router: 'straight' }); b.e(pack, ship); b.e(ship, dlv, { router: 'straight' }); b.e(dlv, ok);
  }
  // invoice & payment
  {
    const b = invoice; back(b);
    const s = b.n('terminator', 90, 160, 'Start');
    const inv = b.n('process', 280, 160, 'Issue invoice', { icon: 'receipt' });
    const send = b.n('process', 480, 160, 'Send to customer', { icon: 'mail' });
    const wait = b.n('process', 680, 160, 'Wait up to 14 days', { icon: 'clock' });
    const d = b.n('decision', 880, 160, 'Paid?');
    const rec = b.n('process', 1080, 160, 'Record payment', { icon: 'coin' });
    const e = b.n('terminator', 1270, 160, 'Done');
    const rem = b.n('process', 880, 340, 'Send reminder', { icon: 'bell' });
    b.e(s, inv, { router: 'straight' }); b.e(inv, send, { router: 'straight' }); b.e(send, wait, { router: 'straight' }); b.e(wait, d, { router: 'straight' });
    b.e(d, rec, { router: 'straight', label: 'Yes' }); b.e(rec, e, { router: 'straight' });
    b.e(d, rem, { router: 'straight', label: 'No' }); b.e(rem, wait, { label: 'retry', style: { dash: 'dashed' } });
  }
  return { pages: [ov.done(), credit.done(), fulfil.done(), invoice.done()], install: () => undefined };
}

export interface TemplateDef { id: string; name: string; description: string; category: 'architecture' | 'flowchart' | 'general'; icons: string[]; build: () => DiagramPage; buildBundle?: () => { pages: DiagramPage[]; install: (doc: DiagramDocument) => void } }

export const TEMPLATES: TemplateDef[] = [
  {
    id: 'architecture', name: 'System Architecture', description: 'E-commerce platform: clients, API gateway, microservices, data, async workers, platform services.', category: 'architecture', icons: ['gateway', 'box', 'database', 'queue'],
    build: () => {
      const b = new PageBuilder('Overview');
      b.box('text', 40, 30, 520, 44, 'E-commerce Platform Architecture', { sub: 'Scalable • Resilient • Cloud Native', icon: 'stack', textStyle: { fontSize: 22, align: 'left' } });
      const vpc = b.box('container', 190, 150, 1060, 600, 'Production VPC', { icon: 'network', style: { fill: '#f6f3fd', stroke: PURPLE, strokeDash: 'dashed' } });
      b.n('cloud', 330, 150, 'Cloud', { sub: 'Region: us-east-1', transform: { width: 170, height: 90 } });
      const clients = b.box('container', 40, 230, 130, 330, 'Clients', { style: { fill: '#ffffff', stroke: PURPLE, strokeDash: 'solid' } });
      const web = b.n('desktop', 105, 320, 'Web App', { parent: clients }), mob = b.n('phone', 105, 420, 'Mobile App', { parent: clients, transform: { width: 100, height: 80 } }), tp = b.n('thirdparty', 105, 510, 'Third-party App', { parent: clients, transform: { width: 110, height: 70 } });
      const gw = b.n('gateway', 400, 380, 'API Gateway', { parent: vpc, sub: 'Routing • Auth • Rate Limit', tooltip: 'Single entry point for all clients', tags: ['edge'], data: { owner: 'platform-team' } });
      const ms = b.box('container', 620, 250, 380, 300, 'Microservices Cluster', { parent: vpc, sub: '3 Services • Auto Scale', icon: 'box', style: { fill: '#ebe4fa', stroke: PURPLE, strokeDash: 'solid' }, transform: { depth: 60 } });
      const svc = ([['Order Service', 'cart', 'v1.4.0', 340], ['Payment Service', 'card', 'v1.4.0', 410], ['Inventory Service', 'box', 'v1.3.2', 480]] as const).map(([t, ic, v, y]) =>
        b.n('microservice', 810, y, t, { parent: ms, icon: ic, data: { version: v }, sub: v, tags: ['service'], transform: { width: 240, height: 54, z: 60 } }));
      const db = b.n('database', 1150, 330, 'Relational DB', { parent: vpc, sub: 'Orders • Users', style: { fill: '#dff1fb', stroke: BLUE } });
      const cache = b.n('cache', 1150, 470, 'Cache', { parent: vpc, sub: 'Session • Catalog', style: { fill: '#dff1fb', stroke: BLUE } });
      const mq = b.n('queue', 470, 600, 'Message Queue', { parent: vpc, sub: 'Events • Async Jobs' });
      const wk = b.n('worker', 800, 600, 'Worker Service', { parent: vpc, sub: 'Orders • Notifications' });
      const plat = b.box('container', 360, 660, 760, 76, 'Platform Services', { parent: vpc, style: { fill: '#eef8f1', stroke: '#4f9a3a', strokeDash: 'dashed' }, textStyle: { fontSize: 12 } });
      ([['storage2', 'Object Storage', 'Assets • Backups', 'storage', 470], ['monitoring', 'Monitoring', 'Metrics • Alerts', 'chart', 640], ['logging', 'Logging', 'Logs • Traces', 'logs', 810], ['cicd', 'CI / CD', 'Build • Deploy', 'cicd', 980]] as const).forEach(([, t, sub, ic, x]) =>
        b.n('monitoring', x, 708, t, { parent: plat, sub, icon: ic, transform: { width: 150, height: 44 }, textStyle: { fontSize: 12 } }));
      b.box('note', 40, 600, 130, 110, 'Flow\n— Request / Response\n- - Async Event\n- - Data Sync', { textStyle: { fontSize: 11, align: 'left' }, style: { fill: '#fbf8f1' } });
      [web, mob, tp].forEach((c, i) => b.e(c, gw, { label: i === 1 ? 'HTTPS' : undefined, style: { color: PURPLE } }));
      svc.forEach((s) => b.e(gw, s, { style: { color: TEAL } }));
      b.e(svc[0], db, { style: { color: BLUE } }); b.e(svc[1], db, { style: { color: BLUE } });
      b.e(svc[1], cache, { style: { color: TEAL, dash: 'dashed' } }); b.e(svc[2], cache, { style: { color: TEAL, dash: 'dashed' } });
      b.e(gw, mq, { style: { color: ORANGE } }); b.e(mq, wk, { style: { color: ORANGE, dash: 'dashed' }, label: 'async' });
      return b.done();
    }
  },
  {
    id: 'flowchart', name: 'Basic Flowchart', description: 'Login flow with start/end, input, process, decision and error document.', category: 'flowchart', icons: ['play', 'doc', 'branch', 'text'],
    build: () => {
      const b = new PageBuilder('Login flow');
      const s = b.n('terminator', 100, 200, 'Start'), i = b.n('data', 290, 200, 'Enter credentials'), p = b.n('process', 480, 200, 'Check password'), d = b.n('decision', 680, 200, 'Valid?');
      const ok = b.n('terminator', 880, 200, 'Home page'), err = b.n('document', 680, 380, 'Show error');
      b.e(s, i, { router: 'straight' }); b.e(i, p, { router: 'straight' }); b.e(p, d, { router: 'straight' });
      b.e(d, ok, { router: 'straight', label: 'Yes' }); b.e(d, err, { router: 'straight', label: 'No', style: { color: '#d8442f' } }); b.e(err, i, { style: { dash: 'dashed' } });
      return b.done();
    }
  },
  {
    id: 'scaling', name: 'Horizontal Scaling', description: 'Users → load balancer → server pool with one server down (isometric showcase).', category: 'architecture', icons: ['users', 'globe', 'server', 'database'],
    build: () => {
      const b = new PageBuilder('Horizontal scaling');
      b.box('text', 40, 20, 520, 40, 'Vertical vs Horizontal Scaling', { textStyle: { fontSize: 20, align: 'left' } });
      const pool = b.box('container', 470, 90, 180, 460, 'Server pool', { style: { fill: '#ebe4fa', stroke: PURPLE } });
      const u = b.n('crowd', 100, 320, '500,000 users'), lb = b.n('lb', 320, 320, 'Load balancer');
      const servers = [140, 250, 360, 470].map((y, i) => b.n('server', 560, y, `Server ${'ABCD'[i]}`, { parent: pool, meter: i === 1 ? null : [54, 0, 58, 48][i], status: i === 1 ? 'down' : 'ok' }));
      const db = b.n('database', 800, 320, 'Postgres');
      b.e(u, lb, { label: 'HTTPS' }); servers.forEach((s) => b.e(lb, s)); servers.filter((_, i) => i !== 1).forEach((s) => b.e(s, db, { style: { dash: 'dashed' } }));
      return b.done();
    }
  },
  {
    // v1.29: a diagram that already carries its own step simulation — open the Simulation panel and
    // press Preview, then edit the steps like anything else on the page.
    id: 'sim-overload', name: 'Simulation · Overload and scaling',
    description: 'Traffic grows until one server is overloaded, a second one is added, the primary fails over. Six steps, editable.',
    category: 'architecture', icons: ['users', 'server', 'database', 'pulse'],
    build: () => {
      const b = new PageBuilder('Overload and scaling');
      b.box('text', 40, 16, 620, 40, 'Overload and scaling', { textStyle: { fontSize: 20, align: 'left' } });
      const pool = b.box('container', 430, 90, 210, 330, 'Server pool', { style: { fill: '#ebe4fa', stroke: PURPLE } });
      const users = b.n('crowd', 120, 250, 'Users', { count: 40 });
      const lb = b.n('lb', 310, 250, 'Load balancer');
      const web1 = b.n('server', 535, 170, 'Web 1', { parent: pool, meter: 35 });
      const web2 = b.n('server', 535, 330, 'Web 2', { parent: pool, meter: 0, hidden: true });
      // v1.31: a dashed ghost marks the free slot until Web 2 takes it
      const slot = b.n('sim-ghost', 535, 330, 'Free slot', { parent: pool, transform: { width: 110, height: 90, depth: 70 } });
      const db = b.n('database', 790, 250, 'Postgres', { meter: 30 });
      const eUsers = b.e(users, lb, { label: 'HTTPS' });
      const eWeb1 = b.e(lb, web1);
      const eWeb2 = b.e(lb, web2, { style: { dash: 'dashed' } });
      const eDb1 = b.e(web1, db);
      const eDb2 = b.e(web2, db, { style: { dash: 'dashed' } });
      const page = b.done();
      const step = (id: string, title: string, durationMs: number, rest: Partial<SimStep>): SimStep => ({ id, title, durationMs, ...rest });
      page.simulation = {
        version: 1, autoAdvance: true, loop: false, appear: 'rise',
        steps: [
          step('so-1', 'A quiet morning', 4000, {
            tag: { text: 'Normal', tone: 'good' },
            explanation: 'A few hundred requests a minute. One web server answers them all and the database is barely working.',
            metrics: [{ id: 'm1', label: 'Requests/s', value: '120' }, { id: 'm2', label: 'Latency', value: '40 ms', tone: 'good' }],
            changes: [
              { id: 'so-1-a', targetId: web1.id, prop: 'meter', value: 35 },
              { id: 'so-1-b', targetId: users.id, prop: 'count', value: 24 },
            ],
            flows: [{ id: 'so-1-f', route: [eUsers.id, eWeb1.id, eDb1.id], kind: 'request', intervalMs: 1100, speed: 1, onArrival: 'reply', carrier: 'actor', label: 'GET /products', replyLabel: '200 · 18 ms' }],
          }),
          step('so-2', 'Traffic climbs', 4500, {
            tag: { text: 'Peak hour', tone: 'warn' },
            explanation: 'The campaign starts. Requests triple, and the single web server takes all of them.',
            metrics: [{ id: 'm1', label: 'Requests/s', value: '420' }, { id: 'm2', label: 'Latency', value: '180 ms', tone: 'warn' }],
            focusIds: [web1.id],
            changes: [
              { id: 'so-2-a', targetId: users.id, prop: 'count', value: 60 },
              { id: 'so-2-b', targetId: web1.id, prop: 'meter', value: 78 },
              { id: 'so-2-c', targetId: web1.id, prop: 'meter', value: 94, atMs: 2500 },
            ],
            flows: [{ id: 'so-2-f', route: [eUsers.id, eWeb1.id, eDb1.id], kind: 'request', intervalMs: 480, speed: 1.4, onArrival: 'success', label: 'GET /products' }],
          }),
          step('so-3', 'The server is overloaded', 4000, {
            tag: { text: 'Overloaded', tone: 'bad' },
            explanation: 'Web 1 is at its limit. Requests queue up behind it and answers come back slowly.',
            metrics: [{ id: 'm1', label: 'Requests/s', value: '430' }, { id: 'm2', label: 'Latency', value: '1.4 s', tone: 'bad' }, { id: 'm3', label: 'Errors', value: '2%', tone: 'warn' }],
            focusIds: [web1.id],
            callouts: [{ id: 'so-3-c', kind: 'warning', text: 'One machine cannot be made big enough forever. The next step adds a second one instead.' }],
            changes: [{ id: 'so-3-a', targetId: web1.id, prop: 'state', value: 'hot' }],
            // the flow ends at the overloaded server, so its packets wait there in a line
            flows: [{ id: 'so-3-f', route: [eUsers.id, eWeb1.id], kind: 'request', intervalMs: 380, speed: 1, onArrival: 'success', label: 'GET /products', arrivalText: '503 Busy' }],
          }),
          step('so-4', 'A second server joins', 4500, {
            tag: { text: 'Scaling out', tone: 'info' },
            explanation: 'Web 2 starts up and registers with the load balancer, which begins sending it half of the traffic.',
            metrics: [{ id: 'm1', label: 'Requests/s', value: '430' }, { id: 'm2', label: 'Latency', value: '220 ms', tone: 'warn' }],
            focusIds: [web2.id],
            changes: [
              // the connectors reaching Web 2 are drawn first, the server appears when they arrive
              { id: 'so-4-a', targetId: web2.id, prop: 'hidden', value: false, fx: 'draw' },
              { id: 'so-4-z', targetId: slot.id, prop: 'hidden', value: true, fx: 'fade', atMs: 700 },
              { id: 'so-4-b', targetId: web2.id, prop: 'state', value: 'starting' },
              { id: 'so-4-c', targetId: web2.id, prop: 'state', value: 'normal', atMs: 1800 },
              { id: 'so-4-d', targetId: web2.id, prop: 'meter', value: 46, atMs: 1800 },
              { id: 'so-4-e', targetId: web1.id, prop: 'state', value: 'normal', atMs: 2200 },
              { id: 'so-4-f', targetId: web1.id, prop: 'meter', value: 48, atMs: 2200 },
              { id: 'so-4-g', targetId: eWeb2.id, prop: 'line', value: 'normal', atMs: 1800 },
              { id: 'so-4-h', targetId: eDb2.id, prop: 'line', value: 'normal', atMs: 1800 },
            ],
            flows: [{ id: 'so-4-f1', route: [eUsers.id, eWeb2.id], kind: 'request', intervalMs: 700, speed: 1.2, startMs: 1800, onArrival: 'success', label: 'GET /products', arrivalText: '200 OK' }],
          }),
          step('so-5', 'Heartbeats', 3500, {
            tag: { text: 'Health checks', tone: 'neutral' },
            explanation: 'The load balancer asks both servers whether they are alive, a few times a second.',
            changes: [{ id: 'so-5-a', targetId: eWeb1.id, prop: 'line', value: 'heartbeat' }, { id: 'so-5-b', targetId: eWeb2.id, prop: 'line', value: 'heartbeat' }],
            flows: [
              { id: 'so-5-f', route: [eWeb1.id], kind: 'heartbeat', intervalMs: 700, speed: 1, onArrival: 'success' },
              { id: 'so-5-g', route: [eWeb2.id], kind: 'heartbeat', intervalMs: 700, speed: 1, startMs: 350, onArrival: 'success' },
            ],
          }),
          step('so-6', 'Web 1 fails, Web 2 carries on', 5000, {
            tag: { text: 'Failover', tone: 'bad' },
            explanation: 'Web 1 stops answering its heartbeat. The load balancer takes it out of the pool and every request goes to Web 2 — the site stays up.',
            metrics: [{ id: 'm1', label: 'Requests/s', value: '430' }, { id: 'm2', label: 'Latency', value: '260 ms', tone: 'warn' }, { id: 'm3', label: 'Errors', value: '0%', tone: 'good' }],
            focusIds: [web2.id],
            callouts: [{ id: 'so-6-c', kind: 'insight', text: 'Two servers behind one load balancer mean a single failure is a slowdown, not an outage.' }],
            changes: [
              { id: 'so-6-a', targetId: web1.id, prop: 'state', value: 'down' },
              { id: 'so-6-b', targetId: eWeb1.id, prop: 'line', value: 'cut' },
              { id: 'so-6-c2', targetId: eDb1.id, prop: 'line', value: 'cut' },
              { id: 'so-6-d', targetId: eWeb2.id, prop: 'line', value: 'normal' },
              { id: 'so-6-e', targetId: web2.id, prop: 'meter', value: 88, atMs: 1200 },
            ],
            flows: [
              // the heartbeat to Web 1 goes unanswered: it is stopped in front of the dead server
              { id: 'so-6-h', route: [eWeb1.id], kind: 'heartbeat', intervalMs: 800, speed: 1, endMs: 1800 },
              { id: 'so-6-f', route: [eUsers.id, eWeb2.id, eDb2.id], kind: 'request', intervalMs: 520, speed: 1.3, startMs: 900, onArrival: 'reply' },
            ],
          }),
        ],
      };
      return page;
    }
  },
  {
    // v1.29: reads served from a cache, a write that invalidates it, keys that expire, one user's own
    // request, and what happens when the database underneath is gone
    id: 'sim-cache', name: 'Simulation · Cache and database',
    description: 'Cache misses and hits, read-through, a write that invalidates, TTL expiry, one user\'s request and a failed read. Eight steps, editable.',
    category: 'architecture', icons: ['users', 'layers', 'database', 'pulse'],
    build: () => {
      const b = new PageBuilder('Cache and database');
      b.box('text', 40, 16, 620, 40, 'Cache and database', { textStyle: { fontSize: 20, align: 'left' } });
      const users = b.n('crowd', 110, 250, 'Users', { count: 16 });
      const alice = b.n('user', 110, 450, 'Alice', { hidden: true });
      const api = b.n('api', 340, 300, 'API');
      const cache = b.n('cache', 590, 170, 'Redis cache', { sub: 'empty' });
      const db = b.n('database', 590, 420, 'Postgres', { meter: 30 });
      const eU = b.e(users, api, { label: 'GET /profile' });
      const eA = b.e(alice, api);
      const eC = b.e(api, cache);
      const eD = b.e(api, db);
      const page = b.done();
      const hit = (id: string, extra: Partial<SimStep> = {}): SimStep['flows'] => [{ id, route: [eU.id, eC.id], kind: 'request', intervalMs: 450, speed: 1.3, onArrival: 'reply' }, ...(extra.flows ?? [])];
      page.simulation = {
        version: 1, autoAdvance: true, loop: false, appear: 'rise',
        steps: [
          simStep('sc-1', 'A cold cache', 4500, {
            tag: { text: 'Cache miss', tone: 'warn' },
            explanation: 'The cache has just started and holds nothing. Every request asks it first, misses, and goes on to the database.',
            metrics: [{ id: 'm1', label: 'Hit rate', value: '0%', tone: 'warn' }, { id: 'm2', label: 'Latency', value: '120 ms', tone: 'warn' }, { id: 'm3', label: 'DB load', value: '70%' }],
            focusIds: [cache.id],
            changes: [{ id: 'sc-1-a', targetId: db.id, prop: 'meter', value: 70 }],
            flows: [
              { id: 'sc-1-f', route: [eU.id, eC.id], kind: 'request', intervalMs: 1200, speed: 1.2, onArrival: 'fail', label: 'GET cart:42', arrivalText: 'MISS' },
              { id: 'sc-1-g', route: [eU.id, eD.id], kind: 'request', intervalMs: 1200, speed: 1, startMs: 500, onArrival: 'reply' },
            ],
          }),
          simStep('sc-2', 'Read-through fills it', 4000, {
            tag: { text: 'Read-through', tone: 'info' },
            explanation: 'What the database returned is written into the cache on the way back, so the next request for the same key can be answered there.',
            focusIds: [cache.id],
            changes: [{ id: 'sc-2-a', targetId: cache.id, prop: 'sublabel', value: '1,200 keys', atMs: 1800 }, { id: 'sc-2-b', targetId: db.id, prop: 'meter', value: 55 }],
            flows: [{ id: 'sc-2-f', route: [eD.id, eC.id], kind: 'write', intervalMs: 650, speed: 1, onArrival: 'success' }],
          }),
          simStep('sc-3', 'Most reads hit the cache', 4500, {
            tag: { text: 'Cache hit', tone: 'good' },
            explanation: 'Now the answer is already in memory. Requests come back in a few milliseconds and the database is left alone.',
            metrics: [{ id: 'm1', label: 'Hit rate', value: '92%', tone: 'good' }, { id: 'm2', label: 'Latency', value: '8 ms', tone: 'good' }, { id: 'm3', label: 'DB load', value: '12%', tone: 'good' }],
            callouts: [{ id: 'sc-3-c', kind: 'insight', text: 'Nine reads in ten never reach the database — that is what lets it survive the traffic.' }],
            focusIds: [cache.id],
            changes: [{ id: 'sc-3-a', targetId: db.id, prop: 'meter', value: 12 }],
            flows: hit('sc-3-f'),
          }),
          simStep('sc-4', 'A write invalidates the copy', 4500, {
            tag: { text: 'Invalidate', tone: 'info' },
            explanation: 'A user updates their profile. The write goes to the database, and the cached copy of that key is thrown away so nobody reads the old value.',
            focusIds: [db.id, cache.id],
            annotations: [{ id: 'sc-4-n', anchorId: cache.id, text: 'drop user:42', tone: 'warn' }],
            changes: [{ id: 'sc-4-a', targetId: cache.id, prop: 'sublabel', value: '1,199 keys', atMs: 1600 }],
            flows: [
              { id: 'sc-4-f', route: [eU.id, eD.id], kind: 'write', intervalMs: 1600, speed: 1, onArrival: 'success' },
              { id: 'sc-4-g', route: [eC.id], kind: 'invalidate', intervalMs: 1600, speed: 1, startMs: 900 },
            ],
          }),
          simStep('sc-5', 'Keys expire (TTL)', 4000, {
            tag: { text: 'TTL expired', tone: 'warn' },
            explanation: 'Every key lives for ten minutes. When a batch expires together, those reads miss again and the database briefly works harder.',
            metrics: [{ id: 'm1', label: 'Hit rate', value: '60%', tone: 'warn' }, { id: 'm2', label: 'Latency', value: '64 ms', tone: 'warn' }, { id: 'm3', label: 'DB load', value: '48%' }],
            changes: [{ id: 'sc-5-a', targetId: cache.id, prop: 'sublabel', value: 'expired' }, { id: 'sc-5-b', targetId: db.id, prop: 'meter', value: 48 }],
            flows: [
              { id: 'sc-5-f', route: [eU.id, eC.id], kind: 'request', intervalMs: 900, speed: 1.2, onArrival: 'fail', label: 'GET cart:42', arrivalText: 'MISS' },
              { id: 'sc-5-g', route: [eU.id, eD.id], kind: 'request', intervalMs: 900, speed: 1, startMs: 400, onArrival: 'reply' },
            ],
          }),
          simStep('sc-6', 'One user, one request', 4500, {
            tag: { text: 'Alice', tone: 'info' },
            explanation: 'Follow a single request: Alice opens her profile. Her packet goes to the API, finds her entry in the cache and comes straight back.',
            focusIds: [alice.id],
            annotations: [{ id: 'sc-6-n', anchorId: alice.id, text: 'Alice opens her profile', tone: 'info' }],
            changes: [{ id: 'sc-6-a', targetId: alice.id, prop: 'hidden', value: false, fx: 'pop' }, { id: 'sc-6-b', targetId: cache.id, prop: 'sublabel', value: '1,180 keys' }],
            flows: [{ id: 'sc-6-f', route: [eA.id, eC.id], kind: 'request', intervalMs: 20000, speed: .8, startMs: 700, onArrival: 'reply' }],
          }),
          simStep('sc-7', 'The database goes away', 4000, {
            tag: { text: 'Failed read', tone: 'bad' },
            explanation: 'Alice asks for something that is not cached, and the database is down. The read stops at the database and fails.',
            metrics: [{ id: 'm4', label: 'Errors', value: '1', tone: 'bad' }],
            callouts: [{ id: 'sc-7-c', kind: 'warning', text: 'A cache hides a slow database. It does not hide a missing one.' }],
            focusIds: [db.id],
            changes: [{ id: 'sc-7-a', targetId: db.id, prop: 'state', value: 'down' }],
            flows: [{ id: 'sc-7-f', route: [eA.id, eD.id], kind: 'request', intervalMs: 20000, speed: .9, startMs: 400 }],
          }),
          simStep('sc-8', 'What the cache bought', 5000, {
            tag: { text: 'Summary', tone: 'neutral' },
            explanation: 'With the database back, the cache serves most reads again. Compare the two worlds side by side.',
            metrics: [{ id: 'm5', label: 'Without cache', value: '120 ms', tone: 'bad' }, { id: 'm6', label: 'With cache', value: '8 ms', tone: 'good' }, { id: 'm7', label: 'DB reads saved', value: '92%', tone: 'good' }],
            callouts: [{ id: 'sc-8-c', kind: 'tip', text: 'Watch the hit rate and the expiry pattern: spread TTLs so keys do not all expire at once.' }],
            changes: [{ id: 'sc-8-a', targetId: db.id, prop: 'state', value: 'normal' }, { id: 'sc-8-b', targetId: db.id, prop: 'meter', value: 12 }],
            flows: hit('sc-8-f'),
          }),
        ],
      };
      return page;
    }
  },
  {
    // v1.29: consistent hashing with a node joining, then a queue with workers, a poison message
    // and polling compared with push
    id: 'sim-ring-queue', name: 'Simulation · Hash ring and queue',
    description: 'Keys on a hash ring, a node joins and takes over a slice, a queue fed by producers and drained by workers, a poison message and polling vs push. Seven steps, editable.',
    category: 'architecture', icons: ['server', 'queue', 'worker', 'pulse'],
    build: () => {
      const b = new PageBuilder('Hash ring and queue');
      b.box('text', 40, 16, 620, 40, 'Hash ring and queue', { textStyle: { fontSize: 20, align: 'left' } });
      const cx = 330, cy = 330, R = 235;
      // v1.31: the ring itself, as a track under the nodes (its band runs through their centres)
      b.n('sim-ring', cx, cy, '', { transform: { width: 540, height: 540, depth: 4 } });
      const at = (deg: number) => ({ x: cx + R * Math.cos(deg * Math.PI / 180), y: cy + R * Math.sin(deg * Math.PI / 180) });
      const ring = (deg: number, title: string, hidden = false) => { const p = at(deg); return b.n('server', p.x, p.y, title, { transform: { width: 72, height: 72 }, hidden }); };
      const A = ring(-90, 'Node A'), B = ring(0, 'Node B'), C = ring(90, 'Node C'), D = ring(180, 'Node D');
      const E = ring(135, 'Node E', true);
      const router = b.n('router', cx, cy, 'hash(key)');
      const curved = { router: 'curved' as const, style: { dash: 'dashed' as const, arrowEnd: 'none' as const } };
      const ab = b.e(A, B, curved), bc = b.e(B, C, curved), cd = b.e(C, D, curved), da = b.e(D, A, curved);
      const ce = b.e(C, E, curved), ed = b.e(E, D, curved);
      const rB = b.e(router, B, { style: { dash: 'dotted' } }), rE = b.e(router, E, { style: { dash: 'dotted' } });
      const producer = b.n('service', 760, 140, 'Orders API');
      const queue = b.n('queue', 900, 330, 'orders queue', { detailCount: 3 });
      const w1 = b.n('worker', 1070, 220, 'Worker 1');
      const w2 = b.n('worker', 1070, 440, 'Worker 2');
      const dlq = b.n('queue', 900, 560, 'Dead letters', { hidden: true, detailCount: 1 });
      const pq = b.e(producer, queue), q1 = b.e(queue, w1), q2 = b.e(queue, w2), w2d = b.e(w2, dlq, { style: { dash: 'dashed' } });
      const page = b.done();
      page.simulation = {
        version: 1, autoAdvance: true, loop: false, appear: 'rise',
        steps: [
          simStep('sr-1', 'Four nodes on a ring', 4500, {
            tag: { text: 'Consistent hashing', tone: 'info' },
            explanation: 'Every key is hashed to a point on a ring, and belongs to the first node clockwise from that point. Neighbours keep checking that each other are alive.',
            metrics: [{ id: 'm1', label: 'Nodes', value: '4' }, { id: 'm2', label: 'Keys moved', value: '0' }],
            focusIds: [router.id],
            flows: [{ id: 'sr-1-f', route: [ab.id, bc.id, cd.id, da.id], kind: 'heartbeat', intervalMs: 900, speed: 1.2 }],
          }),
          simStep('sr-2', 'A key finds its owner', 4000, {
            tag: { text: 'Lookup', tone: 'neutral' },
            explanation: 'user:42 hashes to a point between A and B, so B owns it. Any server can work that out on its own, without asking a directory.',
            focusIds: [B.id],
            annotations: [{ id: 'sr-2-n', anchorId: B.id, text: 'user:42 → B', tone: 'info' }],
            flows: [{ id: 'sr-2-f', route: [rB.id], kind: 'request', intervalMs: 1400, speed: 1, onArrival: 'success' }],
          }),
          simStep('sr-3', 'Node E joins', 5000, {
            tag: { text: 'Rebalance', tone: 'good' },
            explanation: 'E takes a place on the ring between C and D. Only the keys in that slice move to E; every other key stays where it was.',
            metrics: [{ id: 'm1', label: 'Nodes', value: '5' }, { id: 'm2', label: 'Keys moved', value: '1/5', tone: 'good' }],
            callouts: [{ id: 'sr-3-c', kind: 'insight', text: 'With ordinary hash(key) % N almost every key would move when N changes. On a ring, about 1/N of them do.' }],
            focusIds: [E.id],
            annotations: [{ id: 'sr-3-n', anchorId: E.id, text: 'takes C…D', tone: 'good' }],
            changes: [
              { id: 'sr-3-a', targetId: E.id, prop: 'hidden', value: false, fx: 'draw' },
              { id: 'sr-3-b', targetId: cd.id, prop: 'line', value: 'off', atMs: 700 },
            ],
            flows: [
              { id: 'sr-3-f', route: [ce.id, ed.id], kind: 'heartbeat', intervalMs: 900, speed: 1.2, startMs: 1500 },
              { id: 'sr-3-g', route: [rE.id], kind: 'write', intervalMs: 700, speed: 1, startMs: 1500, onArrival: 'success' },
            ],
          }),
          simStep('sr-4', 'Orders go into a queue', 4000, {
            tag: { text: 'Enqueue', tone: 'info' },
            explanation: 'The Orders API does not wait for orders to be processed. It drops each one in a queue and answers the customer at once.',
            metrics: [{ id: 'm3', label: 'Queue depth', value: '8' }],
            focusIds: [queue.id],
            changes: [{ id: 'sr-4-a', targetId: queue.id, prop: 'detail', value: 6, atMs: 1500 }, { id: 'sr-4-b', targetId: queue.id, prop: 'detail', value: 8, atMs: 3000 }],
            flows: [{ id: 'sr-4-f', route: [pq.id], kind: 'message', intervalMs: 500, speed: 1, onArrival: 'enqueue' }],
          }),
          simStep('sr-5', 'Workers drain it', 4500, {
            tag: { text: 'Dequeue', tone: 'good' },
            explanation: 'Two workers take messages off the front of the queue as fast as they can handle them. Adding a worker drains it faster.',
            metrics: [{ id: 'm3', label: 'Queue depth', value: '2', tone: 'good' }],
            focusIds: [w1.id, w2.id],
            changes: [{ id: 'sr-5-a', targetId: queue.id, prop: 'detail', value: 5, atMs: 1500 }, { id: 'sr-5-b', targetId: queue.id, prop: 'detail', value: 2, atMs: 3500 }],
            flows: [
              { id: 'sr-5-f', route: [q1.id], kind: 'message', intervalMs: 700, speed: 1, onArrival: 'success' },
              { id: 'sr-5-g', route: [q2.id], kind: 'message', intervalMs: 700, speed: 1, startMs: 350, onArrival: 'success' },
            ],
          }),
          simStep('sr-6', 'A poison message', 5000, {
            tag: { text: 'Poison message', tone: 'bad' },
            explanation: 'One order is malformed and crashes Worker 2 every time it is read. After three failed tries it is moved aside to a dead-letter queue so the rest can flow.',
            callouts: [{ id: 'sr-6-c', kind: 'warning', text: 'Without a retry limit, one bad message would block the queue for ever.' }],
            focusIds: [w2.id, dlq.id],
            annotations: [{ id: 'sr-6-n', anchorId: dlq.id, text: 'after 3 failed tries', tone: 'bad' }],
            changes: [
              { id: 'sr-6-a', targetId: w2.id, prop: 'state', value: 'hot', atMs: 400 },
              { id: 'sr-6-b', targetId: dlq.id, prop: 'hidden', value: false, fx: 'pop', atMs: 2600 },
              { id: 'sr-6-c2', targetId: w2.id, prop: 'state', value: 'normal', atMs: 3800 },
            ],
            flows: [
              { id: 'sr-6-f', route: [q2.id], kind: 'error', intervalMs: 850, speed: 1, endMs: 2600, onArrival: 'fail' },
              { id: 'sr-6-g', route: [q2.id, w2d.id], kind: 'error', intervalMs: 20000, speed: 1, startMs: 2700, onArrival: 'enqueue' },
            ],
          }),
          simStep('sr-7', 'Polling or push', 5000, {
            tag: { text: 'Polling vs push', tone: 'neutral' },
            explanation: 'Worker 1 keeps asking "anything for me?" and mostly gets an empty answer. Worker 2 is told when there is work. Same result, far less traffic.',
            metrics: [{ id: 'm4', label: 'Polls / min', value: '60 (empty)', tone: 'warn' }, { id: 'm5', label: 'Push delay', value: '5 ms', tone: 'good' }],
            callouts: [{ id: 'sr-7-c', kind: 'tip', text: 'Long polling sits in between: the worker asks once and the queue holds the answer until there is something to send.' }],
            changes: [{ id: 'sr-7-a', targetId: queue.id, prop: 'detail', value: 0 }],
            flows: [
              { id: 'sr-7-f', route: [q1.id], kind: 'empty', intervalMs: 800, speed: 1, back: true, onArrival: 'reply' },
              { id: 'sr-7-g', route: [q2.id], kind: 'push', intervalMs: 2200, speed: 1, startMs: 800, onArrival: 'success' },
            ],
          }),
        ],
      };
      return page;
    }
  },
  {
    id: 'swimlane', name: 'Swimlane Process', description: 'Order fulfilment across Customer, Shop and Warehouse lanes.', category: 'flowchart', icons: ['lane', 'cart', 'box', 'mail'],
    build: () => {
      const b = new PageBuilder('Order process');
      const sw = b.box('swimlane', 40, 40, 900, 450, 'Order fulfilment', { lanes: [{ id: 'l1', title: 'Customer', size: 150 }, { id: 'l2', title: 'Shop', size: 150 }, { id: 'l3', title: 'Warehouse', size: 150 }] });
      const a = b.n('terminator', 150, 115, 'Place order', { parent: sw }), c = b.n('process', 340, 265, 'Confirm payment', { parent: sw }), d = b.n('decision', 540, 265, 'In stock?', { parent: sw });
      const f = b.n('process', 740, 415, 'Pick & pack', { parent: sw }), m = b.n('process', 540, 115, 'Notify customer', { parent: sw }), z = b.n('terminator', 820, 115, 'Delivered', { parent: sw });
      b.e(a, c); b.e(c, d); b.e(d, f, { label: 'yes' }); b.e(d, m, { label: 'no', style: { dash: 'dashed' } }); b.e(f, z);
      return b.done();
    }
  },
  {
    id: 'network', name: 'Office Network', description: 'Internet, firewall, router, switch, Wi-Fi and devices.', category: 'architecture', icons: ['shield', 'router', 'switch', 'wifi'],
    build: () => {
      const b = new PageBuilder('Office network');
      const lan = b.box('container', 330, 80, 560, 420, 'Office LAN');
      const net = b.n('cloud', 100, 290, 'Internet'), fw = b.n('firewall', 260, 290, 'Firewall'), r = b.n('router', 420, 290, 'Router', { parent: lan }), sw = b.n('switch', 600, 290, 'Switch', { parent: lan });
      const ap = b.n('wifi', 600, 160, 'Wi-Fi', { parent: lan }), pc1 = b.n('desktop', 790, 240, 'PC 1', { parent: lan }), pc2 = b.n('desktop', 790, 360, 'PC 2', { parent: lan }), ph = b.n('phone', 790, 140, 'Phone', { parent: lan, transform: { width: 80, height: 70 } }), nas = b.n('rack', 600, 430, 'NAS', { parent: lan });
      b.e(net, fw); b.e(fw, r); b.e(r, sw); b.e(sw, ap); b.e(sw, pc1); b.e(sw, pc2); b.e(ap, ph, { style: { dash: 'dashed' } }); b.e(sw, nas);
      return b.done();
    }
  },
  {
    id: 'org', name: 'Org Chart', description: 'CEO, three department heads and teams (tree layout).', category: 'general', icons: ['user', 'users', 'branch', 'layers'],
    build: () => {
      const b = new PageBuilder('Organisation');
      const ceo = b.n('rounded', 500, 80, 'CEO', { icon: 'user', style: { fill: '#fff6d6' } });
      const heads = [['CTO', 200], ['CFO', 500], ['COO', 800]].map(([t, x]) => b.n('rounded', x as number, 220, t as string, { icon: 'user' }));
      const teams = [['Engineering', 'QA'], ['Accounting', 'Budget'], ['Operations', 'Support']];
      heads.forEach((h, i) => { b.e(ceo, h, { style: { arrowEnd: 'none', flow: false } }); teams[i].forEach((t, j) => { const m = b.n('rounded', h.transform.x + h.transform.width / 2 + (j ? 80 : -80), 360, t, { transform: { width: 140, height: 56 }, icon: 'users' }); b.e(h, m, { style: { arrowEnd: 'none', flow: false } }); }); });
      return b.done();
    }
  },
  {
    id: 'erd', name: 'Database ERD', description: 'Tables, primary keys and foreign keys generated from SQL.', category: 'general', icons: ['table', 'key', 'database', 'branch'],
    build: () => {
      const p = fromSql(`CREATE TABLE users (id uuid PRIMARY KEY, email text, name text);
CREATE TABLE orders (id uuid PRIMARY KEY, user_id uuid REFERENCES users(id), total numeric, created_at timestamp);
CREATE TABLE products (id uuid PRIMARY KEY, sku text, price numeric);
CREATE TABLE order_items (order_id uuid REFERENCES orders(id), product_id uuid REFERENCES products(id), qty int, PRIMARY KEY (order_id, product_id));`);
      p.name = 'ERD';
      return p;
    }
  },
  {
    id: 'studio-showcase', name: 'Loan Origination Studio',
    description: 'A complete 3-page design: executive journey, underwriting decisions, system architecture, tokens, components, data and timeline.',
    category: 'general', icons: ['chart', 'shield', 'network', 'play'],
    build: () => buildShowcase().pages[0], buildBundle: buildShowcase
  },
  {
    id: 'timeline-journey', name: 'Loan Journey Timeline',
    description: 'Five milestones from application to disbursement, with a playable reveal timeline.',
    category: 'general', icons: ['play', 'branch', 'card', 'chart'],
    build: () => {
      const b = new PageBuilder('Loan Journey Timeline');
      b.page.background = { ...b.page.background, color: '#f8faf9', grid: false };
      b.box('text', 56, 30, 960, 48, 'THE LOAN JOURNEY', { textStyle: { fontSize: 27, bold: true, color: '#003f46', align: 'left' } });
      b.box('text', 56, 83, 950, 36, 'A sample milestone design · open Timeline below to play or edit the animation',
        { textStyle: { fontSize: 13, color: '#626262', align: 'left' } });
      const phases = [
        { day: '01 · INIT', title: 'Application', detail: 'Customer profile received', color: '#2e8790', icon: 'doc', owner: 'SALES', sla: 'Capture & validate' },
        { day: '02 · CHECK', title: 'Credit checks', detail: 'CIC · PCB · CB Score', color: '#55258b', icon: 'shield', owner: 'RISK ENGINE', sla: 'Score & enrich' },
        { day: '03 · DECIDE', title: 'Underwriting', detail: 'Policy · DTI / PTI', color: '#7e54ae', icon: 'branch', owner: 'UNDERWRITING', sla: 'Decision gate' },
        { day: '04 · SIGN', title: 'Offer & signing', detail: 'Accept offer · e-sign', color: '#ad400b', icon: 'card', owner: 'CUSTOMER', sla: 'Review & confirm' },
        { day: '05 · FUND', title: 'Disbursement', detail: 'Funds transferred', color: '#2e8790', icon: 'check', owner: 'OPERATIONS', sla: 'Book & release' }
      ];
      const milestones: DiagramNode[] = [];
      const animated: { node: DiagramNode; at: number }[] = [];
      const stems: ReturnType<PageBuilder['e']>[] = [];
      phases.forEach((phase, i) => {
        const x = 142 + i * 220;
        const at = 480 + i * 1240;
        const day = b.box('text', x - 90, 165, 180, 30, phase.day, {
          textStyle: { fontSize: 13, bold: true, color: phase.color }
        });
        const card = b.box('rounded', x - 92, 220, 184, 112, phase.title, {
          sub: phase.detail, icon: phase.icon,
          style: { fill: '#ffffff', stroke: phase.color, strokeWidth: 2, radius: 14, glow: true, glowColor: phase.color },
          textStyle: { fontSize: 15, bold: true, color: '#003f46' },
          data: { milestone: phase.day, description: phase.detail }
        });
        const dot = b.n('rounded', x, 390, String(i + 1), {
          transform: { width: 44, height: 44, depth: 14 },
          style: { fill: phase.color, stroke: '#ffffff', strokeWidth: 2, radius: 22 },
          textStyle: { fontSize: 17, bold: true, color: '#ffffff' }
        });
        const note = b.box('rounded', x - 92, 470, 184, 85, phase.owner, {
          sub: phase.sla, style: { fill: '#f3f7f6', stroke: phase.color, strokeWidth: 1 },
          textStyle: { fontSize: 12, bold: true, color: '#003f46' }
        });
        milestones.push(dot);
        animated.push(...[day, card, dot, note].map((node) => ({ node, at })));
        stems.push(b.e(card, dot, { router: 'straight', style: { color: phase.color, width: 2, dash: 'dashed', arrowEnd: 'none', flow: false } }));
        stems.push(b.e(dot, note, { router: 'straight', style: { color: phase.color, width: 2, dash: 'dotted', arrowEnd: 'none', flow: false } }));
      });
      const connectors = milestones.slice(1).map((m, i) => b.e(milestones[i], m, {
        router: 'straight', style: { color: '#9bb7b6', width: 4, arrowEnd: 'arrow', flow: true }
      }));
      b.box('text', 56, 610, 970, 42, 'SAMPLE · All steps remain visible. Progress lights each stage and the path in order.',
        { textStyle: { fontSize: 12, color: '#626262', align: 'left' } });
      b.page.timeline = {
        duration: 6500, loop: false,
        tracks: [
          ...animated.map(({ node, at }) => ({ id: `light-${node.id}`, kind: 'spotlight' as const, target: node.id, group: phases[Math.round((at - 480) / 1240)].title,
            keys: [{ at: 0, value: 0 }, { at: Math.max(0, at - 180), value: 0 }, { at: at + 450, value: 1 }] })),
          ...stems.map((edge, i) => ({ id: `light-${edge.id}`, kind: 'spotlight' as const, target: edge.id, group: phases[Math.floor(i / 2)].title,
            keys: [{ at: 0, value: 0 }, { at: 480 + Math.floor(i / 2) * 1240, value: 0 }, { at: 930 + Math.floor(i / 2) * 1240, value: 1 }] })),
          ...connectors.map((edge, i) => ({ id: `light-${edge.id}`, kind: 'spotlight' as const, target: edge.id, group: phases[i + 1].title,
            keys: [{ at: 0, value: 0 }, { at: 930 + i * 1240, value: 0 }, { at: 1720 + i * 1240, value: 1 }] }))
        ]
      };
      return b.done();
    }
  },
  {
    id: 'kubernetes', name: 'Kubernetes Deployment', description: 'Ingress → Services → Deployments with ConfigMap/Secret, grouped in a namespace.', category: 'architecture', icons: ['gateway', 'network', 'container', 'key'],
    build: () => {
      const b = new PageBuilder('Kubernetes');
      const ns = b.box('namespace', 120, 130, 900, 560, 'namespace: shop', { style: { fill: '#f4f8fd', stroke: BLUE, strokeDash: 'dashed' } });
      const ing = b.n('ingress', 560, 200, 'shop-ingress', { parent: ns, sub: 'nginx · TLS' });
      const sweb = b.n('k8ssvc', 360, 320, 'web-svc', { parent: ns, sub: 'ClusterIP :80' });
      const sapi = b.n('k8ssvc', 760, 320, 'api-svc', { parent: ns, sub: 'ClusterIP :8080' });
      const dweb = b.n('deployment', 360, 450, 'web', { parent: ns, sub: '3 replicas', data: { replicas: '3' } });
      const dapi = b.n('deployment', 760, 450, 'api', { parent: ns, sub: '2 replicas', data: { replicas: '2' } });
      const cfg = b.n('configmap', 560, 590, 'app-config', { parent: ns });
      const sec = b.n('secret', 700, 590, 'app-secrets', { parent: ns });
      const dbs = b.n('statefulset', 930, 590, 'postgres', { parent: ns, sub: '1 replica · PVC' });
      b.e(ing, sweb, { label: '/' , style: { color: BLUE } }); b.e(ing, sapi, { label: '/api', style: { color: BLUE } });
      b.e(sweb, dweb, { style: { color: TEAL } }); b.e(sapi, dapi, { style: { color: TEAL } });
      b.e(dapi, cfg, { style: { dash: 'dashed' } }); b.e(dapi, sec, { style: { dash: 'dashed' } });
      b.e(dapi, dbs, { label: 'sql', style: { color: PURPLE } });
      return b.done();
    }
  },
  {
    id: 'cicd', name: 'CI/CD Pipeline', description: 'Git push → build & test → image registry → staging → production with monitoring loop.', category: 'architecture', icons: ['cicd', 'box', 'cloud', 'chart'],
    build: () => {
      const b = new PageBuilder('CI/CD');
      const git = b.n('gitrepo', 130, 300, 'Git Repository', { sub: 'main · PRs' });
      const ci = b.n('cicd', 380, 300, 'CI — Build & Test', { sub: 'lint · unit · e2e' });
      const reg = b.n('registry', 630, 300, 'Image Registry', { sub: 'tags · scan' });
      const stg = b.n('cloud', 880, 180, 'Staging', { sub: 'auto deploy', transform: { width: 170, height: 90 } });
      const prod = b.n('cloud', 880, 420, 'Production', { sub: 'manual approve', transform: { width: 170, height: 90 } });
      const mon = b.n('monitoring', 1120, 300, 'Monitoring', { sub: 'metrics · alerts', transform: { width: 160, height: 60 } });
      b.e(git, ci, { label: 'push' }); b.e(ci, reg, { label: 'image', style: { color: TEAL } });
      b.e(reg, stg, { label: 'deploy', style: { color: BLUE } });
      b.e(reg, prod, { label: 'release', style: { color: ORANGE } });
      b.e(stg, prod, { label: 'promote', style: { dash: 'dashed' } });
      b.e(prod, mon, { style: { color: PURPLE } }); b.e(stg, mon, { style: { color: PURPLE, dash: 'dashed' } });
      b.e(mon, ci, { label: 'feedback', style: { dash: 'dashed' } });
      return b.done();
    }
  },
  {
    id: 'subprocess', name: 'Process with sub-processes',
    description: 'Order to cash on 4 linked pages: an overview whose big steps are sub-process blocks, each opening its own detailed page.',
    category: 'flowchart', icons: ['layers', 'branch', 'link', 'play'],
    build: () => buildSubprocessBundle().pages[0], buildBundle: buildSubprocessBundle
  },
  { id: 'blank', name: 'Blank page', description: 'Start from an empty canvas.', category: 'general', icons: ['frame'], build: () => createPage('Blank') }
];

export const templateById = (id: string) => TEMPLATES.find((t) => t.id === id);
