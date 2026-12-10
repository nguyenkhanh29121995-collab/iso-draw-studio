/**
 * Text → diagram importers: Mermaid flowcharts, CSV (nodes or edge list) and SQL DDL (ERD).
 * Each returns a ready DiagramPage laid out with the hierarchical/grid layout.
 */
import { runLayout, type LayoutOptions } from '../layout';
import { isMermaidSequence } from './sequence-import';
import { isMarkdownOutline } from './mindmap-import';
import { createEdge, createNode, createPage, uid } from '../model';
import { parseCsv } from '../csv';
import type { DiagramEdge, DiagramNode, DiagramPage, Id, TableColumn } from '../types';

function layoutPage(page: DiagramPage, opts: LayoutOptions) {
  const top = page.nodes.filter((n) => !n.parentId);
  const pos = runLayout(top.map((n) => ({ id: n.id, ...n.transform })), page.edges.map((e) => ({ from: e.source.nodeId, to: e.target.nodeId })), opts);
  for (const n of top) { const p = pos.get(n.id); if (p) { n.transform.x = p.x; n.transform.y = p.y; } }
}

/* ------------------------------------------------------------------ Mermaid */

const MERMAID_SHAPES: [RegExp, string][] = [
  [/^\(\[(.*)\]\)$/, 'terminator'], [/^\[\((.*)\)\]$/, 'database'], [/^\(\((.*)\)\)$/, 'ellipse'], [/^\{\{(.*)\}\}$/, 'hexagon'],
  [/^\[\/(.*)\/\]$/, 'data'], [/^\[\\(.*)\\\]$/, 'data'], [/^\[\[(.*)\]\]$/, 'subprocess'], [/^\{(.*)\}$/, 'decision'],
  [/^\((.*)\)$/, 'rounded'], [/^>(.*)\]$/, 'arrow'], [/^\[(.*)\]$/, 'process']
];

export function fromMermaid(src: string): DiagramPage {
  const lines = src.replace(/%%.*$/gm, '').split(/\n|;/).map((l) => l.trim()).filter(Boolean);
  const head = lines.shift() ?? '';
  const hm = /^(graph|flowchart)\s*(TD|TB|BT|RL|LR)?/i.exec(head);
  if (!hm) throw new Error('Only Mermaid "flowchart"/"graph" diagrams are supported (first line e.g. "flowchart LR").');
  const dir = (hm[2] ?? 'TB').toUpperCase();
  const page = createPage('Mermaid');
  const L = page.layers[0].id;
  const nodes = new Map<string, DiagramNode>();
  const groupStack: DiagramNode[] = [];
  const ensure = (token: string): DiagramNode | null => {
    const m = /^([A-Za-z0-9_\-.]+)\s*(.*)$/.exec(token.trim());
    if (!m) return null;
    const key = m[1], shape = m[2].trim();
    let n = nodes.get(key);
    let type = 'process', label = key;
    if (shape) for (const [re, t] of MERMAID_SHAPES) { const mm = re.exec(shape); if (mm) { type = t; label = mm[1].replace(/^"|"$/g, '').replace(/<br\s*\/?>/gi, '\n'); break; } }
    if (!n) { n = createNode(type, 0, 0, L, { text: { title: label } }); nodes.set(key, n); page.nodes.push(n); if (groupStack.length) n.parentId = groupStack[groupStack.length - 1].id; }
    else if (shape) { const fresh = createNode(type, 0, 0, L); n.type = fresh.type; n.transform = { ...fresh.transform }; n.style = fresh.style; n.text.title = label; }
    return n;
  };
  const edgeRe = /\s*(<?(?:-->|---|-\.->|-\.-|==>|===|--x|--o)>?)\s*(?:\|([^|]*)\|)?\s*/;
  for (const raw of lines) {
    const line = raw.replace(/:::\w+$/, '');
    if (/^(classDef|class|style|linkStyle|click|direction)\b/.test(line)) continue;
    const sg = /^subgraph\s+([^[\s]+)?\s*(?:\[(.*)\])?\s*(.*)$/.exec(line);
    if (sg) {
      const title = (sg[2] ?? sg[3] ?? sg[1] ?? 'Group').trim() || sg[1] || 'Group';
      const c = createNode('container', 0, 0, L, { text: { title } });
      if (groupStack.length) c.parentId = groupStack[groupStack.length - 1].id;
      page.nodes.unshift(c); groupStack.push(c); continue;
    }
    if (line === 'end') { groupStack.pop(); continue; }
    // labelled "-- text -->" form
    const norm = line.replace(/--\s+([^-]+?)\s+-->/g, '-->|$1|').replace(/-\.\s+([^.]+?)\s+\.->/g, '-.->|$1|');
    const parts = norm.split(edgeRe);
    // parts: [node, arrow, label, node, arrow, label, node ...]
    let prev: DiagramNode[] = parts[0].split('&').map((t) => ensure(t)).filter((n): n is DiagramNode => !!n);
    for (let i = 1; i < parts.length - 1; i += 3) {
      const arrow = parts[i], label = parts[i + 1], nextTok = parts[i + 2] ?? '';
      const next = nextTok.split('&').map((t) => ensure(t)).filter((n): n is DiagramNode => !!n);
      for (const a of prev) for (const b of next) {
        const e: DiagramEdge = createEdge(a.id, b.id, L, { label: label?.trim() || undefined, style: { dash: arrow.includes('.') ? 'dashed' : 'solid', width: arrow.includes('=') ? 3 : 2, arrowEnd: /-->|==>|\.->|>$/.test(arrow) ? 'arrow' : arrow.endsWith('x') ? 'diamond' : arrow.endsWith('o') ? 'circle' : 'none', arrowStart: arrow.startsWith('<') ? 'arrow' : 'none' } });
        page.edges.push(e);
      }
      prev = next;
    }
  }
  layoutPage(page, { kind: 'hierarchical', direction: dir === 'LR' || dir === 'RL' ? 'LR' : 'TB', gapX: 70, gapY: 40 });
  fitContainers(page);
  return page;
}

/** Size containers around their children after layout. */
export function fitContainers(page: DiagramPage) {
  const conts = page.nodes.filter((n) => n.kind === 'container');
  // deepest first
  conts.sort((a, b) => depth(page, b) - depth(page, a));
  for (const c of conts) {
    const kids = page.nodes.filter((n) => n.parentId === c.id);
    if (!kids.length) continue;
    const x0 = Math.min(...kids.map((k) => k.transform.x)) - 24, y0 = Math.min(...kids.map((k) => k.transform.y)) - 48;
    const x1 = Math.max(...kids.map((k) => k.transform.x + k.transform.width)) + 24, y1 = Math.max(...kids.map((k) => k.transform.y + k.transform.height)) + 24;
    c.transform = { ...c.transform, x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
}
const depth = (page: DiagramPage, n: DiagramNode) => { let d = 0, p = n.parentId; while (p && d < 50) { d++; p = page.nodes.find((m) => m.id === p)?.parentId; } return d; };

/* ------------------------------------------------------------------ CSV */

export { parseCsv } from '../csv';

/**
 * CSV formats:
 *  1. nodes: id,label,type,parent,fill,targets  (targets = "id1|id2"), optional subtitle,tags
 *  2. edge list: from,to[,label]
 */
export function fromCsv(src: string): DiagramPage {
  const rows = parseCsv(src);
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one data row.');
  const head = rows[0].map((h) => h.toLowerCase());
  const page = createPage('CSV import');
  const L = page.layers[0].id;
  const col = (name: string) => head.indexOf(name);
  const nodes = new Map<string, DiagramNode>();
  const get = (key: string, label?: string, type = 'rounded') => {
    let n = nodes.get(key);
    if (!n) { n = createNode(type, 0, 0, L, { text: { title: label || key } }); nodes.set(key, n); page.nodes.push(n); }
    return n;
  };
  if (col('from') >= 0 && col('to') >= 0) {
    for (const r of rows.slice(1)) { const a = get(r[col('from')]), b = get(r[col('to')]); page.edges.push(createEdge(a.id, b.id, L, { label: col('label') >= 0 ? r[col('label')] || undefined : undefined })); }
  } else {
    const ci = col('id') >= 0 ? col('id') : 0;
    for (const r of rows.slice(1)) {
      const key = r[ci]; if (!key) continue;
      const n = get(key, col('label') >= 0 ? r[col('label')] : key, col('type') >= 0 && r[col('type')] ? r[col('type')] : 'rounded');
      if (col('type') >= 0 && r[col('type')]) { const f = createNode(r[col('type')], 0, 0, L); n.type = f.type; n.kind = f.kind; n.transform = { ...f.transform }; n.icon = f.icon; n.textStyle = f.textStyle; n.style = f.style; }
      if (col('subtitle') >= 0 && r[col('subtitle')]) n.text.subtitle = r[col('subtitle')];
      if (col('fill') >= 0 && /^#[0-9a-f]{6}$/i.test(r[col('fill')])) n.style.fill = r[col('fill')];
      if (col('tags') >= 0 && r[col('tags')]) n.tags = r[col('tags')].split(/[|\s]+/).filter(Boolean);
      for (let k = 0; k < head.length; k++) if (!['id', 'label', 'type', 'parent', 'fill', 'targets', 'subtitle', 'tags'].includes(head[k]) && r[k]) n.data[head[k]] = r[k];
    }
    for (const r of rows.slice(1)) {
      const n = nodes.get(r[ci]); if (!n) continue;
      if (col('parent') >= 0 && r[col('parent')]) { const p = nodes.get(r[col('parent')]); if (p) { n.parentId = p.id; if (p.kind !== 'container') { const f = createNode('container', 0, 0, L, { text: { title: p.text.title } }); Object.assign(p, { type: f.type, kind: f.kind, transform: f.transform, style: f.style, textStyle: f.textStyle, icon: undefined }); } } }
      if (col('targets') >= 0) for (const t of r[col('targets')].split(/[|\s]+/).filter(Boolean)) { const b = nodes.get(t); if (b) page.edges.push(createEdge(n.id, b.id, L)); }
    }
    page.nodes.sort((a, b) => (a.kind === 'container' ? -1 : 0) - (b.kind === 'container' ? -1 : 0));
  }
  layoutPage(page, { kind: 'hierarchical', direction: 'LR' });
  fitContainers(page);
  return page;
}

/* ------------------------------------------------------------------ SQL DDL → ERD */

export function fromSql(src: string): DiagramPage {
  const page = createPage('Database schema');
  const L = page.layers[0].id;
  const tables = new Map<string, DiagramNode>();
  const fks: { from: string; col: string; to: string }[] = [];
  const clean = src.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /create\s+table\s+(?:if\s+not\s+exists\s+)?[`"[]?([\w.]+)[`"\]]?\s*\(([\s\S]*?)\)\s*;/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    const name = m[1].split('.').pop()!;
    const body = splitTop(m[2]);
    const cols: TableColumn[] = [];
    const pkSet = new Set<string>();
    for (const part of body) {
      const p = part.trim();
      const pk = /^primary\s+key\s*\(([^)]+)\)/i.exec(p);
      if (pk) { pk[1].split(',').forEach((c) => pkSet.add(unq(c))); continue; }
      const fk = /^(?:constraint\s+\w+\s+)?foreign\s+key\s*\(([^)]+)\)\s*references\s+[`"[]?([\w.]+)[`"\]]?/i.exec(p);
      if (fk) { fk[1].split(',').forEach((c) => fks.push({ from: name, col: unq(c), to: fk[2].split('.').pop()! })); continue; }
      if (/^(unique|index|key|check|constraint)\b/i.test(p)) continue;
      const cm = /^[`"[]?(\w+)[`"\]]?\s+([\w]+(?:\s*\([^)]*\))?)(.*)$/i.exec(p);
      if (!cm) continue;
      const col: TableColumn = { name: cm[1], type: cm[2].toLowerCase() };
      if (/primary\s+key/i.test(cm[3])) col.pk = true;
      const ref = /references\s+[`"[]?([\w.]+)[`"\]]?/i.exec(cm[3]);
      if (ref) { col.fk = ref[1].split('.').pop(); fks.push({ from: name, col: col.name, to: col.fk! }); }
      cols.push(col);
    }
    cols.forEach((c) => { if (pkSet.has(c.name)) c.pk = true; });
    const n = createNode('table', 0, 0, L, { text: { title: name }, columns: cols, transform: { width: 220, height: 34 + cols.length * 26 } });
    tables.set(name.toLowerCase(), n); page.nodes.push(n);
  }
  if (!tables.size) throw new Error('No CREATE TABLE statements found.');
  for (const f of fks) {
    const a = tables.get(f.from.toLowerCase()), b = tables.get(f.to.toLowerCase());
    if (!a || !b) continue;
    const c = a.columns?.find((x) => x.name === f.col); if (c) c.fk = f.to;
    page.edges.push(createEdge(a.id, b.id, L, { label: f.col, style: { arrowEnd: 'diamond', flow: false, dash: 'solid' }, id: uid('e-') }));
  }
  layoutPage(page, { kind: page.edges.length ? 'hierarchical' : 'grid', direction: 'LR', gapX: 90, gapY: 50 });
  return page;
}

function splitTop(s: string): string[] {
  const out: string[] = []; let depth = 0, cur = '';
  for (const ch of s) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch; }
  if (cur.trim()) out.push(cur);
  return out;
}
const unq = (s: string) => s.trim().replace(/[`"[\]]/g, '');

/** Guess the importer from raw text. */
/** DBML (dbdiagram.io): a Table / Enum / TableGroup / Project block, or a Ref */
export const isDbml = (t: string) => /^\s*(table|tablegroup|tablepartial|enum|project)\s+[^\n{]*\{/im.test(t) && !/create\s+table/i.test(t) || /^\s*ref\b[^\n]*?[:{]/im.test(t) && /^\s*table\b/im.test(t);
/** Prisma schema (schema.prisma) and Rails schema.rb: database pages too (core/dbml/import-orm.ts) */
const isPrisma = (t: string) => /^\s*model\s+\w+\s*\{/m.test(t) && (/^\s*(datasource|generator)\s+\w+\s*\{/m.test(t) || /@id\b|@@(map|index|unique|id)\b/.test(t));
const isRails = (t: string) => /ActiveRecord::Schema/.test(t) || /^\s*create_table\s+["'][\w.]+["'][^\n]*\bdo\s+\|\w+\|/m.test(t);
export type NoSqlKind = 'mongo-docs' | 'mongo-schema' | 'mongoose' | 'cql' | 'dynamodb' | 'elasticsearch';
/** NoSQL schemas and data (core/dbml/nosql-import.ts reads them): which one a text is */
export function sniffNoSql(t: string): NoSqlKind | undefined {
  if (/AWS::DynamoDB::(Global)?Table/.test(t)) return 'dynamodb';
  if (/^\s*(PUT|POST)\s+\/?[\w.-]+(\/_mapping)?\s*$/m.test(t) && /"(mappings|properties)"\s*:/.test(t)) return 'elasticsearch';
  if (/new\s+(mongoose\s*\.\s*)?Schema\s*(<[^>(]*>)?\s*\(/.test(t)) return 'mongoose';
  if (/\$jsonSchema/.test(t) && /createCollection|collMod/.test(t)) return 'mongo-schema';
  if (/\bcreate\s+(table|keyspace|type)\b/i.test(t) && (/primary\s+key\s*\(\s*\(/i.test(t) || /with\s+clustering\s+order/i.test(t) || /create\s+keyspace/i.test(t) || /\b(list|set|map|frozen)\s*</i.test(t) || /\btimeuuid\b/i.test(t))) return 'cql';
  if (!/^[[{]/.test(t)) return undefined;
  let v: unknown;
  try { v = JSON.parse(t); } catch {
    const lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length > 1 && lines.every((l) => l.startsWith('{'))) { try { lines.forEach((l) => JSON.parse(l)); return 'mongo-docs'; } catch { /* not NDJSON */ } }
    return /\$jsonSchema|bsonType/.test(t) ? 'mongo-schema' : undefined;
  }
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (!Array.isArray(v) && ('pages' in o || 'schemaVersion' in o || 'isodrawFragment' in o || 'nodes' in o)) return undefined; // an Iso Draw document
  const isTable = (x: unknown) => !!x && typeof x === 'object' && ('KeySchema' in x || 'KeyAttributes' in x || 'Table' in x);
  if (isTable(v) || 'DataModel' in o || (Array.isArray(v) && v.length && v.every(isTable))) return 'dynamodb';
  const mapped = (x: unknown) => !!x && typeof x === 'object' && !!(x as Record<string, { properties?: unknown }>).mappings;
  if ((o.mappings && typeof o.mappings === 'object') || (!Array.isArray(v) && Object.values(o).length > 0 && Object.values(o).every(mapped))) return 'elasticsearch';
  if ('$jsonSchema' in o || (o.validator && typeof o.validator === 'object') || '$schema' in o || 'bsonType' in o || '$defs' in o || 'definitions' in o || (o.type === 'object' && 'properties' in o)) return 'mongo-schema';
  if (Array.isArray(v) ? v.length > 0 && v.every((x) => x && typeof x === 'object' && !Array.isArray(x)) : Object.keys(o).length > 0) return 'mongo-docs';
  return undefined;
}
export function sniffText(src: string): 'mermaid' | 'sequence' | 'markdown' | 'sql' | 'csv' | 'json' | 'drawio' | 'compose' | 'k8s' | 'dbml' | 'prisma' | 'rails' | 'jpa' | 'laravel' | NoSqlKind | 'unknown' {
  // application code: JPA entities, Laravel migrations
  if (/@Entity\b/.test(src) && /\bclass\s+\w+/.test(src)) return 'jpa';
  if (/Schema::(create|table)\s*\(/.test(src) && /Blueprint|\$table->/.test(src)) return 'laravel';
  const nosql = sniffNoSql(src.trim());
  if (nosql) return nosql;
  if (/^\s*apiVersion\s*:/m.test(src) && /^\s*kind\s*:/m.test(src)) return 'k8s';
  if (/^services\s*:/m.test(src)) return 'compose';
  const t = src.trim();
  if (t.startsWith('{')) return 'json';
  if (t.startsWith('<')) return 'drawio';
  if (/^(graph|flowchart)\b/i.test(t)) return 'mermaid';
  if (isMermaidSequence(t)) return 'sequence';
  if (isPrisma(t)) return 'prisma';
  if (isRails(t)) return 'rails';
  if (isDbml(t)) return 'dbml';
  if (isMarkdownOutline(t)) return 'markdown';
  if (/create\s+table/i.test(t)) return 'sql';
  if (/^[^\n]*,[^\n]*\n/.test(t)) return 'csv';
  return 'unknown';
}

export type { Id };
