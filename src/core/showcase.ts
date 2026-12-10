import { appearance, type Token } from './components';
import { createEdge, createLayer, createNode, createPage, uid, type NodeInit, type EdgeInit } from './model';
import type { DiagramDocument, DiagramEdge, DiagramNode, DiagramPage } from './types';

/** A complete editable demo: journey, underwriting decision and system topology. */
const C = { ink: '#003f46', teal: '#2e8790', purple: '#55258b', violet: '#7e54ae', orange: '#ad400b', lime: '#b9e08d', gray: '#626262', pale: '#eef5f3' };

class Board {
  page: DiagramPage;
  constructor(title: string) {
    this.page = createPage(title);
    this.page.layers[0].name = 'Journey & connections';
    this.page.layers.push(createLayer('Callouts & annotations'));
    this.page.background = { color: '#f7faf9', grid: false, gridSize: 10 };
  }
  node(type: string, x: number, y: number, w: number, h: number, title: string, opts: NodeInit = {}) {
    const n = createNode(type, x + w / 2, y + h / 2, opts.layerId ?? this.page.activeLayerId, {
      ...opts, transform: { width: w, height: h, ...opts.transform }, text: { title, ...opts.text }
    });
    if (n.kind === 'container' || n.kind === 'swimlane') this.page.nodes.unshift(n);
    else this.page.nodes.push(n);
    return n;
  }
  text(x: number, y: number, w: number, title: string, size = 15, color = C.ink) {
    return this.node('text', x, y, w, 36, title, { textStyle: { fontSize: size, color, align: 'left' }, layerId: this.page.layers[1].id });
  }
  card(x: number, y: number, w: number, h: number, title: string, sub: string, fill: string, icon?: string) {
    return this.node('rounded', x, y, w, h, title, {
      icon, text: { subtitle: sub }, style: { fill, stroke: C.teal, strokeWidth: 1.7, radius: 14, bevel: 3, surface: 'satin' },
      textStyle: { fontSize: 15, bold: true, color: C.ink },
      tooltip: `${title} — ${sub}`,
      data: { owner: 'Demo team', state: 'Ready', detail: sub }, tags: ['showcase']
    });
  }
  edge(a: DiagramNode, b: DiagramNode, opts: EdgeInit = {}) {
    const e = createEdge(a.id, b.id, this.page.activeLayerId, { router: 'straight', style: { color: C.teal, width: 2.5, flow: false }, ...opts });
    this.page.edges.push(e);
    return e;
  }
}

export function buildShowcase(): { pages: DiagramPage[]; install: (doc: DiagramDocument) => void } {
  const overview = new Board('01 · Loan Journey');
  const risk = new Board('02 · Risk Decision');
  const systems = new Board('03 · Systems & Data');
  const pages = [overview.page, risk.page, systems.page];
  const primaryToken = `${overview.page.id}:primary`, accentToken = `${overview.page.id}:accent`;
  const fontToken = `${overview.page.id}:font`, heightToken = `${overview.page.id}:height`;
  const componentId = `${overview.page.id}:milestone`;

  overview.text(70, 45, 1240, 'LOAN ORIGINATION  /  EXPERIENCE MAP', 31);
  overview.text(70, 99, 1240, 'A connected sample · timeline, decisions, data, components and 3D architecture', 16, C.gray);
  overview.text(70, 155, 740, '01  /  EXECUTIVE SIGNALS', 18);
  const kpis = [
    ['APPLICATIONS', '12,480', 'Month to date', C.pale],
    ['APPROVAL RATE', '68.4%', 'BOD1 → final decision', '#eee7f8'],
    ['AUTO DECISION', '72%', 'Straight through', '#f7eee7'],
    ['DISBURSEMENT', '₫ 312B', 'Booked this month', '#e8f3eb']
  ];
  kpis.forEach(([name, value, desc, fill], i) => {
    const x = 70 + i * 330;
    const tile = overview.card(x, 202, 306, 119, value, `${name} · ${desc}`, fill);
    tile.tokenLinks = { fill: i === 0 ? primaryToken : i === 3 ? accentToken : undefined, font: fontToken };
    tile.bindings = i === 0 ? { title: { path: 'showcase.applications', fallback: value } }
      : i === 1 ? { title: { path: 'showcase.approvalRate', fallback: value } } : undefined;
    tile.data.metric = name;
  });
  overview.text(70, 354, 800, '02  /  CUSTOMER JOURNEY', 18);
  overview.text(70, 391, 1050, 'Play Timeline: stages and connectors light up while all cards stay visible.', 14, C.gray);
  const stages = [
    ['01 · APPLY', 'Application', 'Sale init · KYC', C.teal, 'doc'],
    ['02 · ENRICH', 'Credit checks', 'CIC · PCB · CB Score', C.purple, 'shield'],
    ['03 · DECIDE', 'Underwriting', 'DTI · PTI · policy', C.violet, 'branch'],
    ['04 · OFFER', 'Loan offer', 'Approved amount · tenor', C.orange, 'card'],
    ['05 · SIGN', 'Contract', 'Customer e-sign', C.teal, 'doc'],
    ['06 · FUND', 'Disbursement', 'Transfer & booking', C.teal, 'check']
  ] as const;
  const journey: DiagramNode[] = [], journeyEdges: DiagramEdge[] = [];
  stages.forEach(([step, title, sub, color, icon], i) => {
    const x = 70 + i * 221;
    const heading = overview.text(x, 440, 200, step, 14, color);
    const card = overview.card(x, 491, 200, 132, title, sub, '#ffffff', icon);
    card.style.stroke = color;
    card.style.glow = true; card.style.glowColor = color;
    card.componentId = componentId;
    card.tokenLinks = { font: fontToken, elevation: heightToken };
    card.actions.push({ id: uid('a-'), trigger: 'click', type: 'focus', target: card.id });
    if (i === 2) {
      card.link = `#page:${risk.page.id}`;
      card.actions.push({ id: uid('a-'), trigger: 'click', type: 'gotoPage', target: risk.page.id });
      card.tooltip = 'Click to open the detailed underwriting decision page';
    }
    if (i === 5) card.link = `#page:${systems.page.id}`;
    journey.push(card);
    // Heading shares the stage highlight, so the whole column tracks progress.
    heading.data.stage = step;
    if (i) journeyEdges.push(overview.edge(journey[i - 1], card, { style: { color: '#94afab', width: 3, flow: true, arrowEnd: 'arrow' }, tooltip: `Stage ${i} → ${i + 1}` }));
  });
  overview.text(70, 670, 850, '03  /  DECISION BRANCHES', 18);
  const pass = overview.card(70, 727, 322, 102, 'APPROVE', 'Offer generated · continue to signing', '#e5f4e8', 'check');
  const review = overview.card(443, 727, 322, 102, 'MANUAL REVIEW', 'Underwriter requests additional evidence', '#fff3df', 'user');
  const reject = overview.card(816, 727, 322, 102, 'REJECT / ABORT', 'Reason captured · notify channel', '#fae8e4', 'close');
  overview.edge(journey[2], pass, { style: { color: '#2e8790', flow: true, width: 2 }, label: 'pass' });
  overview.edge(journey[2], review, { style: { color: C.orange, dash: 'dashed', flow: true }, label: 'return' });
  overview.edge(journey[2], reject, { style: { color: '#bb574a', dash: 'dotted', flow: false }, label: 'fail' });
  pass.actions.push({ id: uid('a-'), trigger: 'click', type: 'highlight', target: journey[4].id });
  review.actions.push({ id: uid('a-'), trigger: 'click', type: 'gotoPage', target: risk.page.id });
  overview.text(70, 884, 1100, '04  /  EXPLORE THE SYSTEM', 18);
  const explore = [
    ['RISK POLICY', 'Score & decision matrix', C.purple, risk.page.id],
    ['SYSTEMS & DATA', 'Events, services and databases', C.teal, systems.page.id],
    ['LIVE DATA', 'Select a metric · Inspector → Data', C.orange, overview.page.id]
  ] as const;
  explore.forEach(([title, sub, color, target], i) => {
    const n = overview.card(70 + i * 443, 936, 414, 96, title, sub, '#ffffff', i === 0 ? 'shield' : i === 1 ? 'network' : 'chart');
    n.style.stroke = color;
    n.link = `#page:${target}`;
    n.actions.push({ id: uid('a-'), trigger: 'click', type: 'gotoPage', target });
  });
  overview.page.comments = [{ id: uid('c-'), nodeId: journey[2].id, x: 520, y: 450, text: 'Try the timeline and click Underwriting to inspect decision detail.', author: 'Studio demo', createdAt: Date.now(), resolved: false, replies: [] }];
  overview.page.guides = [{ id: uid('g-'), axis: 'y', pos: 475 }];
  overview.page.timeline = { duration: 8500, loop: false, tracks: [
    ...journey.flatMap((card, i) => [card, overview.page.nodes.find((n) => n.data.stage === stages[i][0])!].map((node) => ({
      id: uid('track-'), kind: 'spotlight' as const, target: node.id, group: stages[i][1],
      keys: [{ at: 0, value: 0 }, { at: 450 + i * 1350, value: 0 }, { at: 1050 + i * 1350, value: 1 }]
    }))),
    ...journeyEdges.map((edge, i) => ({ id: uid('track-'), kind: 'spotlight' as const, target: edge.id, group: stages[i + 1][1],
      keys: [{ at: 0, value: 0 }, { at: 1050 + i * 1350, value: 0 }, { at: 1800 + i * 1350, value: 1 }] }))
  ] };

  risk.text(65, 40, 1240, 'RISK DECISION  /  UNDERWRITING CONTROL ROOM', 29);
  risk.text(65, 88, 1350, 'A deeper view of score, affordability and routing · use page tabs or Present mode to navigate', 15, C.gray);
  risk.text(65, 148, 750, 'INPUTS → DECISION ENGINE → OUTCOMES', 18);
  const inputs = [
    ['Identity & KYC', 'Name · ID · fraud checks', 'user', C.pale],
    ['CIC / PCB', 'History · obligations · EMI', 'database', '#e9eef9'],
    ['CB Score', 'Rank · score profile', 'chart', '#eee7f8'],
    ['Income & DTI', 'Verified income · PTI', 'card', '#fff0df']
  ].map(([title, sub, icon, fill], i) => risk.card(65, 207 + i * 126, 310, 100, title, sub, fill, icon));
  const engine = risk.node('decision', 615, 345, 190, 155, 'Policy gate', {
    style: { fill: '#efe7fb', stroke: C.purple, strokeWidth: 2.5, glow: true, glowColor: C.violet },
    textStyle: { fontSize: 17, bold: true }, tooltip: 'Score, exclusion and affordability checks'
  });
  inputs.forEach((n, i) => risk.edge(n, engine, { router: 'orthogonal', style: { color: i % 2 ? C.violet : C.teal, flow: true, flowSpeed: .8 }, label: i === 1 ? 'credit history' : undefined }));
  const outcomes = [
    risk.card(1020, 198, 340, 104, 'APPROVE', 'Auto / manual · approved terms', '#e2f3e5', 'check'),
    risk.card(1020, 346, 340, 104, 'RETURN', 'Ask for additional documents', '#fff0dc', 'mail'),
    risk.card(1020, 494, 340, 104, 'REJECT', 'Policy reason + audit trail', '#f9e7e2', 'close')
  ];
  outcomes.forEach((n, i) => risk.edge(engine, n, { router: 'orthogonal', label: ['eligible', 'review', 'ineligible'][i], style: { color: [C.teal, C.orange, '#bb574a'][i], flow: i === 0, dash: i === 1 ? 'dashed' : 'solid' } }));
  risk.text(65, 812, 1320, 'Inspect a shape for style, text, data bindings, actions, animation and reusable components.', 14, C.gray);
  const backRisk = risk.card(65, 716, 330, 76, '← JOURNEY OVERVIEW', 'Return to the experience map', '#ffffff', 'arrow');
  backRisk.link = `#page:${overview.page.id}`;
  backRisk.actions.push({ id: uid('a-'), trigger: 'click', type: 'gotoPage', target: overview.page.id });
  risk.node('table', 535, 682, 825, 172, 'Decision audit', { columns: [
    { name: 'app_code', type: 'varchar', pk: true }, { name: 'stage', type: 'varchar' },
    { name: 'result', type: 'varchar' }, { name: 'decision_at', type: 'timestamp' }
  ], style: { fill: '#ffffff', stroke: C.teal } });

  systems.text(65, 40, 1480, 'SYSTEMS & DATA  /  EVENT DRIVEN ORIGINATION', 29);
  systems.text(65, 88, 1450, 'Three-dimensional services, routes and storage · orbit the canvas and inspect the layers', 15, C.gray);
  const channel = systems.node('container', 65, 175, 420, 544, 'CUSTOMER CHANNELS', { style: { fill: '#eaf3f2', stroke: C.teal, strokeDash: 'dashed' } });
  const core = systems.node('container', 545, 175, 670, 544, 'LOAN ORIGINATION PLATFORM', { style: { fill: '#f1ecf7', stroke: C.purple, strokeDash: 'dashed' } });
  const data = systems.node('container', 1275, 175, 430, 544, 'DATA & INTEGRATION', { style: { fill: '#f9f0e8', stroke: C.orange, strokeDash: 'dashed' } });
  const sale = systems.node('desktop', 125, 279, 145, 104, 'Sales portal', { parentId: channel.id });
  const digital = systems.node('phone', 320, 279, 100, 104, 'Digital app', { parentId: channel.id });
  const crm = systems.node('webapp', 145, 514, 280, 81, 'CRM & telesales', { parentId: channel.id, style: { fill: '#ffffff', stroke: C.teal } });
  const gateway = systems.node('gateway', 581, 276, 225, 108, 'API Gateway', { parentId: core.id, style: { fill: '#dff4f2', stroke: C.teal, bevel: 4 } });
  const master = systems.node('microservice', 865, 279, 265, 90, 'LOS Master', { parentId: core.id, style: { fill: '#e9ddf6', stroke: C.purple, surface: 'metal' }, meter: 72 });
  const queue = systems.node('queue', 597, 494, 236, 86, 'Event queue', { parentId: core.id, style: { fill: '#fff1da', stroke: C.orange } });
  const worker = systems.node('worker', 920, 490, 220, 84, 'Auto task worker', { parentId: core.id, status: 'ok', meter: 48 });
  const db = systems.node('database', 1325, 270, 115, 120, 'Oracle LOS', { parentId: data.id, detailCount: 4 });
  const score = systems.node('service', 1480, 295, 172, 82, 'CB Score', { parentId: data.id, style: { fill: '#eee2fb', stroke: C.violet } });
  const pcb = systems.node('database', 1319, 500, 125, 105, 'PCB', { parentId: data.id, detailCount: 3 });
  const cic = systems.node('service', 1492, 510, 165, 72, 'CIC / R11', { parentId: data.id, style: { fill: '#e7f3f8', stroke: C.teal } });
  [[sale, gateway], [digital, gateway], [crm, gateway], [gateway, master], [master, db], [master, queue], [queue, worker], [worker, score], [worker, pcb], [worker, cic]].forEach(([a, b], i) =>
    systems.edge(a, b, { router: i < 4 ? 'straight' : 'orthogonal', label: i === 5 ? 'publish' : i === 6 ? 'consume' : undefined,
      style: { color: i < 4 ? C.teal : i < 7 ? C.orange : C.purple, width: 2, flow: true, dash: i > 6 ? 'dashed' : 'solid' } }));
  systems.text(65, 755, 1570, 'Select a container to collapse it. Select a connector to edit its route. Switch 2D / 3D in the toolbar.', 14, C.gray);
  const backSystem = systems.card(65, 818, 315, 76, '← JOURNEY OVERVIEW', 'Return to the experience map', '#ffffff', 'arrow');
  backSystem.link = `#page:${overview.page.id}`;
  backSystem.actions.push({ id: uid('a-'), trigger: 'click', type: 'gotoPage', target: overview.page.id });
  systems.page.comments = [{ id: uid('c-'), nodeId: queue.id, x: 650, y: 450, text: 'Kafka / RabbitMQ hand-off: inspect flow speed and connector routing.', author: 'Studio demo', createdAt: Date.now(), resolved: false, replies: [] }];

  return { pages, install: (doc) => {
    const tokens: Token[] = [
      { id: primaryToken, kind: 'fill', name: 'Signal / teal', value: '#e3f2ef' },
      { id: accentToken, kind: 'fill', name: 'Success / mint', value: '#e8f3eb' },
      { id: fontToken, kind: 'font', name: 'Studio mono', value: 'default' },
      { id: heightToken, kind: 'elevation', name: 'Raised milestone', value: 8 }
    ];
    doc.tokens = [...(doc.tokens ?? []), ...tokens];
    doc.components = [...(doc.components ?? []), { id: componentId, name: 'Journey milestone', appearance: appearance(journey[0]) }];
    doc.dataSnapshot = { ...(doc.dataSnapshot ?? {}), showcase: { applications: '12,480', approvalRate: '68.4%', active: true } };
  } };
}
