/**
 * DBML → the page's diagram. Tables become 'table' blocks, TableGroups coloured containers, sticky
 * notes note blocks, relationships connectors that start and end on the row of their column, with
 * crow's foot ends. Objects drawn from DBML carry a `dbml` key ("table:public.users"…), so the next
 * reconcile finds them again: their position, size, z-order and connector bends are kept; only what
 * the code says changes. Everything else on the page is left alone.
 */
import { createEdge, createNode } from '../model';
import { removeSimulationTargets } from '../simulation';
import { removeTimelineTargets } from '../timeline';
import type { LLink } from '../layout';
import { arrangeUnits, isArrangeKind, type ArrangeKind, type Unit } from './arrange';
import type { ArrowHead, DiagramEdge, DiagramNode, DiagramPage, TableColumn } from '../types';
import { shownColumns, TABLE_COLLAPSED, DEFAULT_TABLE_ROWS, tableCapacity } from '../tableLayout';
import { enumFor, findTable, polymorphicOf, refShape, tableKey, viewMembers, type DbmlAst, type Prop, type TableAst } from './parse';

export const HEADER = 30, ROW = 26;
export const COLUMN_PORT = '#col:';
export const DEFAULT_REF_COLOR = '#6f7f8f';
/** data lineage (Dep) connectors: dashed, with moving dots, in this colour unless the Dep sets one */
export const DEFAULT_DEP_COLOR = '#8b5cf6';
const GROUP_PAD = 24, GROUP_HEAD = 40;

/** short deterministic id, the same in every browser for the same page + key */
function hashId(prefix: string, s: string) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ s.charCodeAt(i); }
  return `${prefix}${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
const tableTitle = (t: TableAst) => (t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name);
export const tableHeight = (rows: number, capacity = DEFAULT_TABLE_ROWS) => HEADER + Math.min(capacity, Math.max(1, rows)) * ROW;
/** height for the rows a table shows (collapsed / names only: just the header) */
export function shownHeight(n: { columns?: TableColumn[]; collapsed?: boolean; tableRows?: 'keys' | 'none'; tableViewportRows?: number }) {
  const rows = shownColumns(n).length;
  if (!rows && (n.collapsed || n.tableRows)) return TABLE_COLLAPSED;
  return tableHeight(rows, tableCapacity(n));
}
const record = (props: Prop[]) => Object.fromEntries(props.map((x) => [x.key, x.value]));
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function tableWidth(t: { title: string; columns: TableColumn[] }) {
  // a document field shows its last part, indented by its depth
  const label = (c: TableColumn) => { const parts = c.name.split('.'); return parts[parts.length - 1].length + (parts.length - 1) * 2.5; };
  const name = Math.max(t.title.length * 8.2, ...t.columns.map((c) => (label(c) + (c.pk || c.fk || c.key ? 3 : 0)) * 7.2));
  const type = Math.max(0, ...t.columns.map((c) => c.type.length * 6.6 + (c.notNull ? 22 : 0)));
  return Math.round(Math.max(200, Math.min(420, name + type + 46)) / 10) * 10;
}
/** tinted background for a group of the given colour */
function tint(hex: string, k = .86) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim()); if (!m) return '#f3f6fa';
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).map((v) => Math.round(v + (255 - v) * k));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}
const head = (many: boolean, optional: boolean): ArrowHead => (many ? (optional ? 'zeroMany' : 'many') : optional ? 'zeroOne' : 'one');

export interface ReconcileOptions {
  /** lay every table out again (first import, or "Auto-arrange") */
  layout?: boolean;
}
/** how this page lays its tables out (the picker's last choice; left to right by default) */
export const arrangeKindOf = (page: { dbArrange?: unknown }): ArrangeKind => (isArrangeKind(page.dbArrange) ? page.dbArrange : 'lr');

export function reconcile(page: DiagramPage, ast: DbmlAst, opts: ReconcileOptions = {}): DiagramPage {
  const layer = page.layers.find((l) => l.id === page.activeLayerId)?.id ?? page.layers[0].id;
  const nodes = [...page.nodes], edges = [...page.edges];
  const byKey = new Map(nodes.filter((n) => n.dbml).map((n) => [n.dbml!, n]));
  const hadTables = nodes.some((n) => n.dbml?.startsWith('table:'));
  const used = new Set<string>();
  const out = new Map<string, DiagramNode>(); // key → node after this pass
  const fresh = new Set<string>(); // keys created now (need a position)

  // ---- tables
  const fkOf = new Map<string, string>(); // "schema.table.column" → referenced table name
  for (const r of ast.refs) {
    const [a, b] = r.ends.map((e) => findTable(ast, e.table));
    if (!a || !b) continue;
    const sh = refShape(r);
    const mark = (t: TableAst, cols: string[], other: TableAst) => cols.forEach((c) => fkOf.set(`${tableKey(t)}.${c}`, tableTitle(other)));
    if (sh.fk === 'left' || sh.fk === 'both') mark(a, r.ends[0].columns, b);
    if (sh.fk === 'right' || sh.fk === 'both') mark(b, r.ends[1].columns, a);
  }
  const columnsOf = (t: TableAst): TableColumn[] => t.columns.map((c) => {
    const col: TableColumn = { name: c.name, type: c.type };
    if (c.pk) col.pk = true;
    const fk = fkOf.get(`${tableKey(t)}.${c.name}`); if (fk) col.fk = fk;
    if (c.notNull) col.notNull = true;
    if (c.unique) col.unique = true;
    if (c.increment) col.increment = true;
    if (c.default !== undefined) col.default = c.default;
    if (c.note) col.note = c.note;
    const en = enumFor(ast, c.type); if (en) col.enumValues = en.values.map((v) => v.name);
    if (c.checks.length) col.check = c.checks.join(' AND ');
    if (c.props.length) col.props = record(c.props);
    if (c.partitionKey) col.key = 'partition';
    else if (c.clusteringKey) { col.key = 'clustering'; col.keyOrder = c.clusteringKey; }
    else if (c.sortKey) col.key = 'sort';
    if (c.isStatic) col.isStatic = true;
    return col;
  });
  const wanted = ast.tables.map((t) => ({ t, key: 'table:' + tableKey(t), title: tableTitle(t), columns: columnsOf(t) }));
  // renamed tables keep their block: pair what disappeared with what appeared (same columns first)
  const goneT = nodes.filter((n) => n.dbml?.startsWith('table:') && !wanted.some((w) => w.key === n.dbml));
  const newT = wanted.filter((w) => !byKey.has(w.key));
  const renamed = new Map<string, DiagramNode>();
  for (const w of newT) {
    const sig = w.columns.map((c) => c.name).join(',');
    const i = goneT.findIndex((n) => (n.columns ?? []).map((c) => c.name).join(',') === sig);
    if (i >= 0) { renamed.set(w.key, goneT[i]); goneT.splice(i, 1); }
  }
  const stillNew = newT.filter((w) => !renamed.has(w.key));
  if (stillNew.length === 1 && goneT.length === 1) renamed.set(stillNew[0].key, goneT[0]);

  const tableRows = page.dbmlDisplay === 'keys' ? 'keys' as const : page.dbmlDisplay === 'names' ? 'none' as const : undefined;
  for (const w of wanted) {
    if (out.has(w.key)) continue; // defined twice: the first one draws
    const old = byKey.get(w.key) ?? renamed.get(w.key);
    const height = shownHeight({ columns: w.columns, collapsed: old?.collapsed, tableRows, tableViewportRows: old?.tableViewportRows });
    const stroke = w.t.headerColor ?? '#2b2a27';
    const data = record(w.t.props);
    if (old) {
      used.add(old.id);
      const same = old.dbml === w.key && old.text.title === w.title && sameJson(old.columns, w.columns)
        && old.tooltip === (w.t.note || undefined) && old.style.stroke === stroke && old.transform.height === height && sameJson(old.data, data) && old.tableRows === tableRows;
      const n = same ? old : { ...old, dbml: w.key, kind: 'table' as const, text: { ...old.text, title: w.title }, columns: w.columns, tooltip: w.t.note || undefined, data, tableRows,
        style: { ...old.style, stroke }, transform: { ...old.transform, height, width: Math.max(old.transform.width, old.dbml === w.key ? 0 : tableWidth(w)) } };
      if (n !== old && !tableRows) delete n.tableRows;
      out.set(w.key, n);
    } else {
      const width = tableWidth(w);
      const n = createNode('table', 0, 0, layer, { id: hashId('dbt-', page.id + w.key), text: { title: w.title }, columns: w.columns, tooltip: w.t.note || undefined,
        style: { stroke }, transform: { width, height }, data });
      n.transform.x = 0; n.transform.y = 0;
      n.dbml = w.key;
      if (tableRows) n.tableRows = tableRows;
      out.set(w.key, n); fresh.add(w.key);
    }
  }

  // ---- table groups
  for (const g of ast.groups) {
    const key = 'group:' + g.name;
    const old = byKey.get(key);
    const fill = g.color ? tint(g.color) : '#f4f1ea', stroke = g.color ?? '#b9b1a1';
    const data = record(g.props);
    if (old) {
      used.add(old.id);
      const same = old.text.title === g.name && old.tooltip === (g.note || undefined) && old.style.fill === fill && old.style.stroke === stroke && sameJson(old.data, data);
      out.set(key, same ? old : { ...old, text: { ...old.text, title: g.name }, tooltip: g.note || undefined, style: { ...old.style, fill, stroke }, data });
    } else {
      const n = createNode('container', 0, 0, layer, { id: hashId('dbg-', page.id + key), text: { title: g.name }, tooltip: g.note || undefined, style: { fill, stroke }, textStyle: { bold: true, align: 'left' }, data });
      n.dbml = key; out.set(key, n); fresh.add(key);
    }
    for (const m of g.members) {
      const t = findTable(ast, m.table); if (!t) continue;
      const tn = out.get('table:' + tableKey(t)); if (!tn) continue;
      const gid = out.get(key)!.id;
      if (tn.parentId !== gid) out.set('table:' + tableKey(t), { ...tn, parentId: gid });
    }
  }
  // tables that left their group
  const groupIds = new Set([...out.values()].filter((n) => n.dbml?.startsWith('group:')).map((n) => n.id));
  const oldGroupIds = new Set(nodes.filter((n) => n.dbml?.startsWith('group:')).map((n) => n.id));
  for (const [k, n] of out) {
    if (!k.startsWith('table:') || !n.parentId || !oldGroupIds.has(n.parentId)) continue;
    const g = ast.groups.find((x) => out.get('group:' + x.name)?.id === n.parentId);
    const member = g?.members.some((m) => { const t = findTable(ast, m.table); return t && 'table:' + tableKey(t) === k; });
    if (!groupIds.has(n.parentId) || !member) out.set(k, { ...n, parentId: undefined });
  }

  // ---- sticky notes
  for (const note of ast.notes) {
    const key = 'note:' + note.name;
    const old = byKey.get(key);
    const lines = note.text.split('\n').length;
    const data = record(note.props);
    if (old) {
      used.add(old.id);
      const fill = note.color ?? old.style.fill;
      const same = old.text.title === note.text && old.style.fill === fill && sameJson(old.data, data);
      out.set(key, same ? old : { ...old, text: { ...old.text, title: note.text }, style: { ...old.style, fill }, data });
    } else {
      const n = createNode('note', 0, 0, layer, { id: hashId('dbn-', page.id + key), text: { title: note.text }, style: note.color ? { fill: note.color } : {}, transform: { width: 220, height: Math.max(90, 40 + lines * 18) }, textStyle: { align: 'left', position: 'inside' }, data });
      n.dbml = key; out.set(key, n); fresh.add(key);
    }
  }

  // ---- positions for what is new
  const all = [...out.values()];
  const keptTables = all.filter((n) => n.dbml!.startsWith('table:') && !fresh.has(n.dbml!));
  const newTables = all.filter((n) => n.dbml!.startsWith('table:') && fresh.has(n.dbml!));
  // nothing of the old schema is left (a whole schema pasted over it): lay everything out afresh
  const kind = arrangeKindOf(page);
  if (opts.layout || !hadTables || !keptTables.length) arrange(all, ast, out, kind);
  // several tables at once (a pasted block): laid out together beside what is there, not in one long column
  else if (newTables.length >= 3) arrangeBeside(all.filter((n) => fresh.has(n.dbml!)), all.filter((n) => !fresh.has(n.dbml!)), ast, out, kind);
  else placeNew(all.filter((n) => fresh.has(n.dbml!)), all.filter((n) => !fresh.has(n.dbml!)), out);
  fitGroups(out);
  applyView(page, ast, out);

  // ---- relationships
  const nodeOf = (t: TableAst | undefined) => (t ? out.get('table:' + tableKey(t)) : undefined);
  const edgeByKey = new Map(edges.filter((e) => e.dbml).map((e) => [e.dbml!, e]));
  const keptEdges: DiagramEdge[] = [];
  // A retained connector may still have the deterministic ID of a previous Ref
  // key. Never reuse that ID for a newly added relationship with the old key.
  const reservedEdgeIds = new Set(edges.map((e) => e.id));
  const newEdgeId = (prefix: string, key: string) => {
    let id = hashId(prefix, page.id + key), salt = 0;
    while (reservedEdgeIds.has(id)) id = hashId(prefix, page.id + key + ':' + ++salt);
    reservedEdgeIds.add(id);
    return id;
  };
  const freeOld = edges.filter((e) => e.dbml);
  const wantedEdges: { key: string; build: (old?: DiagramEdge) => DiagramEdge; from: string; to: string; fromPort?: string; toPort?: string }[] = [];
  for (const r of ast.refs) {
    const [ta, tb] = r.ends.map((e) => findTable(ast, e.table));
    const a = nodeOf(ta), b = nodeOf(tb);
    if (!a || !b || !ta || !tb) continue;
    const ca = r.ends[0].columns[0], cb = r.ends[1].columns[0];
    if (!ta.columns.some((c) => c.name === ca) || !tb.columns.some((c) => c.name === cb)) continue;
    const key = `ref:${tableKey(ta)}.(${r.ends[0].columns.join(',')})${r.op}${tableKey(tb)}.(${r.ends[1].columns.join(',')})`;
    if (wantedEdges.some((w) => w.key === key)) continue;
    const sh = refShape(r);
    const color = r.settings.find((s) => s.key === 'color')?.value || DEFAULT_REF_COLOR;
    const inactive = r.settings.some((s) => s.key === 'inactive');
    // a polymorphic key: dotted, labelled with the type that picks this table
    const poly = polymorphicOf(r);
    const note = r.note ?? (poly ? `${poly.typeColumn} = ${poly.value}` : undefined);
    const tip = `${tableTitle(ta)}.${r.ends[0].columns.join(', ')} ${r.leftOptional ? '?' : ''}${r.op}${r.rightOptional ? '?' : ''} ${tableTitle(tb)}.${r.ends[1].columns.join(', ')}${r.name ? ` (${r.name})` : ''}`;
    const style = { color, width: 1.6, dash: poly ? 'dotted' as const : inactive ? 'dashed' as const : 'solid' as const, arrowStart: head(sh.many.left, r.leftOptional), arrowEnd: head(sh.many.right, r.rightOptional), flow: false };
    const data = record(r.props);
    wantedEdges.push({ key, from: a.id, to: b.id, fromPort: COLUMN_PORT + ca, toPort: COLUMN_PORT + cb, build: (old) => {
      const source = { nodeId: a.id, portId: COLUMN_PORT + ca }, target = { nodeId: b.id, portId: COLUMN_PORT + cb };
      if (old) {
        // Flow is a canvas preference, not part of the Ref schema. Never reset it on lint fixes.
        const next = { ...old, dbml: key, source, target, tooltip: tip, label: note || undefined, data, style: { ...old.style, ...style, flow: old.style.flow ?? style.flow } };
        return sameJson(next, old) ? old : next;
      }
      // the relationship's note is its label on the connector
      const e = createEdge(a.id, b.id, layer, { id: newEdgeId('dbr-', key), router: 'orthogonal', source, target, style, label: note || undefined, data });
      e.tooltip = tip; e.dbml = key;
      return e;
    } });
  }
  // data lineage: dashed connectors with moving dots, upstream → downstream, from row to row
  for (const d of ast.deps) for (const de of d.edges) {
    const ta = de.from.table, tb = de.to.table;
    const a = nodeOf(ta), b = nodeOf(tb);
    if (!a || !b || !ta || !tb || de.from.missing || de.to.missing) continue;
    if (a === b && de.from.column === de.to.column) continue;
    const key = depKey(ta, de.from.column, tb, de.to.column);
    if (wantedEdges.some((w) => w.key === key)) continue;
    const end = (t: TableAst, c?: string) => tableTitle(t) + (c ? '.' + c : '');
    const tip = `${end(ta, de.from.column)} → ${end(tb, de.to.column)}${d.name ? ` (${d.name})` : ''}${d.note ? '\n' + d.note : ''}`;
    const style = { color: d.color || DEFAULT_DEP_COLOR, width: 1.4, dash: 'dashed' as const, arrowStart: 'none' as const, arrowEnd: 'arrow' as const, flow: true };
    const data = record(d.props);
    wantedEdges.push({ key, from: a.id, to: b.id, fromPort: de.from.column ? COLUMN_PORT + de.from.column : undefined, toPort: de.to.column ? COLUMN_PORT + de.to.column : undefined, build: (old) => {
      const source = { nodeId: a.id, portId: de.from.column ? COLUMN_PORT + de.from.column : undefined };
      const target = { nodeId: b.id, portId: de.to.column ? COLUMN_PORT + de.to.column : undefined };
      if (old) {
        // Respect explicitly disabled lineage flow as well as the enabled default for new edges.
        const next = { ...old, dbml: key, source, target, tooltip: tip, data, style: { ...old.style, ...style, flow: old.style.flow ?? style.flow } };
        return sameJson(next, old) ? old : next;
      }
      const e = createEdge(a.id, b.id, layer, { id: newEdgeId('dbd-', key), router: 'orthogonal', source, target, style, data });
      e.tooltip = tip; e.dbml = key;
      return e;
    } });
  }
  const pending = wantedEdges.filter((w) => !edgeByKey.has(w.key));
  const unmatched = freeOld.filter((e) => !wantedEdges.some((w) => w.key === e.dbml));
  const paired = new Map<string, DiagramEdge>();
  const sameTables = (e: DiagramEdge, w: typeof wantedEdges[number]) => e.source.nodeId === w.from && e.target.nodeId === w.to && e.dbml!.slice(0, 4) === w.key.slice(0, 4);
  const take = (w: typeof wantedEdges[number], i: number) => { paired.set(w.key, unmatched[i]); unmatched.splice(i, 1); };
  // Match the actual column ports before any table-level fallback. Two foreign keys
  // between the same tables can have different styles, animations and selected IDs.
  for (const w of pending) {
    const i = unmatched.findIndex((e) => sameTables(e, w) && e.source.portId === w.fromPort && e.target.portId === w.toPort);
    if (i >= 0) take(w, i);
  }
  // Preserve identity across an unambiguous column rename/reconnect, but never
  // steal a different relationship merely because its tables are the same.
  for (const w of pending) {
    if (paired.has(w.key)) continue;
    const candidates = unmatched.filter((e) => sameTables(e, w));
    if (candidates.length === 1 && pending.filter((x) => !paired.has(x.key) && sameTables(candidates[0], x)).length === 1) take(w, unmatched.indexOf(candidates[0]));
  }
  for (const w of wantedEdges) keptEdges.push(w.build(edgeByKey.get(w.key) ?? paired.get(w.key)));

  // ---- assemble: drawn-from-DBML objects in their old z-order, new ones (groups behind) added
  const dbIds = new Set([...out.values()].map((n) => n.id));
  const dropped = new Set(nodes.filter((n) => n.dbml && !used.has(n.id) && !dbIds.has(n.id)).map((n) => n.id));
  const replaced = new Map([...out.values()].map((n) => [n.id, n]));
  const nextNodes: DiagramNode[] = [];
  const freshGroups = [...out.values()].filter((n) => fresh.has(n.dbml!) && n.dbml!.startsWith('group:'));
  nextNodes.push(...freshGroups);
  for (const n of nodes) {
    if (dropped.has(n.id)) continue;
    // a shape the user put inside a group that is gone loses its parent
    const r = replaced.get(n.id) ?? n;
    nextNodes.push(r.parentId && dropped.has(r.parentId) ? { ...r, parentId: undefined } : r);
  }
  for (const n of out.values()) if (fresh.has(n.dbml!) && !n.dbml!.startsWith('group:')) nextNodes.push(n);
  const nodeIds = new Set(nextNodes.map((n) => n.id));
  const nextEdges: DiagramEdge[] = [];
  for (const e of edges) {
    if (e.dbml) { const k = keptEdges.find((x) => x.id === e.id); if (k) nextEdges.push(k); continue; }
    if (nodeIds.has(e.source.nodeId) || e.source.point) if (nodeIds.has(e.target.nodeId) || e.target.point) nextEdges.push(e);
  }
  for (const e of keptEdges) if (!edges.some((x) => x.id === e.id)) nextEdges.push(e);
  const sameNodes = nextNodes.length === page.nodes.length && nextNodes.every((n, i) => n === page.nodes[i]);
  const sameEdges = nextEdges.length === page.edges.length && nextEdges.every((e, i) => e === page.edges[i]);
  if (sameNodes && sameEdges) return page;
  // Schema fixes can remove objects too. Prune only targets actually removed,
  // keeping the original timeline object when no animated target disappeared.
  const retained = new Set([...nextNodes, ...nextEdges].map((item) => item.id));
  const removed = new Set([...nodes, ...edges].filter((item) => !retained.has(item.id)).map((item) => item.id));
  const timeline = removeTimelineTargets(page.timeline, removed);
  const simulation = removeSimulationTargets(page.simulation, removed);
  return { ...page, nodes: nextNodes, edges: nextEdges, ...(timeline !== page.timeline ? { timeline } : {}), ...(simulation !== page.simulation ? { simulation } : {}) };
}

/** the key reconcile gives a lineage connector */
export const depKey = (ta: TableAst, ca: string | undefined, tb: TableAst, cb: string | undefined) => `dep:${tableKey(ta)}${ca ? '.' + ca : ''}->${tableKey(tb)}${cb ? '.' + cb : ''}`;

/**
 * The page's DiagramView: tables and notes outside it are hidden, and groups with nothing shown.
 * With no view chosen, what the user hid stays hidden (setDbView un-hides when leaving a view).
 */
function applyView(page: DiagramPage, ast: DbmlAst, out: Map<string, DiagramNode>) {
  if (page.dbmlView === undefined) return;
  const focus = parseFocus(page.dbmlView);
  const view = focus ? undefined : ast.views.find((v) => v.name === page.dbmlView);
  const m = focus ? { tables: relatedTables(ast, focus.table, focus.depth), notes: new Set<string>() } : view ? viewMembers(ast, view) : undefined;
  const shownTables = m ? new Set([...m.tables].map((t) => 'table:' + tableKey(t))) : undefined;
  const set = (k: string, n: DiagramNode, hidden: boolean) => { if (n.hidden !== hidden) out.set(k, { ...n, hidden }); };
  for (const [k, n] of out) {
    if (k.startsWith('table:')) set(k, n, !!shownTables && !shownTables.has(k));
    else if (k.startsWith('note:')) set(k, n, !!m && !m.notes.has(k.slice(5)));
  }
  for (const [k, g] of out) {
    if (!k.startsWith('group:')) continue;
    const members = [...out.values()].filter((n) => n.parentId === g.id);
    set(k, g, !!m && !members.some((n) => !n.hidden));
  }
}

/** "Related tables": a page view that shows one table and the ones `depth` relationships away */
export const focusView = (table: string, depth: number) => `@focus:${depth}:${table}`;
export function parseFocus(view: string | undefined): { table: string; depth: number } | undefined {
  const m = view ? /^@focus:(\d+):(.+)$/.exec(view) : null;
  return m ? { depth: Number(m[1]), table: m[2] } : undefined;
}
/** the table (by key, schema.name) and the tables within `depth` relationship or lineage steps of it */
export function relatedTables(ast: DbmlAst, key: string, depth: number): Set<TableAst> {
  const start = ast.tables.find((t) => tableKey(t) === key);
  const seen = new Set<TableAst>(start ? [start] : []);
  const links = new Map<TableAst, Set<TableAst>>();
  const link = (a?: TableAst, b?: TableAst) => {
    if (!a || !b || a === b) return;
    (links.get(a) ?? links.set(a, new Set()).get(a)!).add(b);
    (links.get(b) ?? links.set(b, new Set()).get(b)!).add(a);
  };
  for (const r of ast.refs) link(findTable(ast, r.ends[0].table), findTable(ast, r.ends[1].table));
  for (const d of ast.deps) for (const e of d.edges) link(e.from.table, e.to.table);
  let ring = [...seen];
  for (let k = 0; k < depth && ring.length; k++) {
    const next: TableAst[] = [];
    for (const t of ring) for (const n of links.get(t) ?? []) if (!seen.has(n)) { seen.add(n); next.push(n); }
    ring = next;
  }
  return seen;
}

/** a parent (referenced) table before the tables that point at it */
function refLinks(ast: DbmlAst, idOf: (t: TableAst) => string | undefined): LLink[] {
  const links: LLink[] = [];
  for (const r of ast.refs) {
    const [a, b] = r.ends.map((e) => findTable(ast, e.table));
    if (!a || !b || a === b) continue;
    const sh = refShape(r);
    const [child, parent] = sh.fk === 'left' ? [a, b] : [b, a];
    const from = idOf(parent), to = idOf(child);
    if (from && to && from !== to) links.push({ from, to });
  }
  for (const l of depLinks(ast, idOf)) if (!links.some((x) => x.from === l.from && x.to === l.to)) links.push(l);
  return links;
}
/** data lineage: upstream before downstream */
function depLinks(ast: DbmlAst, idOf: (t: TableAst) => string | undefined): LLink[] {
  const links: LLink[] = [];
  for (const d of ast.deps) for (const e of d.edges) {
    const from = e.from.table && idOf(e.from.table), to = e.to.table && idOf(e.to.table);
    if (from && to && from !== to && !links.some((l) => l.from === from && l.to === to)) links.push({ from, to });
  }
  return links;
}

/** Lay every table out: groups as units (their tables in a small grid inside — one column in a
 *  pipeline, where a group is a stage), placed by the chosen algorithm. */
function arrange(all: DiagramNode[], ast: DbmlAst, out: Map<string, DiagramNode>, kind: ArrangeKind = 'lr') {
  const tables = all.filter((n) => n.dbml?.startsWith('table:'));
  const groups = all.filter((n) => n.dbml?.startsWith('group:'));
  const unitOf = new Map<string, string>(); // table id → unit id
  const units: Unit[] = [];
  const inner = new Map<string, { id: string; dx: number; dy: number }[]>();
  for (const g of groups) {
    const members = tables.filter((t) => t.parentId === g.id);
    if (!members.length) continue;
    const cols = kind === 'pipeline' ? 1 : Math.ceil(Math.sqrt(members.length));
    let x = 0, y = 0, rowH = 0, w = 0;
    const place: { id: string; dx: number; dy: number }[] = [];
    members.forEach((t, i) => {
      if (i && i % cols === 0) { x = 0; y += rowH + 50; rowH = 0; }
      place.push({ id: t.id, dx: x, dy: y });
      x += t.transform.width + 60; rowH = Math.max(rowH, t.transform.height); w = Math.max(w, x - 60);
      unitOf.set(t.id, g.id);
    });
    inner.set(g.id, place);
    units.push({ id: g.id, width: w + GROUP_PAD * 2, height: y + rowH + GROUP_PAD + GROUP_HEAD });
  }
  for (const t of tables) if (!unitOf.has(t.id)) { unitOf.set(t.id, t.id); units.push({ id: t.id, width: t.transform.width, height: t.transform.height }); }
  const notes = all.filter((n) => n.dbml?.startsWith('note:'));
  const byId = new Map(tables.map((t) => [t.id, t]));
  const idOf = (t: TableAst) => { const n = out.get('table:' + tableKey(t)); return n ? unitOf.get(n.id) : undefined; };
  const raw = arrangeUnits(kind, units, refLinks(ast, idOf), depLinks(ast, idOf));
  // keep the diagram where it was: the new arrangement starts at the old top-left corner, so a
  // re-arrange does not jump away from what is on screen (new tables all start at 0, 0)
  const anchor = tables.length ? { x: Math.min(...tables.map((n) => n.transform.x)), y: Math.min(...tables.map((n) => n.transform.y)) } : { x: 0, y: 0 };
  let x0 = Infinity, y0 = Infinity;
  for (const u of units) { const q = raw.get(u.id) ?? { x: 0, y: 0 }; x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); }
  const pos = new Map([...units].map((u) => { const q = raw.get(u.id) ?? { x: 0, y: 0 }; return [u.id, { x: q.x - x0 + anchor.x, y: q.y - y0 + anchor.y }]; }));
  const setXY = (n: DiagramNode, x: number, y: number) => { const k = n.dbml!; out.set(k, { ...(out.get(k) ?? n), transform: { ...n.transform, x, y } }); };
  for (const u of units) {
    const p = pos.get(u.id) ?? { x: 0, y: 0 };
    const place = inner.get(u.id);
    if (place) {
      for (const q of place) { const t = byId.get(q.id)!; setXY(t, p.x + GROUP_PAD + q.dx, p.y + GROUP_HEAD + q.dy); }
    } else { const t = byId.get(u.id); if (t) setXY(t, p.x, p.y); }
  }
  // notes above the diagram, left to right
  const top = Math.min(0, ...[...out.values()].filter((n) => n.dbml?.startsWith('table:')).map((n) => n.transform.y));
  let nx = Math.min(0, ...[...out.values()].filter((n) => n.dbml?.startsWith('table:')).map((n) => n.transform.x));
  for (const n of notes) { setXY(n, nx, top - n.transform.height - 60); nx += n.transform.width + 30; }
}

/** New tables (and notes) go to the right of what is there; a new member of a group goes under it. */
function placeNew(news: DiagramNode[], olds: DiagramNode[], out: Map<string, DiagramNode>) {
  if (!news.length) return;
  const placed = olds.filter((n) => n.dbml?.startsWith('table:') || n.dbml?.startsWith('note:'));
  const right = placed.length ? Math.max(...placed.map((n) => n.transform.x + n.transform.width)) + 100 : 0;
  let y = placed.length ? Math.min(...placed.map((n) => n.transform.y)) : 0;
  for (const n0 of news) {
    if (n0.dbml!.startsWith('group:')) continue;
    const n = out.get(n0.dbml!)!;
    const siblings = n.parentId ? [...out.values()].filter((m) => m.parentId === n.parentId && m.id !== n.id && !news.includes(m)) : [];
    let x = right, yy = y;
    if (siblings.length) { x = Math.min(...siblings.map((m) => m.transform.x)); yy = Math.max(...siblings.map((m) => m.transform.y + m.transform.height)) + 50; }
    else y += n.transform.height + 50;
    out.set(n.dbml!, { ...n, transform: { ...n.transform, x, y: yy } });
  }
}

/** New tables (and their new groups) arranged as one block to the right of the tables already placed. */
function arrangeBeside(news: DiagramNode[], olds: DiagramNode[], ast: DbmlAst, out: Map<string, DiagramNode>, kind: ArrangeKind = 'lr') {
  const block = news.filter((n) => n.dbml!.startsWith('table:') || n.dbml!.startsWith('group:'));
  const temp = new Map(out);
  arrange(block, ast, temp, kind);
  const moved = block.filter((n) => n.dbml!.startsWith('table:')).map((n) => temp.get(n.dbml!)!);
  const placed = olds.filter((n) => n.dbml?.startsWith('table:') || n.dbml?.startsWith('note:'));
  const right = Math.max(...placed.map((n) => n.transform.x + n.transform.width)) + 160;
  const top = Math.min(...placed.map((n) => n.transform.y));
  const bx = Math.min(...moved.map((n) => n.transform.x)), by = Math.min(...moved.map((n) => n.transform.y));
  for (const n of moved) out.set(n.dbml!, { ...n, transform: { ...n.transform, x: n.transform.x - bx + right, y: n.transform.y - by + top } });
  // new notes: the usual place
  placeNew(news.filter((n) => n.dbml!.startsWith('note:')), olds, out);
}

/** A group container wraps its tables (plus room for its title). */
function fitGroups(out: Map<string, DiagramNode>) {
  for (const [k, g] of out) {
    if (!k.startsWith('group:')) continue;
    const members = [...out.values()].filter((n) => n.parentId === g.id);
    if (!members.length) continue;
    const x = Math.min(...members.map((n) => n.transform.x)) - GROUP_PAD, y = Math.min(...members.map((n) => n.transform.y)) - GROUP_HEAD;
    const r = Math.max(...members.map((n) => n.transform.x + n.transform.width)) + GROUP_PAD, b = Math.max(...members.map((n) => n.transform.y + n.transform.height)) + GROUP_PAD;
    const t = g.transform;
    if (t.x !== x || t.y !== y || t.width !== r - x || t.height !== b - y) out.set(k, { ...g, transform: { ...t, x, y, width: r - x, height: b - y } });
  }
}

/** "Auto-arrange" for a database page. */
export function arrangeDb(page: DiagramPage, ast: DbmlAst) { return reconcile(page, ast, { layout: true }); }

