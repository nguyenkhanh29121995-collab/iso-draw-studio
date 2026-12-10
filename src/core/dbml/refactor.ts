/**
 * Renames in DBML code: a table, a column, an enum or a TableGroup renamed everywhere it is written
 * (its definition, relationships, indexes, groups, views, lineage, Metadata, records, column types),
 * as precise text edits — the rest of the code keeps its formatting. Used by canvas edits (patch.ts)
 * and by the editor's F2 / rename.
 */
import { depTarget, enumFor, findTable, type DbmlAst, type DepEnd, type EnumAst, type GroupAst, type Range, type TableAst } from './parse';
import { quoteField, quoteName } from './print';

export interface Edit { start: number; end: number; text: string }

/** Apply edits (any order). Overlapping edits: the one later in the text wins. */
export function applyEdits(src: string, edits: Edit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = src, last = Infinity;
  for (const e of sorted) {
    if (e.end > last) continue;
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    last = e.start;
  }
  return out;
}

const valid = (r: Range) => r.start >= 0 && r.end >= r.start;
/** the last ".segment" of a dotted name in the source, replaced */
function lastSegment(src: string, r: Range, text: string): Edit {
  const s = src.slice(r.start, r.end);
  const dot = s.lastIndexOf('.');
  return { start: dot < 0 ? r.start : r.start + dot + 1, end: r.end, text };
}

/** Rename table `t` to `title` ("name" or "schema.name"). */
export function renameTable(_src: string, ast: DbmlAst, t: TableAst, title: string): Edit[] {
  const m = /^\s*([^.\s]+)\.([^.]+?)\s*$/.exec(title);
  const schema = m ? m[1] : undefined, name = (m ? m[2] : title).trim();
  if (!name) return [];
  const whole = (schema ? quoteName(schema) + '.' : t.schema !== 'public' ? quoteName(t.schema) + '.' : '') + quoteName(name);
  const edits: Edit[] = [{ ...t.nameRange, text: whole }];
  const viaAlias = (parts: string[]) => parts.length === 1 && parts[0] === t.alias && t.alias !== t.name;
  const tableText = (parts: string[]) => (parts.length > 1 ? whole : quoteName(name));
  for (const r of ast.refs) for (const end of r.ends) {
    if (!valid(end.tableRange) || findTable(ast, end.table) !== t || viaAlias(end.table)) continue;
    edits.push({ ...end.tableRange, text: tableText(end.table) });
  }
  for (const g of ast.groups) for (const mem of g.members) if (findTable(ast, mem.table) === t && !viaAlias(mem.table)) edits.push({ ...mem.range, text: tableText(mem.table) });
  for (const v of ast.views) for (const part of v.parts) if (part.kind === 'tables') for (const it of part.items) if (findTable(ast, it.parts) === t && !viaAlias(it.parts)) edits.push({ ...it.range, text: tableText(it.parts) });
  const depEnd = (end: DepEnd) => {
    if (!valid(end.range) || end.table !== t) return;
    const tableParts = end.column ? end.parts.slice(0, -1) : end.parts;
    if (viaAlias(tableParts)) return;
    edits.push({ ...end.range, text: tableText(tableParts) + (end.column ? '.' + quoteName(end.column) : '') });
  };
  for (const d of ast.deps) for (const e of d.edges) { depEnd(e.from); depEnd(e.to); }
  for (const md of ast.metadata) {
    if (md.kind === 'table' && findTable(ast, md.target) === t) edits.push({ ...md.targetRange, text: tableText(md.target) });
    if (md.kind === 'column' && md.target.length > 1 && findTable(ast, md.target.slice(0, -1)) === t) edits.push({ ...md.targetRange, text: tableText(md.target.slice(0, -1)) + '.' + quoteName(md.target[md.target.length - 1]) });
  }
  if (t.records?.target && !viaAlias(t.records.target.parts)) edits.push({ ...t.records.target.range, text: tableText(t.records.target.parts) });
  return edits;
}

/** Rename column `from` of table `t`. */
export function renameColumn(src: string, ast: DbmlAst, t: TableAst, from: string, to: string): Edit[] {
  if (!to.trim() || from === to) return [];
  // in its table a field path stays a path (address.city); after "table." it is quoted
  const q = quoteName(to), qf = quoteField(to);
  const edits: Edit[] = [];
  const own = t.columns.find((c) => c.name === from && !c.fromPartial);
  if (own) edits.push({ ...own.nameRange, text: qf });
  for (const r of ast.refs) for (const end of r.ends) {
    if (findTable(ast, end.table) !== t) continue;
    end.columns.forEach((c, i) => { if (c === from && valid(end.columnRanges[i])) edits.push({ ...end.columnRanges[i], text: q }); });
  }
  for (const ix of t.indexes) for (const ic of ix.columns) if (ic.name === from && valid(ic.range) && ic.range.start > t.bodyOpen && ic.range.end < t.bodyClose) edits.push({ ...ic.range, text: qf });
  for (const d of ast.deps) for (const e of d.edges) for (const end of [e.from, e.to]) if (end.table === t && end.column === from && valid(end.range)) edits.push(lastSegment(src, end.range, q));
  for (const md of ast.metadata) if (md.kind === 'column' && md.target.length > 1 && md.target[md.target.length - 1] === from && findTable(ast, md.target.slice(0, -1)) === t) edits.push(lastSegment(src, md.targetRange, q));
  t.records?.columns.forEach((c, i) => { const r = t.records!.columnRanges?.[i]; if (c === from && r) edits.push({ ...r, text: qf }); });
  // the fields under a renamed document field move with it (address.city → home.city)
  for (const c of t.columns) if (!c.fromPartial && (c.name.startsWith(from + '.') || c.name.startsWith(from + '[]'))) edits.push({ ...c.nameRange, text: quoteField(to + c.name.slice(from.length)) });
  return edits;
}

/** Rename an enum: its definition and every column typed with it. */
export function renameEnum(src: string, ast: DbmlAst, en: EnumAst, to: string): Edit[] {
  if (!to.trim()) return [];
  const edits: Edit[] = [{ ...en.nameRange, text: quoteName(to) }];
  for (const t of [...ast.tables, ...ast.partials]) for (const c of t.columns) {
    if (c.fromPartial || enumFor(ast, c.type) !== en || (en.alias && c.type === en.alias)) continue;
    edits.push(lastSegment(src, c.typeRange, quoteName(to)));
  }
  return edits;
}

/** Rename a TableGroup: its definition, views that list it, its Metadata. */
export function renameGroup(_src: string, ast: DbmlAst, g: GroupAst, to: string): Edit[] {
  if (!to.trim()) return [];
  const q = quoteName(to);
  const edits: Edit[] = [{ ...g.nameRange, text: q }];
  for (const v of ast.views) for (const part of v.parts) if (part.kind === 'tablegroups') for (const it of part.items) if (it.parts.join('.') === g.name) edits.push({ ...it.range, text: q });
  for (const md of ast.metadata) if (md.kind === 'tablegroup' && md.target.join('.') === g.name) edits.push({ ...md.targetRange, text: q });
  return edits;
}

/** What a name at `offset` in the code refers to (for go-to-definition and rename). */
export type Symbol =
  | { kind: 'table'; table: TableAst; range: Range }
  | { kind: 'column'; table: TableAst; column: string; range: Range }
  | { kind: 'enum'; en: EnumAst; range: Range }
  | { kind: 'group'; group: GroupAst; range: Range };

export function symbolAt(src: string, ast: DbmlAst, offset: number): Symbol | undefined {
  const inR = (r: Range) => valid(r) && offset >= r.start && offset <= r.end;
  // the word under the caret, inside a dotted name: which segment
  const segOf = (r: Range) => {
    const s = src.slice(r.start, r.end);
    let i = 0;
    for (const m of s.matchAll(/("(?:[^"\\]|\\.)*"|[^.]+)/g)) { const a = r.start + m.index!, b = a + m[0].length; if (offset >= a && offset <= b) return { index: i, range: { start: a, end: b } }; i++; }
    return undefined;
  };
  for (const t of ast.tables) {
    if (inR(t.nameRange)) return { kind: 'table', table: t, range: t.nameRange };
    for (const c of t.columns) {
      if (!c.fromPartial && inR(c.nameRange)) return { kind: 'column', table: t, column: c.name, range: c.nameRange };
      if (!c.fromPartial && inR(c.typeRange)) { const en = enumFor(ast, c.type); if (en) return { kind: 'enum', en, range: c.typeRange }; }
    }
    for (const ix of t.indexes) for (const ic of ix.columns) if (ic.name && inR(ic.range)) return { kind: 'column', table: t, column: ic.name, range: ic.range };
  }
  for (const r of ast.refs) for (const end of r.ends) {
    const t = findTable(ast, end.table);
    if (!t) continue;
    if (inR(end.tableRange)) return { kind: 'table', table: t, range: end.tableRange };
    for (let i = 0; i < end.columns.length; i++) if (inR(end.columnRanges[i])) return { kind: 'column', table: t, column: end.columns[i], range: end.columnRanges[i] };
  }
  for (const d of ast.deps) for (const e of d.edges) for (const end of [e.from, e.to]) {
    if (!inR(end.range) || !end.table) continue;
    const seg = segOf(end.range);
    const tableSegs = end.column ? end.parts.length - 1 : end.parts.length;
    if (end.column && seg && seg.index >= tableSegs) return { kind: 'column', table: end.table, column: end.column, range: seg.range };
    return { kind: 'table', table: end.table, range: seg?.range ?? end.range };
  }
  for (const g of ast.groups) {
    if (inR(g.nameRange)) return { kind: 'group', group: g, range: g.nameRange };
    for (const m of g.members) if (inR(m.range)) { const t = findTable(ast, m.table); if (t) return { kind: 'table', table: t, range: m.range }; }
  }
  for (const v of ast.views) for (const part of v.parts) for (const it of part.items) {
    if (!inR(it.range)) continue;
    if (part.kind === 'tables') { const t = findTable(ast, it.parts); if (t) return { kind: 'table', table: t, range: it.range }; }
    if (part.kind === 'tablegroups') { const g = ast.groups.find((x) => x.name === it.parts.join('.')); if (g) return { kind: 'group', group: g, range: it.range }; }
  }
  for (const md of ast.metadata) {
    if (!inR(md.targetRange)) continue;
    if (md.kind === 'table') { const t = findTable(ast, md.target); if (t) return { kind: 'table', table: t, range: md.targetRange }; }
    if (md.kind === 'column') {
      const r = depTarget(ast, md.target);
      const seg = segOf(md.targetRange);
      if (r.table && r.column && seg && seg.index === md.target.length - 1) return { kind: 'column', table: r.table, column: r.column, range: seg.range };
      if (r.table) return { kind: 'table', table: r.table, range: md.targetRange };
    }
  }
  for (const en of ast.enums) if (inR(en.nameRange)) return { kind: 'enum', en, range: en.nameRange };
  return undefined;
}

/** Where a symbol is defined (for Ctrl+click / F12). */
export function definitionOf(sym: Symbol): Range {
  if (sym.kind === 'table') return sym.table.nameRange;
  if (sym.kind === 'column') return sym.table.columns.find((c) => c.name === sym.column && !c.fromPartial)?.nameRange ?? sym.table.nameRange;
  if (sym.kind === 'enum') return sym.en.nameRange;
  return sym.group.nameRange;
}

/** Edits that rename the symbol to `to`. */
export function renameSymbol(src: string, ast: DbmlAst, sym: Symbol, to: string): Edit[] {
  if (sym.kind === 'table') return renameTable(src, ast, sym.table, sym.table.schema !== 'public' && !to.includes('.') ? `${sym.table.schema}.${to}` : to);
  if (sym.kind === 'column') return renameColumn(src, ast, sym.table, sym.column, to);
  if (sym.kind === 'enum') return renameEnum(src, ast, sym.en, to);
  return renameGroup(src, ast, sym.group, to);
}
