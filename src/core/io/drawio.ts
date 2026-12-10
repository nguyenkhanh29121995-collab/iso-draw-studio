import { FONTS, fontStack } from '../fonts';
/**
 * draw.io / diagrams.net compatibility — a defined subset:
 *  ✓ multi-page <mxfile>, compressed or plain diagrams
 *  ✓ layers, vertices (common shape styles), groups, containers/swimlanes (nested, relative geometry)
 *  ✓ edges with source/target, waypoints, orthogonal/curved/straight, dashed, arrows, colours, edge labels
 *  ✓ UserObject metadata: label, tooltip, link, tags, custom attributes
 *  ✗ stencils, math, rich HTML formatting (converted to plain text), images by URL
 */
import { createLayer, createPage, DEFAULT_EDGE_STYLE, DEFAULT_PORTS, DEFAULT_STYLE, DEFAULT_TEXT, uid } from '../model';
import { columnPort, parsePerimeterPort } from '../routing';
import { SHAPE_MAP, shapeDef } from '../shapes';
import type { ArrowHead, DiagramDocument, DiagramEdge, DiagramNode, DiagramPage, Id } from '../types';
import { escAttr, findAll, parseXml, type XNode } from './xml';
import { shownColumns } from '../tableLayout';

/* ------------------------------------------------------------------ export */

export function toDrawioXml(doc: DiagramDocument): string {
  let out = `<mxfile host="IsoDrawStudio" agent="Iso Draw Studio" version="5">`;
  for (const p of doc.pages) out += pageXml(p, doc);
  return out + '</mxfile>';
}

const ER_NAME: Partial<Record<ArrowHead, string>> = { one: 'ERone', many: 'ERmany', zeroOne: 'ERzeroToOne', zeroMany: 'ERzeroToMany', oneMany: 'ERoneToMany', oneOne: 'ERmandOne' };
function arrowName(a: ArrowHead) { return ER_NAME[a] ?? (a === 'none' ? 'none' : a === 'triangle' ? 'block' : a === 'diamond' ? 'diamond' : a === 'circle' ? 'oval' : 'classic'); }

function pageXml(p: DiagramPage, doc: DiagramDocument): string {
  let o = `<diagram id="${escAttr(p.id)}" name="${escAttr(p.name)}"><mxGraphModel dx="0" dy="0" grid="${p.background.grid ? 1 : 0}" gridSize="${p.background.gridSize}" guides="1" tooltips="1" connect="1" arrows="1" page="0"${p.background.color ? ` background="${p.background.color}"` : ''}><root><mxCell id="0"/>`;
  for (const l of p.layers) o += `<mxCell id="${escAttr(l.id)}" value="${escAttr(l.name)}" parent="0"${l.visible ? '' : ' visible="0"'}${l.locked ? ' style="locked=1;"' : ''}/>`;
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  // parents must come before children in draw.io
  const ordered: DiagramNode[] = []; const done = new Set<Id>();
  const visit = (n: DiagramNode) => { if (done.has(n.id)) return; if (n.parentId && byId.has(n.parentId)) visit(byId.get(n.parentId)!); done.add(n.id); ordered.push(n); };
  p.nodes.forEach(visit);
  for (const n of ordered) {
    const parent = n.parentId ? byId.get(n.parentId) : undefined;
    const t = n.kind === 'table' && shownColumns(n).length > 10 ? { ...n.transform, height: 30 + shownColumns(n).length * 26 } : n.transform, px = parent ? parent.transform.x : 0, py = parent ? parent.transform.y : 0;
    const def = shapeDef(n.type);
    let st = n.kind === 'group' ? 'group;' : def.drawio;
    if (n.kind !== 'group' && n.kind !== 'text') {
      st += `fillColor=${n.style.fillEnabled ? n.style.fill : 'none'};strokeColor=${n.style.strokeEnabled ? (n.status === 'down' ? '#d8442f' : n.style.stroke) : 'none'};strokeWidth=${n.style.strokeWidth};`;
      if (n.style.gradient) st += `gradientColor=${n.style.gradientTo};`;
      if (n.style.shadow) st += 'shadow=1;';
      if (n.style.strokeDash !== 'solid') st += 'dashed=1;';
      if (n.style.opacity < 1) st += `opacity=${Math.round(n.style.opacity * 100)};`;
      if (n.style.radius && /rounded=1/.test(st)) st += `arcSize=${Math.min(50, Math.round((n.style.radius / Math.min(t.width, t.height)) * 100))};`;
      if (n.style.glow) st += 'glass=1;';
    }
    st += `fontSize=${n.textStyle.fontSize};fontColor=${n.textStyle.color};${n.textStyle.bold || n.textStyle.italic || n.textStyle.underline ? `fontStyle=${(n.textStyle.bold ? 1 : 0) + (n.textStyle.italic ? 2 : 0) + (n.textStyle.underline ? 4 : 0)};` : ''}align=${n.textStyle.align};`;
    if (n.textStyle.fontFamily) st += `fontFamily=${fontStack(n.textStyle.fontFamily).split(',')[0]};`;
    if (n.kind === 'text' && n.textStyle.background && /^#[0-9a-f]{6}$/i.test(n.textStyle.background)) st += `labelBackgroundColor=${n.textStyle.background};`;
    if (n.textStyle.position === 'below' || n.textStyle.position === 'under') st += 'verticalLabelPosition=bottom;verticalAlign=top;';
    if (t.rotation) st += `rotation=${t.rotation};`;
    if (n.locked) st += 'locked=1;';
    const label = n.text.subtitle ? `${n.text.title}\n${n.text.subtitle}` : n.text.title;
    const cell = `<mxCell style="${escAttr(st)}" ${n.kind === 'group' ? 'vertex="1" connectable="0"' : 'vertex="1"'} parent="${escAttr(parent ? parent.id : n.layerId)}"${n.hidden ? ' visible="0"' : ''}><mxGeometry x="${round(t.x - px)}" y="${round(t.y - py)}" width="${round(t.width)}" height="${round(t.height)}" as="geometry"/></mxCell>`;
    const extra = Object.entries(n.data).filter(([k]) => /^[A-Za-z_][\w-]*$/.test(k) && !['id', 'label', 'link', 'tooltip', 'tags', 'placeholders'].includes(k));
    if (n.tooltip || n.link || n.tags.length || extra.length) {
      o += `<UserObject id="${escAttr(n.id)}" label="${escAttr(label)}"${n.tooltip ? ` tooltip="${escAttr(n.tooltip)}"` : ''}${n.link ? ` link="${escAttr(n.link)}"` : ''}${n.tags.length ? ` tags="${escAttr(n.tags.join(' '))}"` : ''}${extra.map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('')}>${cell}</UserObject>`;
    } else o += cell.replace('<mxCell ', `<mxCell id="${escAttr(n.id)}" value="${escAttr(label)}" `);
    if (n.kind === 'table' && n.columns) shownColumns(n).forEach((c, i) => {
      o += `<mxCell id="${escAttr(n.id)}-c${i}" value="${escAttr((c.pk ? 'PK ' : c.fk ? 'FK ' : '') + c.name + ' : ' + c.type)}" style="text;align=left;spacingLeft=6;fontSize=12;" vertex="1" parent="${escAttr(n.id)}"><mxGeometry y="${30 + i * 26}" width="${round(t.width)}" height="26" as="geometry"/></mxCell>`;
    });
    void doc;
  }
  for (const e of p.edges) {
    const s = e.style;
    let st = (e.router === 'orthogonal' ? 'edgeStyle=orthogonalEdgeStyle;rounded=1;' : e.router === 'curved' ? 'curved=1;' : '') + 'html=1;';
    st += `strokeColor=${s.color};strokeWidth=${s.width};endArrow=${arrowName(s.arrowEnd)};startArrow=${arrowName(s.arrowStart)};`;
    if (s.dash !== 'solid') st += `dashed=1;${s.dash === 'dotted' ? 'dashPattern=1 4;' : ''}`;
    if (s.flow) st += 'flowAnimation=1;';
    if (s.opacity < 1) st += `opacity=${Math.round(s.opacity * 100)};`;
    const src = byId.get(e.source.nodeId), tgt = byId.get(e.target.nodeId);
    const port = (n: DiagramNode | undefined, pid: string | undefined, pre: 'exit' | 'entry') => {
      const other = pre === 'exit' ? tgt : src;
      const pt = n && pid ? n.ports.find((q) => q.id === pid) ?? parsePerimeterPort(pid) ?? (other ? columnPort(n, pid, { x: other.transform.x + other.transform.width / 2, y: other.transform.y + other.transform.height / 2 }) : undefined) : undefined; if (!pt) return '';
      const [x, y] = pt.side === 'n' ? [pt.offset, 0] : pt.side === 's' ? [pt.offset, 1] : pt.side === 'w' ? [0, pt.offset] : [1, pt.offset];
      return `${pre}X=${x};${pre}Y=${y};${pre}Dx=0;${pre}Dy=0;`;
    };
    st += port(src, e.source.portId, 'exit') + port(tgt, e.target.portId, 'entry');
    const endpoint = (end: DiagramEdge['source'], name: string) => end.point ? `<mxPoint x="${round(end.point.x)}" y="${round(end.point.y)}" as="${name}Point"/>` : '';
    o += `<mxCell id="${escAttr(e.id)}" value="${escAttr(e.label ?? '')}" style="${escAttr(st)}" edge="1" parent="${escAttr(e.layerId)}"${e.source.nodeId ? ` source="${escAttr(e.source.nodeId)}"` : ''}${e.target.nodeId ? ` target="${escAttr(e.target.nodeId)}"` : ''}><mxGeometry relative="1" as="geometry">${endpoint(e.source, 'source')}${endpoint(e.target, 'target')}${e.waypoints.length ? `<Array as="points">${e.waypoints.map((q) => `<mxPoint x="${round(q.x)}" y="${round(q.y)}"/>`).join('')}</Array>` : ''}</mxGeometry></mxCell>`;
  }
  return o + '</root></mxGraphModel></diagram>';
}
const round = (v: number) => Math.round(v * 100) / 100;

/* ------------------------------------------------------------------ import */

export async function inflateDiagram(b64: string): Promise<string> {
  const bin = Uint8Array.from(atob(b64.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const DS = (globalThis as { DecompressionStream?: new (f: string) => TransformStream }).DecompressionStream;
  if (!DS) throw new Error('This browser cannot decompress draw.io files. Save the file uncompressed (File › Properties › Compressed off).');
  const stream = new Blob([bin]).stream().pipeThrough(new DS('deflate-raw'));
  const text = await new Response(stream).text();
  try { return decodeURIComponent(text); } catch { return text; }
}

export function htmlToText(v: string): string {
  return v.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|li)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\n{2,}/g, '\n').trim();
}

const styleMap = (st: string) => Object.fromEntries(st.split(';').filter(Boolean).map((kv) => { const i = kv.indexOf('='); return i < 0 ? [kv.toLowerCase(), '1'] : [kv.slice(0, i).toLowerCase(), kv.slice(i + 1)]; }));

export function typeFromStyle(st: string, w: number, h: number): string {
  const m = styleMap(st), has = (k: string) => st.toLowerCase().includes(k);
  if (m.isoshape && m.isoshape.startsWith('fa-') && Object.prototype.hasOwnProperty.call(SHAPE_MAP, m.isoshape)) return m.isoshape;
  if (m.text) return 'text';
  if (m.group) return 'group';
  if (has('umlclass') || has('uml.class') || has('uml25.class')) return 'umlClass';
  if (has('umlinterface') || has('uml.interface') || has('uml25.interface')) return 'umlInterface';
  if (has('umlenum') || has('uml.enumeration')) return 'umlEnum';
  if (m.swimlane) return 'swimlane';
  if (m.shape === 'table' || has('shape=table')) return 'table';
  if (m.container === '1') return 'container';
  if (m.shape === 'note' || has('note')) return 'note';
  if (has('cylinder') || has('datastore')) return 'database';
  if (m.rhombus || has('rhombus') || has('decision')) return 'decision';
  if (has('mxgraph.basic.star') || has('shape=star')) return 'star';
  if (has('shape=trapezoid')) return has('direction=west') ? 'manualop' : 'trapezoid';
  if (has('shape=cross') || has('shape=plus')) return 'cross';
  if (has('shape=delay')) return 'delay';
  if (has('shape=display')) return 'display';
  if (has('shape=manualinput')) return 'manualinput';
  if (has('shape=offpageconnector')) return 'offpage';
  if (has('shape=card')) return 'punchcard';
  if (has('shape=looplimit')) return 'loop';
  if (has('shape=sortshape')) return 'sortshape';
  if (has('shape=datastorage')) return 'datastore';
  if (has('shape=step')) return 'chevron';
  if (has('shape=folder')) return 'folder';
  if (has('shape=callout')) return 'callout';
  if (has('shape=doublearrow')) return 'arrow2';
  if (has('shape=component')) return 'umlComponent';
  if (has('shape=umllifeline')) return 'umlLifeline';
  if (has('shape=endstate')) return 'umlFinal';
  if (has('mxgraph.bpmn')) {
    if (has('gateway')) return has('parallel') ? 'bpmnAnd' : has('inclusive') ? 'bpmnOr' : 'bpmnXor';
    if (has('event')) return has('timer') ? 'bpmnTimer' : has('message') ? 'bpmnMsg' : has('intermediate') ? 'bpmnInter' : has('end') ? 'bpmnEnd' : 'bpmnStart';
    return has('usertask') || has('tasktype=user') ? 'bpmnUserTask' : has('servicetask') || has('tasktype=service') ? 'bpmnServiceTask' : has('scripttask') || has('tasktype=script') ? 'bpmnScript' : has('subprocess') ? 'bpmnSub' : 'bpmnTask';
  }
  if (has('mxgraph.mockup')) return has('button') ? 'uiButton' : has('browser') ? 'uiBrowser' : 'uiCard';
  if (has('hexagon')) return 'hexagon';
  if (has('cloud')) return 'cloud';
  if (has('umlactor') || has('actor')) return 'user';
  if (has('parallelogram')) return 'data';
  if (has('shape=document')) return 'document';
  if (has('triangle')) return 'triangle';
  if (m.ellipse || has('ellipse')) return Math.abs(w - h) < 4 ? 'ellipse' : 'ellipse';
  if (has('singlearrow') || has('shape=flexarrow')) return 'arrow';
  if (has('shape=process')) return 'subprocess';
  if (has('terminator') || (m.rounded === '1' && +(m.arcsize ?? 0) >= 40)) return 'terminator';
  if (has('mxgraph.aws') || has('mxgraph.azure') || has('mxgraph.gcp')) return 'service';
  if (has('mxgraph.cisco') || has('mxgraph.network')) return 'router';
  if (m.shape === 'image' || m.image) return 'rounded';
  if (m.rounded === '1') return 'rounded';
  return 'rect';
}

const ARROW: Record<string, ArrowHead> = { none: 'none', classic: 'arrow', open: 'arrow', block: 'triangle', diamond: 'diamond', oval: 'circle', classicthin: 'arrow',
  erone: 'one', ermany: 'many', erzerotoone: 'zeroOne', erzerotomany: 'zeroMany', eronetomany: 'oneMany', ermandone: 'oneOne' };

export async function fromDrawioXml(text: string): Promise<DiagramPage[]> {
  const root = parseXml(text.trim());
  const models: { name: string; m: XNode }[] = [];
  const diagrams = findAll(root, 'diagram');
  if (!diagrams.length) { const m = findAll(root, 'mxGraphModel')[0]; if (m) models.push({ name: 'Imported', m }); }
  for (const d of diagrams) {
    let m = findAll(d, 'mxGraphModel')[0];
    if (!m && d.text.trim()) m = findAll(parseXml(await inflateDiagram(d.text.trim())), 'mxGraphModel')[0];
    if (m) models.push({ name: d.attrs.name || 'Page', m });
  }
  if (!models.length) throw new Error('No diagram found in this file.');
  return models.map(({ name, m }) => convertModel(name, m));
}

function convertModel(name: string, m: XNode): DiagramPage {
  const page = createPage(name.slice(0, 80));
  const cells = findAll(m, 'mxCell');
  const wrapper = (c: XNode) => (c.parent && (c.parent.tag === 'UserObject' || c.parent.tag === 'object') ? c.parent : undefined);
  const idOf = (c: XNode) => c.attrs.id ?? wrapper(c)?.attrs.id ?? uid('x-');
  const valOf = (c: XNode) => c.attrs.value ?? wrapper(c)?.attrs.label ?? '';
  const byId = new Map<string, XNode>(); for (const c of cells) byId.set(idOf(c), c);
  const rootCell = cells.find((c) => !c.attrs.parent);
  const layerCells = cells.filter((c) => c.attrs.parent === (rootCell ? idOf(rootCell) : '0') && c.attrs.vertex !== '1' && c.attrs.edge !== '1');
  const lmap = new Map<string, Id>();
  if (layerCells.length) {
    page.layers = layerCells.map((c, i) => { const l = createLayer(htmlToText(valOf(c)) || (i ? `Layer ${i + 1}` : 'Background')); l.visible = c.attrs.visible !== '0'; l.locked = /locked=1/.test(c.attrs.style ?? ''); lmap.set(idOf(c), l.id); return l; });
    page.activeLayerId = page.layers[0].id;
  }
  const geo = (c: XNode) => { const g = c.children.find((x) => x.tag === 'mxGeometry'); return g ? { x: +g.attrs.x || 0, y: +g.attrs.y || 0, w: +g.attrs.width || 0, h: +g.attrs.height || 0, g } : null; };
  const isVertex = (c?: XNode) => !!c && c.attrs.vertex === '1';
  const abs = (c: XNode) => { const g = geo(c); if (!g) return null; let x = g.x, y = g.y, p = byId.get(c.attrs.parent ?? ''); let k = 0; while (p && isVertex(p) && k++ < 50) { const pg = geo(p); if (pg) { x += pg.x; y += pg.y; } p = byId.get(p.attrs.parent ?? ''); } return { x, y, w: g.w, h: g.h }; };
  const layerFor = (c: XNode): Id => { let p: string | undefined = c.attrs.parent, k = 0; while (p && !lmap.has(p) && k++ < 50) p = byId.get(p)?.attrs.parent; return (p && lmap.get(p)) || page.layers[0].id; };
  const nodeOf = new Map<string, DiagramNode>();
  const tables = new Set<string>();
  for (const c of cells) {
    if (!isVertex(c)) continue;
    const a = abs(c); if (!a) continue;
    const st = c.attrs.style ?? '', sm = styleMap(st);
    const parentCell = byId.get(c.attrs.parent ?? '');
    if (parentCell && tables.has(idOf(parentCell))) { // table row → column
      const t = nodeOf.get(idOf(parentCell))!; const txt = htmlToText(valOf(c));
      const mm = /^(PK|FK)?\s*([^:]+?)\s*(?::\s*(.+))?$/.exec(txt);
      t.columns = [...(t.columns ?? []), { name: mm?.[2] ?? txt, type: mm?.[3] ?? '', pk: mm?.[1] === 'PK', fk: mm?.[1] === 'FK' ? '?' : undefined }];
      continue;
    }
    const type = typeFromStyle(st, a.w, a.h);
    const def = type === 'group' ? shapeDef('rect') : shapeDef(type);
    const rawLabel = valOf(c);
    const label = htmlToText(rawLabel);
    const compact = rawLabel.trim();
    const strong = /^<(b|strong)\b[^>]*>[\s\S]*<\/\1>$/i.test(compact);
    const italic = /^<(i|em)\b[^>]*>[\s\S]*<\/\1>$/i.test(compact);
    const underline = /^<u\b[^>]*>[\s\S]*<\/u>$/i.test(compact);
    const htmlColor = /^(?:<font\b[^>]*\bcolor|<span\b[^>]*color\s*:)\s*=?\s*["']?(#[a-f0-9]{6})/i.exec(compact)?.[1];
    const [title, ...rest] = label.split('\n');
    const w = wrapper(c);
    const fs = +(sm.fontstyle ?? 0);
    const n: DiagramNode = {
      id: idOf(c), type: type === 'group' ? 'group' : def.type, kind: type === 'group' ? 'group' : def.kind, layerId: layerFor(c), parentId: undefined,
      transform: { x: a.x, y: a.y, z: 0, width: a.w || def.w, height: a.h || def.h, depth: def.depth, rotation: +(sm.rotation ?? 0) || 0 },
      style: { ...DEFAULT_STYLE, fill: /^#[0-9a-f]{6}$/i.test(sm.fillcolor ?? '') ? sm.fillcolor : def.fill, fillEnabled: sm.fillcolor !== 'none', stroke: /^#[0-9a-f]{6}$/i.test(sm.strokecolor ?? '') ? sm.strokecolor : DEFAULT_STYLE.stroke,
        strokeEnabled: sm.strokecolor !== 'none', strokeWidth: +(sm.strokewidth ?? 1.5) || 1.5, strokeDash: sm.dashed === '1' ? 'dashed' : 'solid', shadow: sm.shadow === '1',
        gradient: !!sm.gradientcolor && sm.gradientcolor !== 'none', gradientTo: sm.gradientcolor ?? DEFAULT_STYLE.gradientTo, opacity: sm.opacity ? +sm.opacity / 100 : 1 },
      textStyle: { ...DEFAULT_TEXT,
        fontFamily: FONTS.find(([, , stack]) => stack.split(',')[0].toLowerCase() === sm.fontfamily?.toLowerCase())?.[0],
        background: def.kind === 'text' && /^#[0-9a-f]{6}$/i.test(sm.labelbackgroundcolor ?? '') ? sm.labelbackgroundcolor : undefined,
        position: def.labelPos === 'top' ? 'top' : sm.verticallabelposition === 'bottom' ? 'below' : 'inside', fontSize: +(sm.fontsize ?? 13) || 13, bold: strong || (fs & 1) === 1, italic: italic || (fs & 2) === 2, underline: underline || (fs & 4) === 4,
        color: /^#[0-9a-f]{6}$/i.test(sm.fontcolor ?? '') ? sm.fontcolor : htmlColor ?? DEFAULT_TEXT.color, align: (['left', 'center', 'right'].includes(sm.align) ? sm.align : def.kind === 'container' || def.kind === 'swimlane' ? 'left' : 'center') as 'left' | 'center' | 'right', pill: false },
      text: { title: title ?? '', subtitle: rest.join('\n') || undefined }, icon: def.icon, ports: type === 'group' ? [] : DEFAULT_PORTS(),
      data: {}, tags: [], actions: [], locked: sm.locked === '1', hidden: c.attrs.visible === '0', status: 'ok', meter: null,
      lanes: def.kind === 'swimlane' ? [] : undefined, columns: def.kind === 'table' ? [] : undefined
    };
    if (w) {
      if (w.attrs.tooltip) n.tooltip = w.attrs.tooltip;
      if (w.attrs.link && /^https?:\/\//i.test(w.attrs.link)) n.link = w.attrs.link;
      if (w.attrs.tags) n.tags = w.attrs.tags.split(/\s+/).filter(Boolean);
      for (const [k, v] of Object.entries(w.attrs)) if (!['id', 'label', 'tooltip', 'link', 'tags', 'placeholders'].includes(k)) n.data[k] = v;
    }
    if (def.kind === 'table') tables.add(n.id);
    nodeOf.set(n.id, n);
    page.nodes.push(n);
  }
  // hierarchy: vertex parents → parentId
  for (const c of cells) {
    if (!isVertex(c)) continue;
    const n = nodeOf.get(idOf(c)); if (!n) continue;
    const pid = c.attrs.parent; if (pid && nodeOf.has(pid)) n.parentId = pid;
  }
  // children by parent, built once (a lookup per node made large files quadratic)
  const kidsOf = new Map<Id, DiagramNode[]>();
  for (const k of page.nodes) if (k.parentId) { let l = kidsOf.get(k.parentId); if (!l) kidsOf.set(k.parentId, l = []); l.push(k); }
  for (const s of page.nodes) if (s.kind === 'swimlane') {
    const kids = (kidsOf.get(s.id) ?? []).filter((k) => k.kind === 'swimlane');
    s.lanes = kids.length ? kids.map((k) => ({ id: uid('ln-'), title: k.text.title, size: k.transform.height })) : [{ id: uid('ln-'), title: s.text.title || 'Lane', size: s.transform.height }];
  }
  for (const c of cells) {
    if (c.attrs.edge !== '1') continue;
    const s = c.attrs.source, t = c.attrs.target;
    const g = geo(c);
    const freePoint = (name: string) => {
      const point = g?.g.children.find((entry) => entry.tag === 'mxPoint' && entry.attrs.as === name + 'Point');
      return point ? { x: +point.attrs.x || 0, y: +point.attrs.y || 0 } : undefined;
    };
    const sourcePoint = freePoint('source'), targetPoint = freePoint('target');
    if ((!nodeOf.has(s) && !sourcePoint) || (!nodeOf.has(t) && !targetPoint) || s && s === t) continue;
    const sm = styleMap(c.attrs.style ?? '');
    const importedPort = (pre: 'exit' | 'entry') => {
      const x = Number(sm[pre + 'x']), y = Number(sm[pre + 'y']);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
      const side = y === 0 ? 'n' : y === 1 ? 's' : x === 0 ? 'w' : x === 1 ? 'e' : undefined;
      return side ? `@${side}:${Math.max(0, Math.min(1, side === 'n' || side === 's' ? x : y))}` : undefined;
    };
    const arr = g ? g.g.children.find((x) => x.tag === 'Array' && x.attrs.as === 'points') : undefined;
    const pts = arr ? arr.children.filter((x) => x.tag === 'mxPoint').map((q) => ({ x: +q.attrs.x || 0, y: +q.attrs.y || 0 })) : [];
    const e: DiagramEdge = {
      id: idOf(c), layerId: layerFor(c), source: sourcePoint && !nodeOf.has(s) ? { nodeId: '', point: sourcePoint } : { nodeId: s, portId: importedPort('exit') }, target: targetPoint && !nodeOf.has(t) ? { nodeId: '', point: targetPoint } : { nodeId: t, portId: importedPort('entry') },
      router: sm.curved === '1' ? 'curved' : sm.edgestyle ? (pts.length ? 'manual' : 'orthogonal') : pts.length ? 'manual' : 'straight',
      waypoints: pts,
      style: { ...DEFAULT_EDGE_STYLE, color: /^#[0-9a-f]{6}$/i.test(sm.strokecolor ?? '') ? sm.strokecolor : DEFAULT_EDGE_STYLE.color, width: +(sm.strokewidth ?? 2) || 2,
        dash: sm.dashed === '1' ? (sm.dashpattern === '1 4' ? 'dotted' : 'dashed') : 'solid', arrowEnd: ARROW[(sm.endarrow ?? 'classic').toLowerCase()] ?? 'arrow', arrowStart: ARROW[(sm.startarrow ?? 'none').toLowerCase()] ?? 'none',
        flow: sm.flowanimation === '1', opacity: sm.opacity ? +sm.opacity / 100 : 1 },
      label: htmlToText(valOf(c)) || undefined, data: {}, tags: []
    };
    page.edges.push(e);
  }
  // edge labels stored as child vertices of edges
  const edgeById = new Map(page.edges.map((e) => [e.id, e] as const));
  const labelCells = new Set<string>();
  for (const c of cells) {
    const e = edgeById.get(c.attrs.parent ?? '');
    if (e && isVertex(c)) { const t = htmlToText(valOf(c)); if (t) e.label = e.label ? e.label + ' ' + t : t; labelCells.add(idOf(c)); }
  }
  if (labelCells.size) page.nodes = page.nodes.filter((n) => !labelCells.has(n.id));
  // empty groups are removed, missing groups fixed
  const parents = new Set<Id>(); for (const k of page.nodes) if (k.parentId) parents.add(k.parentId);
  page.nodes = page.nodes.filter((n) => n.kind !== 'group' || parents.has(n.id));
  return page;
}

export const knownShapeTypes = () => Object.keys(SHAPE_MAP);
