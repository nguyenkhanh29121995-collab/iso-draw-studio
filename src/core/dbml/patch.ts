/**
 * Canvas → code. When an edit on the canvas touches something drawn from DBML (rename or delete a
 * table, edit its columns, colour or note, draw or delete a relationship, add a table, move a table
 * in or out of a group, edit a sticky note), the DBML text is changed at exactly those places — the
 * rest of the user's code (formatting, comments, things the diagram does not show) stays as written.
 * Then the page is reconciled with the new text, in the same undo step (see syncCanvasEdit).
 */
import { isColumnPort, COLUMN_PORT, visibleTableColumns, tableLayout } from '../tableLayout';
import { parsePerimeterPort } from '../routing';
import type { DiagramEdge, DiagramNode, DiagramPage, TableColumn } from '../types';
import { findTable, KNOWN, parseDbml, tableKey, type ColumnAst, type DbmlAst, type DepAst, type DepEdge, type Range, type Setting, type TableAst } from './parse';
import { columnLine, propValue, quoteName, quoteString, tableBlock } from './print';
import { DEFAULT_REF_COLOR, depKey, reconcile } from './reconcile';
import { applyEdits as apply, renameColumn, renameGroup, renameTable, type Edit } from './refactor';

/** a range widened to whole lines (with its line break, and one blank line after a block) */
function lines(src: string, r: Range, block = false): Edit {
  let s = r.start, e = r.end;
  while (s > 0 && (src[s - 1] === ' ' || src[s - 1] === '\t')) s--;
  const lineStart = s === 0 || src[s - 1] === '\n';
  while (e < src.length && src[e] !== '\n' && /[ \t,]/.test(src[e])) e++;
  // a trailing // comment on the same line goes with it
  if (src.startsWith('//', e)) while (e < src.length && src[e] !== '\n') e++;
  if (lineStart && (e === src.length || src[e] === '\n')) {
    if (src[e] === '\n') e++;
    if (block) while (src[e] === '\n' || (src[e] === '\r' && src[e + 1] === '\n')) e += src[e] === '\r' ? 2 : 1;
    return { start: s, end: e, text: '' };
  }
  return { start: r.start, end: r.end, text: '' };
}

/** "[a, b: c]" with each key set to its value (removed when undefined), in one edit; a new bracket
 *  when there is none. Settings keep their order; new ones go at the end. */
function setSettings(src: string, settings: Setting[], range: Range | undefined, insertAt: number, updates: { key: string; value: string | undefined; aliases?: string[] }[]): Edit | undefined {
  const list = settings.map((st) => ({ key: st.key, text: src.slice(st.range.start, st.range.end), raw: st.raw }));
  let changed = false;
  for (const u of updates) {
    const keys = [u.key, ...(u.aliases ?? [])];
    const i = list.findIndex((x) => keys.includes(x.key));
    const text = u.value === '' ? u.key : `${u.key}: ${u.value}`;
    if (u.value === undefined) { if (i >= 0) { list.splice(i, 1); changed = true; } continue; }
    if (i >= 0) { if (list[i].raw !== u.value) { list[i] = { key: u.key, text, raw: u.value }; changed = true; } continue; }
    list.push({ key: u.key, text, raw: u.value }); changed = true;
  }
  if (!changed) return undefined;
  const text = list.length ? `[${list.map((x) => x.text).join(', ')}]` : '';
  if (range) return text ? { ...range, text } : { start: range.start - (src[range.start - 1] === ' ' ? 1 : 0), end: range.end, text: '' };
  return text ? { start: insertAt, end: insertAt, text: ' ' + text } : undefined;
}

const MODELED = new Set(['pk', 'primary key', 'not null', 'null', 'unique', 'increment', 'default', 'note']);
/** column definition text for the canvas' version of a column, keeping settings the canvas does not edit */
function columnText(src: string, old: ColumnAst | undefined, c: TableColumn) {
  const extra = old ? old.settings.filter((s) => !MODELED.has(s.key)).map((s) => src.slice(s.range.start, s.range.end)) : [];
  return columnLine({ name: c.name, type: c.type, pk: c.pk, notNull: c.notNull, unique: c.unique, increment: c.increment, default: c.default, note: c.note }, extra);
}
const columnEqual = (a: ColumnAst, b: TableColumn) => a.name === b.name && a.type === b.type && !!a.pk === !!b.pk && !!a.notNull === !!b.notNull && !!a.unique === !!b.unique
  && !!a.increment === !!b.increment && (a.default ?? undefined) === (b.default ?? undefined) && (a.note ?? undefined) === (b.note ?? undefined);

const splitTitle = (title: string): [string | undefined, string] => {
  const m = /^\s*([^.\s]+)\.([^.]+?)\s*$/.exec(title);
  return m ? [m[1], m[2]] : [undefined, title.trim() || 'table'];
};
const DEFAULT_STROKE = '#2b2a27';

/** the table row under a perimeter port / column port of a connector end */
function columnAt(n: DiagramNode, portId: string | undefined): string | undefined {
  const all = n.columns ?? [], cols = visibleTableColumns(n);
  if (!all.length) return undefined;
  if (isColumnPort(portId)) { const name = portId!.slice(COLUMN_PORT.length); if (all.some((c) => c.name === name)) return name; }
  if (!cols.length) return undefined;
  const p = parsePerimeterPort(portId);
  if (p && (p.side === 'e' || p.side === 'w')) {
    const { header, row } = tableLayout(n.transform.height, cols.length);
    const i = Math.floor((p.offset * n.transform.height - header) / Math.max(1, row));
    if (i >= 0 && i < cols.length) return cols[i].name;
  }
  return undefined;
}

/**
 * The page after a canvas edit `before → after` (DBML unchanged by the edit itself): the DBML with the
 * edit written into it, reconciled. Undefined when the edit touched nothing drawn from DBML, or the
 * code has syntax errors (then it cannot be changed safely and stays as it is).
 */
export function syncCanvasEdit(before: DiagramPage, after: DiagramPage): DiagramPage | undefined {
  const src0 = before.dbml;
  if (src0 === undefined || after.dbml !== src0) return undefined;
  if (!touchesDb(before, after)) return undefined;
  let ast = parseDbml(src0);
  if (ast.errors.length) return ast.errors.some((d) => d.message.endsWith('is defined twice')) ? before : undefined;
  // A conflicting rename is an invalid code draft. Keep the last valid graph, including both IDs.
  for (const a of after.nodes) {
    const b = before.nodes.find((n) => n.id === a.id);
    if (!b?.dbml?.startsWith('table:') || a.text.title === b.text.title) continue;
    const original = ast.tables.find((t) => 'table:' + tableKey(t) === b.dbml);
    if (!original) continue;
    const [schema, name] = splitTitle(a.text.title);
    if (ast.tables.some((t) => t !== original && t.name === name && t.schema === (schema ?? original.schema))) {
      const draft = apply(src0, [{ ...original.nameRange, text: (schema || original.schema !== 'public' ? quoteName(schema ?? original.schema) + '.' : '') + quoteName(name) }]);
      return { ...before, dbml: draft };
    }
  }
  let src = src0;
  let page = after;
  const step = (edits: (Edit | undefined)[]) => {
    const list = edits.filter((e): e is Edit => !!e);
    if (!list.length) return;
    src = apply(src, list);
    ast = parseDbml(src);
  };
  const beforeById = new Map(before.nodes.map((n) => [n.id, n]));
  const afterById = new Map(after.nodes.map((n) => [n.id, n]));
  const survivingTwin = (id: string) => {
    const key = beforeById.get(id)?.dbml;
    return !!key?.startsWith('table:') && !afterById.has(id) && after.nodes.some((n) => n.dbml === key);
  };
  const repairTwins = before.nodes.some((n) => survivingTwin(n.id));
  const tableOf = (n: DiagramNode | undefined): TableAst | undefined => {
    const k = n?.dbml?.startsWith('table:') ? n.dbml.slice(6) : undefined;
    return k ? ast.tables.find((t) => tableKey(t) === k) : undefined;
  };
  const refsTo = (t: TableAst) => ast.refs.filter((r) => r.ends.some((e) => findTable(ast, e.table) === t));

  // 1. deleted tables, groups, notes (and the relationships of deleted tables)
  {
    const edits: (Edit | undefined)[] = [];
    for (const b of before.nodes) {
      if (!b.dbml || afterById.has(b.id)) continue;
      if (b.dbml.startsWith('table:')) {
        if (after.nodes.some((n) => n.dbml === b.dbml)) continue; // legacy copied key still in use
        const t = tableOf(b); if (!t) continue;
        edits.push(lines(src, t.range, true));
        for (const r of refsTo(t)) {
          if (r.inline && r.inline.table !== t) edits.push(inlineRefRemoval(src, r.inline.column, r.range));
          else if (!r.inline) edits.push(lines(src, r.range));
        }
        for (const g of ast.groups) for (const m of g.members) if (findTable(ast, m.table) === t) edits.push(lines(src, m.range));
        // its lineage, its place in views, its Metadata
        for (const d of ast.deps) {
          const touching = d.edges.filter((e) => e.from.table === t || e.to.table === t);
          if (!touching.length || (d.form === 'inline' && d.inline!.table === t)) continue;
          edits.push(...depRemoval(src, d, touching));
        }
        for (const v of ast.views) for (const part of v.parts) if (part.kind === 'tables') for (const it of part.items) if (findTable(ast, it.parts) === t) edits.push(lines(src, it.range));
        for (const md of ast.metadata) if ((md.kind === 'table' && findTable(ast, md.target) === t) || (md.kind === 'column' && md.target.length > 1 && findTable(ast, md.target.slice(0, -1)) === t)) edits.push(lines(src, md.range, true));
      } else if (b.dbml.startsWith('group:')) {
        const g = ast.groups.find((x) => 'group:' + x.name === b.dbml); if (g) edits.push(lines(src, g.range, true));
      } else if (b.dbml.startsWith('note:')) {
        const n = ast.notes.find((x) => 'note:' + x.name === b.dbml); if (n) edits.push(lines(src, n.range, true));
      }
    }
    step(edits);
  }

  // 2. deleted or reconnected relationships
  const afterEdges = new Map(after.edges.map((e) => [e.id, e]));
  const reconnected: DiagramEdge[] = [];
  const addDeps: string[] = [];
  {
    const edits: (Edit | undefined)[] = [];
    for (const e of before.edges) {
      if (!e.dbml) continue;
      const now = afterEdges.get(e.id);
      const moved = now && (now.source.nodeId !== e.source.nodeId || now.target.nodeId !== e.target.nodeId || now.source.portId !== e.source.portId || now.target.portId !== e.target.portId);
      if (now && !moved) continue;
      if (!now && (after.edges.some((x) => x.dbml === e.dbml) || survivingTwin(e.source.nodeId) || survivingTwin(e.target.nodeId))) continue;
      if (e.dbml.startsWith('dep:')) {
        const found = findDep(ast, e.dbml); if (!found) continue;
        if (now && moved) {
          const a = afterById.get(now.source.nodeId), b = afterById.get(now.target.nodeId);
          const ea = a ? depEndText(a, now.source.portId) : undefined, eb = b ? depEndText(b, now.target.portId) : undefined;
          if (ea && eb && found.dep.form !== 'inline') { edits.push({ ...found.edge.range, text: `${ea} -> ${eb}` }); continue; }
          if (ea && eb) { edits.push(...depRemoval(src, found.dep, [found.edge])); addDeps.push(`Dep: ${ea} -> ${eb}`); continue; }
        }
        edits.push(...depRemoval(src, found.dep, [found.edge]));
        continue;
      }
      const r = ast.refs.find((x) => refKey(ast, x) === e.dbml);
      if (!r) continue;
      edits.push(r.inline ? inlineRefRemoval(src, r.inline.column, r.range) : lines(src, r.range));
      if (now && moved) reconnected.push(now);
    }
    step(edits);
  }

  // 2b. a relationship's ends or colour changed on the canvas: its Ref says so (cardinality, ?, color)
  {
    const edits: (Edit | undefined)[] = [];
    for (const e of after.edges) {
      const b = before.edges.find((x) => x.id === e.id);
      if (!b || !e.dbml?.startsWith('ref:') || e === b) continue;
      const r = ast.refs.find((x) => refKey(ast, x) === e.dbml);
      if (!r || r.inline) continue;
      const styled = !(e.style.arrowStart === b.style.arrowStart && e.style.arrowEnd === b.style.arrowEnd && e.style.color === b.style.color && e.style.dash === b.style.dash);
      // the connector's label is the relationship's note; its data, the custom properties
      const updates = [
        ...((e.label ?? '') !== (b.label ?? '') ? [{ key: 'note', value: e.label?.trim() ? quoteString(e.label.trim()) : undefined }] : []),
        ...propUpdates(b.data, e.data, KNOWN.ref)
      ];
      if (!styled) { if (updates.length) edits.push(setSettings(src, r.settings, r.settingsRange, r.range.end, updates)); continue; }
      const many = (h: string) => h === 'many' || h === 'zeroMany' || h === 'oneMany';
      const ends = e.style.arrowStart !== b.style.arrowStart || e.style.arrowEnd !== b.style.arrowEnd;
      const op = ends ? (many(e.style.arrowStart) && many(e.style.arrowEnd) ? '<>' : many(e.style.arrowStart) ? '>' : many(e.style.arrowEnd) ? '<' : '-') : r.op;
      const lo = ends ? e.style.arrowStart.startsWith('zero') : r.leftOptional, ro = ends ? e.style.arrowEnd.startsWith('zero') : r.rightOptional;
      const replaced = new Set(['color', 'inactive', ...updates.map((u) => u.key)]);
      const settings = r.settings.filter((x) => !replaced.has(x.key)).map((x) => src.slice(x.range.start, x.range.end));
      if (e.style.color && e.style.color.toLowerCase() !== DEFAULT_REF_COLOR) settings.push(`color: ${e.style.color}`);
      if (e.style.dash !== 'solid' && !(e.style.dash === 'dotted' && r.settings.some((x) => x.key === 'polymorphic'))) settings.push('inactive');
      for (const u of updates) if (u.value !== undefined) settings.push(`${u.key}: ${u.value}`);
      const endText = (end: typeof r.ends[0]) => src.slice(end.tableRange.start, end.tableRange.end) + '.' + (end.columns.length > 1 ? `(${end.columns.map(quoteName).join(', ')})` : quoteName(end.columns[0]));
      edits.push({ ...r.range, text: `Ref${r.name ? ' ' + quoteName(r.name) : ''}: ${endText(r.ends[0])} ${lo ? '?' : ''}${op}${ro ? '?' : ''} ${endText(r.ends[1])}${settings.length ? ` [${settings.join(', ')}]` : ''}` });
    }
    step(edits);
  }

  // 3. renamed tables, groups; table colour, note; columns; group membership; sticky note text / colour
  {
    const renames: (Edit | undefined)[] = [];
    for (const a of after.nodes) {
      const b = beforeById.get(a.id);
      if (!b || !a.dbml || a === b) continue;
      if (a.dbml.startsWith('table:')) {
        const t = tableOf(a); if (!t) continue;
        if (a.text.title !== b.text.title) { const [schema, name] = splitTitle(a.text.title); renames.push(...renameTable(src, ast, t, schema ? `${schema}.${name}` : name)); }
      } else if (a.dbml.startsWith('group:') && a.text.title !== b.text.title) {
        const g = ast.groups.find((x) => 'group:' + x.name === a.dbml); if (g) renames.push(...renameGroup(src, ast, g, a.text.title.trim() || g.name));
      }
    }
    step(renames);

    const edits: (Edit | undefined)[] = [];
    for (const a of after.nodes) {
      const b = beforeById.get(a.id);
      if (!b || !a.dbml || a === b) continue;
      if (a.dbml.startsWith('table:')) {
        // the table may have been renamed just now: find it by its new title
        const [schema, name] = splitTitle(a.text.title);
        const t = ast.tables.find((x) => x.name === name && (!schema || x.schema === schema)) ?? tableOf(a);
        if (!t) continue;
        const updates: { key: string; value: string | undefined }[] = [];
        if (a.style.stroke !== b.style.stroke) updates.push({ key: 'headercolor', value: a.style.stroke && a.style.stroke !== DEFAULT_STROKE ? a.style.stroke : undefined });
        if ((a.tooltip ?? '') !== (b.tooltip ?? '')) {
          const inSettings = t.settings.find((x) => x.key === 'note');
          if (t.noteRange && !inSettings) edits.push({ ...t.noteRange, text: quoteString(a.tooltip ?? '') });
          else updates.push({ key: 'note', value: a.tooltip ? quoteString(a.tooltip) : undefined });
        }
        updates.push(...propUpdates(b.data, a.data, KNOWN.table));
        if (updates.length) edits.push(setSettings(src, t.settings, t.settingsRange, t.alias ? aliasEnd(src, t) : t.nameRange.end, updates));
        if (JSON.stringify(a.columns) !== JSON.stringify(b.columns)) edits.push(...columnEdits(src, ast, t, b.columns ?? [], a.columns ?? []));
        // group membership follows the container the table now sits in
        if (a.parentId !== b.parentId) {
          const from = b.parentId ? afterById.get(b.parentId) ?? beforeById.get(b.parentId) : undefined;
          const to = a.parentId ? afterById.get(a.parentId) : undefined;
          const gFrom = from?.dbml?.startsWith('group:') ? ast.groups.find((x) => 'group:' + x.name === from.dbml) : undefined;
          const gTo = to?.dbml?.startsWith('group:') ? ast.groups.find((x) => 'group:' + x.name === to.dbml) : undefined;
          if (gFrom) for (const m of gFrom.members) if (findTable(ast, m.table) === t) edits.push(lines(src, m.range));
          if (gTo && !gTo.members.some((m) => findTable(ast, m.table) === t)) edits.push(insertBeforeClose(src, gTo.bodyClose, (t.schema !== 'public' ? quoteName(t.schema) + '.' : '') + quoteName(t.name)));
        }
      } else if (a.dbml.startsWith('note:')) {
        const n = ast.notes.find((x) => 'note:' + x.name === a.dbml); if (!n) continue;
        if (a.text.title !== b.text.title) edits.push({ ...n.textRange, text: quoteString(a.text.title) });
        const updates = [...(a.style.fill !== b.style.fill ? [{ key: 'color', value: a.style.fill || undefined }] : []), ...propUpdates(b.data, a.data, KNOWN.note)];
        if (updates.length) edits.push(setSettings(src, n.settings, n.settingsRange, n.nameRange.end, updates));
      } else if (a.dbml.startsWith('group:')) {
        const g = ast.groups.find((x) => x.name === a.text.title.trim()) ?? ast.groups.find((x) => 'group:' + x.name === a.dbml); if (!g) continue;
        const updates = propUpdates(b.data, a.data, KNOWN.group);
        if (updates.length) edits.push(setSettings(src, g.settings, g.settingsRange, g.nameRange.end, updates));
      }
    }
    step(edits);
  }

  // 4. new tables dropped on the page; new relationships drawn between tables
  {
    const add: string[] = [];
    const newKeys = new Map<string, string>(); // node id → table key it becomes
    for (const a of after.nodes) {
      if (a.kind !== 'table' || a.dbml || beforeById.has(a.id)) continue;
      let [schema, name] = splitTitle(a.text.title || 'table');
      const taken = (n: string) => ast.tables.some((t) => t.name === n && t.schema === (schema ?? 'public')) || [...newKeys.values()].includes(`${schema ?? 'public'}.${n}`);
      if (taken(name)) { let i = 2; while (taken(`${name}_${i}`)) i++; name = `${name}_${i}`; }
      add.push(tableBlock({ schema, name, columns: (a.columns ?? []).map((c) => ({ ...c })) }));
      newKeys.set(a.id, `${schema ?? 'public'}.${name}`);
    }
    const nodeTable = (id: string) => {
      const n = afterById.get(id); if (!n) return undefined;
      if (newKeys.has(id)) return { node: n, key: newKeys.get(id)! };
      if (n.dbml?.startsWith('table:')) return { node: n, key: n.dbml.slice(6) };
      return undefined;
    };
    const drawn: string[] = [];
    for (const e of [...after.edges.filter((x) => !x.dbml && !before.edges.some((y) => y.id === x.id)), ...reconnected]) {
      const a = nodeTable(e.source.nodeId), b = nodeTable(e.target.nodeId);
      if (!a || !b) continue;
      const ca = columnAt(a.node, e.source.portId), cb = columnAt(b.node, e.target.portId);
      const target = cb ?? (b.node.columns ?? []).find((c) => c.pk)?.name ?? b.node.columns?.[0]?.name;
      const guess = (a.node.columns ?? []).find((c) => !c.pk && new RegExp(`^${escapeRe(b.key.split('.').pop()!.replace(/s$/, ''))}s?_?id$`, 'i').test(c.name))?.name;
      const source = ca ?? guess ?? (a.node.columns ?? []).find((c) => !c.pk)?.name ?? a.node.columns?.[0]?.name;
      if (!source || !target) continue;
      const end = (key: string, col: string) => { const [sc, nm] = [key.slice(0, key.indexOf('.')), key.slice(key.indexOf('.') + 1)]; return (sc !== 'public' ? quoteName(sc) + '.' : '') + quoteName(nm) + '.' + quoteName(col); };
      add.push(`Ref: ${end(a.key, source)} > ${end(b.key, target)}`);
      drawn.push(e.id);
    }
    add.push(...addDeps);
    if (add.length) {
      const sep = src.endsWith('\n\n') ? '' : src.endsWith('\n') ? '\n' : src ? '\n\n' : '';
      src = src + sep + add.join('\n\n') + '\n';
      ast = parseDbml(src);
    }
    // the drawn connectors are replaced by the relationship's own; new tables keep their block
    if (drawn.length || newKeys.size) page = { ...page, edges: page.edges.filter((e) => !drawn.includes(e.id)), nodes: page.nodes.map((n) => (newKeys.has(n.id) ? { ...n, dbml: 'table:' + newKeys.get(n.id) } : n)) };
  }

  if (src === src0 && !repairTwins) return undefined;
  if (ast.errors.length) return undefined; // never write code that does not parse
  return { ...reconcile(page, ast), dbml: src };
}

/** custom property changes (Data tab) as settings updates; DBML's own keys are left alone */
function propUpdates(before: Record<string, string> | undefined, after: Record<string, string> | undefined, known: string[]) {
  const a = before ?? {}, b = after ?? {};
  const out: { key: string; value: string | undefined }[] = [];
  for (const [k, v] of Object.entries(b)) {
    const key = k.trim().toLowerCase();
    if (!key || known.includes(key) || /[:,[\]{}'"`]/.test(key)) continue;
    if (a[k] !== v) out.push({ key, value: propValue(v) });
  }
  for (const k of Object.keys(a)) if (!(k in b) && !known.includes(k.toLowerCase())) out.push({ key: k.toLowerCase(), value: undefined });
  return out;
}

/** the Dep (and which of its edges) a lineage connector was drawn from */
function findDep(ast: DbmlAst, key: string): { dep: DepAst; edge: DepEdge } | undefined {
  for (const dep of ast.deps) for (const edge of dep.edges) {
    if (edge.from.table && edge.to.table && depKey(edge.from.table, edge.from.column, edge.to.table, edge.to.column) === key) return { dep, edge };
  }
  return undefined;
}
/** remove some edges of a Dep: the whole statement when none would be left */
function depRemoval(src: string, d: DepAst, edges: DepEdge[]): (Edit | undefined)[] {
  if (d.form === 'inline') {
    const host = d.inline!.column ?? d.inline!.table;
    return [settingRemoval(src, host.settings, host.settingsRange, d.range)];
  }
  if (d.form === 'short' || edges.length >= d.edges.length) return [lines(src, d.range, d.form === 'block')];
  return edges.map((e) => lines(src, e.range));
}
/** a lineage end for a connector end: table, or table.column on a row */
function depEndText(n: DiagramNode, portId: string | undefined): string | undefined {
  const key = n.dbml?.startsWith('table:') ? n.dbml.slice(6) : undefined;
  if (!key) return undefined;
  const dot = key.indexOf('.'), sc = key.slice(0, dot), nm = key.slice(dot + 1);
  const table = (sc !== 'public' ? quoteName(sc) + '.' : '') + quoteName(nm);
  const col = isColumnPort(portId) ? columnAt(n, portId) : undefined;
  return col ? `${table}.${quoteName(col)}` : table;
}
/** one setting (by its range) taken out of a [ … ] list */
function settingRemoval(src: string, settings: Setting[], range: Range | undefined, which: Range): Edit | undefined {
  if (!range) return undefined;
  const kept = settings.filter((s) => s.range.start !== which.start).map((s) => src.slice(s.range.start, s.range.end));
  return kept.length ? { ...range, text: `[${kept.join(', ')}]` } : { start: range.start - (src[range.start - 1] === ' ' ? 1 : 0), end: range.end, text: '' };
}

function escapeRe(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function lineStartOf(src: string, at: number) { let i = at; while (i > 0 && src[i - 1] !== '\n') i--; return i; }
function aliasEnd(src: string, t: TableAst) { const m = new RegExp(`^\\s+as\\s+("[^"]*"|[^\\s\\[{]+)`, 'i').exec(src.slice(t.nameRange.end)); return t.nameRange.end + (m ? m[0].length : 0); }

/** a column's inline `ref: …` removed from its settings */
function inlineRefRemoval(src: string, col: ColumnAst, refRange: Range): Edit | undefined {
  if (!col.settingsRange) return undefined;
  const kept = col.settings.filter((s) => s.range.start !== refRange.start).map((s) => src.slice(s.range.start, s.range.end));
  return kept.length ? { ...col.settingsRange, text: `[${kept.join(', ')}]` } : { start: col.settingsRange.start - (src[col.settingsRange.start - 1] === ' ' ? 1 : 0), end: col.settingsRange.end, text: '' };
}

/** the key reconcile gives a relationship */
export function refKey(ast: DbmlAst, r: DbmlAst['refs'][number]) {
  const [a, b] = r.ends.map((e) => findTable(ast, e.table));
  if (!a || !b) return '';
  return `ref:${tableKey(a)}.(${r.ends[0].columns.join(',')})${r.op}${tableKey(b)}.(${r.ends[1].columns.join(',')})`;
}

/** Only select a relationship from a successfully applied DBML revision. The full Ref
 * key (including its columns and operator) is required; a table pair is ambiguous. */
export function refAtCaret(page: DiagramPage, ast: DbmlAst, at: number): DiagramEdge | undefined {
  if (ast.errors.length) return undefined;
  const ref = ast.refs.find((r) => at >= r.range.start && at <= r.range.end);
  if (!ref) return undefined;
  const key = refKey(ast, ref);
  return key ? page.edges.find((e) => e.dbml === key) : undefined;
}

/** Column list changes: renamed / retyped / re-flagged columns rewritten in place, removed ones
 *  deleted, new ones inserted after their neighbour; renamed columns renamed in relationships too. */
function columnEdits(src: string, ast: DbmlAst, t: TableAst, was: TableColumn[], now: TableColumn[]): (Edit | undefined)[] {
  const edits: (Edit | undefined)[] = [];
  const own = t.columns.filter((c) => !c.fromPartial);
  const astByName = new Map(own.map((c) => [c.name, c]));
  // pair old and new rows: same index with the same name, else by name, else a rename at the same index
  const pairs = new Map<number, ColumnAst>(); // new index → old column
  const usedOld = new Set<ColumnAst>();
  now.forEach((c, i) => { const o = astByName.get(c.name); if (o && was.some((w) => w.name === c.name)) { pairs.set(i, o); usedOld.add(o); } });
  now.forEach((_c, i) => {
    if (pairs.has(i)) return;
    const w = was[i]; const o = w ? astByName.get(w.name) : undefined;
    if (o && !usedOld.has(o) && !now.some((x) => x.name === w.name)) { pairs.set(i, o); usedOld.add(o); }
  });
  for (const o of own) if (!usedOld.has(o)) edits.push(lines(src, o.range));
  let prev: ColumnAst | undefined;
  now.forEach((c, i) => {
    const o = pairs.get(i);
    if (o) {
      if (!columnEqual(o, c)) edits.push({ ...o.range, text: columnText(src, o, c) });
      // a rename reaches relationships, indexes, lineage, Metadata and records (not the definition: rewritten above)
      if (o.name !== c.name) edits.push(...renameColumn(src, ast, t, o.name, c.name).filter((x) => x.start !== o.nameRange.start || columnEqual(o, c)));
      prev = o;
      return;
    }
    // a new column: after the previous one's line, or first in the table (a table written on one
    // line gets it on a line of its own before the closing brace)
    const line = columnText(src, undefined, c);
    if (!src.slice(t.bodyOpen, t.bodyClose).includes('\n')) { edits.push({ start: t.bodyClose, end: t.bodyClose, text: `\n  ${line}\n` }); return; }
    const at = prev ? lineEndAfter(src, prev.range.end) : afterBrace(src, t.bodyOpen);
    const indent = prev ? indentOf(src, prev.range.start) : '  ';
    edits.push({ start: at, end: at, text: `${indent}${line}\n` });
  });
  return edits;
}
/** `text` as the last item of a { … } block: on its own line, or before the brace on a one-line block */
function insertBeforeClose(src: string, close: number, text: string): Edit {
  const ls = lineStartOf(src, close);
  if (/^[ \t]*$/.test(src.slice(ls, close))) return { start: ls, end: ls, text: `  ${text}\n` };
  return { start: close, end: close, text: `${/\s/.test(src[close - 1] ?? '') ? '' : ' '}${text} ` };
}
function lineEndAfter(src: string, at: number) { const nl = src.indexOf('\n', at); return nl < 0 ? src.length : nl + 1; }
function afterBrace(src: string, bodyOpen: number) { const nl = src.indexOf('\n', bodyOpen); return nl < 0 ? bodyOpen : nl + 1; }
function indentOf(src: string, at: number) { const s = lineStartOf(src, at); return /^[ \t]*/.exec(src.slice(s))![0] || '  '; }

/** Did the edit change anything the code describes? (Positions, sizes and styling do not.) */
function touchesDb(before: DiagramPage, after: DiagramPage): boolean {
  if (before.nodes === after.nodes && before.edges === after.edges) return false;
  const bn = new Map(before.nodes.map((n) => [n.id, n]));
  for (const a of after.nodes) {
    const b = bn.get(a.id);
    if (!b) { if (a.kind === 'table') return true; continue; }
    if (a === b || !a.dbml) continue;
    if (a.text.title !== b.text.title || a.columns !== b.columns && JSON.stringify(a.columns) !== JSON.stringify(b.columns) || a.style.stroke !== b.style.stroke
      || a.tooltip !== b.tooltip || a.parentId !== b.parentId || (a.dbml.startsWith('note:') && a.style.fill !== b.style.fill)
      || (a.data !== b.data && JSON.stringify(a.data) !== JSON.stringify(b.data))) return true;
  }
  const an = new Set(after.nodes.map((n) => n.id));
  if (before.nodes.some((n) => n.dbml && !an.has(n.id))) return true;
  if (before.edges !== after.edges) {
    const be = new Map(before.edges.map((e) => [e.id, e]));
    for (const e of after.edges) {
      const b = be.get(e.id);
      if (!b) { if (!e.dbml) return true; continue; }
      if (e.dbml && e !== b && (e.source.nodeId !== b.source.nodeId || e.target.nodeId !== b.target.nodeId || e.source.portId !== b.source.portId || e.target.portId !== b.target.portId)) return true;
      if (e.dbml?.startsWith('ref:') && e !== b && (e.style.arrowStart !== b.style.arrowStart || e.style.arrowEnd !== b.style.arrowEnd || e.style.color !== b.style.color || e.style.dash !== b.style.dash
        || (e.label ?? '') !== (b.label ?? '') || (e.data !== b.data && JSON.stringify(e.data) !== JSON.stringify(b.data)))) return true;
    }
    const ae = new Set(after.edges.map((e) => e.id));
    if (before.edges.some((e) => e.dbml && !ae.has(e.id))) return true;
  }
  return false;
}

/** The page drawn from `text` (code → canvas). `layout` re-arranges every table. */
export function pageFromDbml(page: DiagramPage, text: string, layout = false): { page: DiagramPage; ast: DbmlAst } {
  const ast = parseDbml(text);
  if (ast.errors.length) return { page: page.dbml === text ? page : { ...page, dbml: text }, ast };
  const next = reconcile(page, ast, { layout });
  return { page: next.dbml === text && next === page ? page : { ...next, dbml: text }, ast };
}
