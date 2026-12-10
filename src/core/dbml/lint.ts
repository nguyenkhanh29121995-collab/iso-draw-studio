/**
 * Schema checks beyond syntax: what a reviewer would point out in a database design. Each finding
 * has the source range it is about and, where the fix is mechanical, the edits that make it.
 * Messages are English templates with the names in "quotes" (the editor translates them the same
 * way as parser messages). Pure.
 */
import { findTable, polymorphicOf, refShape, type ColumnAst, type DbmlAst, type IndexAst, type TableAst } from './parse';
import { renameColumn, renameTable, type Edit } from './refactor';
import { dbKind } from './nosql';

export type LintLevel = 'warning' | 'info';
/** text with {placeholders}: the editor translates `template` and fills in `params` */
export interface LintText { template: string; params: Record<string, string | number> }
export interface LintIssue {
  rule: LintRule; level: LintLevel;
  /** in English, filled in */
  message: string; text: LintText;
  start: number; end: number; line: number;
  /** the edits are worked out when the fix is used (renames go through the whole code) */
  fix?: { label: string; text: LintText; edits: () => Edit[] };
}
export const fillText = (x: LintText) => x.template.replace(/\{(\w+)\}/g, (m, k: string) => (k in x.params ? String(x.params[k]) : m));
const say = (template: string, params: Record<string, string | number> = {}): LintText => ({ template, params });
const fix = (label: LintText, edits: Edit[] | (() => Edit[])) => ({ label: fillText(label), text: label, edits: typeof edits === 'function' ? edits : () => edits });
export type LintRule = 'no-pk' | 'fk-index' | 'fk-type' | 'ref-not-unique' | 'reserved' | 'name-length' | 'naming' | 'varchar-length'
  | 'dup-index' | 'orphan' | 'money-float' | 'enum-unused' | 'wide-table' | 'no-partition-key' | 'polymorphic-index';
export const LINT_RULES: { rule: LintRule; title: string }[] = [
  { rule: 'no-pk', title: 'Table without a primary key' },
  { rule: 'fk-index', title: 'Foreign key without an index' },
  { rule: 'fk-type', title: 'Foreign key type differs from the key it points at' },
  { rule: 'ref-not-unique', title: 'Relationship to a column that is not unique' },
  { rule: 'money-float', title: 'Money in a floating-point column' },
  { rule: 'varchar-length', title: 'MySQL varchar without a length' },
  { rule: 'name-length', title: 'Name longer than the database allows' },
  { rule: 'reserved', title: 'Name that is an SQL keyword' },
  { rule: 'naming', title: 'Name in another style than the rest' },
  { rule: 'dup-index', title: 'Index covered by another one' },
  { rule: 'polymorphic-index', title: 'Polymorphic key without a (type, id) index' },
  { rule: 'no-partition-key', title: 'Table without a partition key' },
  { rule: 'enum-unused', title: 'Enum no column uses' },
  { rule: 'orphan', title: 'Table with no relationships' },
  { rule: 'wide-table', title: 'Table with very many columns' }
];

/** words that need quoting in at least one of the databases the editor exports to */
const RESERVED: Record<string, string[]> = {
  postgres: ['all', 'analyse', 'analyze', 'and', 'any', 'array', 'as', 'asc', 'both', 'case', 'cast', 'check', 'collate', 'column', 'constraint', 'create', 'current_date', 'current_time', 'current_timestamp', 'current_user', 'default', 'desc', 'distinct', 'do', 'else', 'end', 'except', 'false', 'fetch', 'for', 'foreign', 'from', 'grant', 'group', 'having', 'in', 'intersect', 'into', 'leading', 'limit', 'not', 'null', 'offset', 'on', 'only', 'or', 'order', 'primary', 'references', 'returning', 'select', 'some', 'table', 'then', 'to', 'true', 'union', 'unique', 'user', 'using', 'when', 'where', 'window', 'with'],
  mysql: ['add', 'all', 'alter', 'and', 'as', 'asc', 'between', 'by', 'case', 'change', 'check', 'column', 'condition', 'constraint', 'create', 'cross', 'database', 'default', 'delete', 'desc', 'describe', 'distinct', 'drop', 'else', 'exists', 'false', 'for', 'foreign', 'from', 'group', 'groups', 'having', 'in', 'index', 'insert', 'interval', 'into', 'is', 'join', 'key', 'keys', 'like', 'limit', 'load', 'lock', 'match', 'not', 'null', 'on', 'option', 'or', 'order', 'primary', 'range', 'rank', 'read', 'references', 'rename', 'replace', 'row', 'rows', 'select', 'set', 'show', 'status_', 'table', 'then', 'to', 'true', 'union', 'unique', 'update', 'usage', 'use', 'using', 'values', 'when', 'where', 'with', 'year_month'],
  mssql: ['add', 'all', 'alter', 'and', 'any', 'as', 'asc', 'backup', 'between', 'by', 'case', 'check', 'column', 'constraint', 'create', 'cross', 'current', 'database', 'default', 'delete', 'desc', 'distinct', 'drop', 'else', 'end', 'exists', 'file', 'for', 'foreign', 'from', 'function', 'group', 'having', 'identity', 'in', 'index', 'insert', 'into', 'is', 'join', 'key', 'like', 'not', 'null', 'of', 'on', 'open', 'or', 'order', 'percent', 'plan', 'primary', 'public', 'references', 'rule', 'schema', 'select', 'session_user', 'set', 'table', 'then', 'to', 'top', 'tran', 'transaction', 'union', 'unique', 'update', 'user', 'values', 'view', 'when', 'where', 'with'],
  oracle: ['access', 'add', 'all', 'alter', 'and', 'any', 'as', 'asc', 'audit', 'between', 'by', 'char', 'check', 'cluster', 'column', 'comment', 'compress', 'connect', 'create', 'current', 'date', 'decimal', 'default', 'delete', 'desc', 'distinct', 'drop', 'else', 'exclusive', 'exists', 'file', 'float', 'for', 'from', 'grant', 'group', 'having', 'identified', 'immediate', 'in', 'increment', 'index', 'initial', 'insert', 'integer', 'intersect', 'into', 'is', 'level', 'like', 'lock', 'long', 'maxextents', 'minus', 'mode', 'modify', 'noaudit', 'nocompress', 'not', 'nowait', 'null', 'number', 'of', 'offline', 'on', 'online', 'option', 'or', 'order', 'pctfree', 'prior', 'public', 'raw', 'rename', 'resource', 'revoke', 'row', 'rowid', 'rownum', 'rows', 'select', 'session', 'set', 'share', 'size', 'smallint', 'start', 'successful', 'synonym', 'sysdate', 'table', 'then', 'to', 'trigger', 'uid', 'union', 'unique', 'update', 'user', 'validate', 'values', 'varchar', 'varchar2', 'view', 'whenever', 'where', 'with']
};
const DB_NAME: Record<string, string> = { postgres: 'PostgreSQL', mysql: 'MySQL', mssql: 'SQL Server', oracle: 'Oracle' };
/** the longest names each database takes (Oracle: 30 before 12.2, 128 since) */
const MAX_NAME: Record<string, number> = { postgres: 63, mysql: 64, mssql: 128, oracle: 30 };

const own = (t: TableAst) => t.columns.filter((c) => !c.name.startsWith('~') && !c.fromPartial);
const title = (t: TableAst) => (t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name);
const pkCols = (t: TableAst) => { const ix = t.indexes.find((x) => x.pk); return ix ? ix.columns.map((c) => c.name ?? '') : t.columns.filter((c) => c.pk).map((c) => c.name); };
/** a type without length, case or spelling variants: int / integer / int4 are one */
function baseType(t: string) {
  const x = t.toLowerCase().replace(/\s+(unsigned|signed|zerofill)\b/g, '').replace(/\s+/g, ' ').trim();
  if (/^(int|integer|int4|serial|mediumint)$/.test(x)) return 'int';
  if (/^(bigint|int8|bigserial|long)$/.test(x)) return 'bigint';
  if (/^(smallint|int2|smallserial)$/.test(x)) return 'smallint';
  if (/^(varchar|character varying|string|text|nvarchar)(\(.*\))?$/.test(x)) return x.replace(/^(character varying|string|nvarchar)/, 'varchar');
  if (/^(uuid|uniqueidentifier)$/.test(x)) return 'uuid';
  return x;
}

/** which database the code targets ('' when it says nothing, or for a NoSQL one) */
function sqlDb(ast: DbmlAst): string {
  const t = (ast.project?.databaseType ?? '').toLowerCase();
  if (/postgres/.test(t)) return 'postgres';
  if (/mysql|maria/.test(t)) return 'mysql';
  if (/sql server|mssql|azure sql/.test(t)) return 'mssql';
  if (/oracle/.test(t)) return 'oracle';
  return '';
}

/** naming style of one identifier */
function styleOf(n: string): 'snake' | 'camel' | 'pascal' | 'upper' | 'other' {
  if (/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(n)) return 'snake';
  if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(n)) return 'upper';
  if (/^[a-z][a-z0-9]*([A-Z][a-z0-9]*)+$/.test(n)) return 'camel';
  if (/^[A-Z][a-z0-9]+([A-Z][a-z0-9]*)*$/.test(n)) return 'pascal';
  return 'other';
}
const words = (n: string) => n.replace(/([a-z0-9])([A-Z])/g, '$1_$2').split(/[_\s]+/).filter(Boolean);
function restyle(n: string, style: 'snake' | 'camel' | 'pascal' | 'upper'): string {
  const w = words(n).map((x) => x.toLowerCase());
  if (style === 'snake') return w.join('_');
  if (style === 'upper') return w.join('_').toUpperCase();
  const cap = w.map((x) => x[0].toUpperCase() + x.slice(1));
  return style === 'pascal' ? cap.join('') : w[0] + cap.slice(1).join('');
}

export function lintDbml(src: string, ast: DbmlAst): LintIssue[] {
  const out: LintIssue[] = [];
  if (ast.errors.length) return out;
  const starts = [0];
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineOf = (at: number) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= at) lo = m; else hi = m - 1; } return lo + 1; };
  const add = (rule: LintRule, level: LintLevel, text: LintText, range: { start: number; end: number }, f?: LintIssue['fix']) =>
    out.push({ rule, level, message: fillText(text), text, start: range.start, end: range.end, line: lineOf(range.start), fix: f });
  const kind = dbKind(ast);
  const db = sqlDb(ast);
  const sql = kind === 'sql';
  const tables = ast.tables;
  /** a line of code at the indentation of the table's first column */
  const indentIn = (t: TableAst) => { const c = own(t)[0]; if (!c) return '  '; const ls = src.lastIndexOf('\n', c.range.start) + 1; return /^[ \t]*/.exec(src.slice(ls))![0] || '  '; };

  /* ---------- keys */
  for (const t of tables) {
    const cols = own(t);
    if (sql && !pkCols(t).length && cols.length) {
      const ind = indentIn(t);
      const id = cols.some((c) => c.name === 'id') ? undefined : `\n${ind}id integer [pk, increment]`;
      add('no-pk', 'warning', say('Table {table} has no primary key — rows cannot be told apart, and replication and ORMs need one', { table: title(t) }), t.nameRange,
        id ? fix(say('Add an id primary key'), [{ start: t.bodyOpen, end: t.bodyOpen, text: id }])
          : fix(say('Make id the primary key'), (() => { const c = cols.find((x) => x.name === 'id')!; return [c.settingsRange ? { start: c.settingsRange.start + 1, end: c.settingsRange.start + 1, text: 'pk, ' } : { start: c.typeRange.end, end: c.typeRange.end, text: ' [pk]' }]; })()));
    }
    if ((kind === 'cassandra' || kind === 'dynamodb') && cols.length && !cols.some((c) => c.partitionKey) && !cols.some((c) => c.pk)) {
      add('no-partition-key', 'warning', say('Table {table} has no partition key — the first column is taken; mark the one queries look rows up by', { table: title(t) }), t.nameRange);
    }
    if (cols.length > 60) add('wide-table', 'info', say('Table {table} has {n} columns — consider splitting rarely used ones into another table', { table: title(t), n: cols.length }), t.nameRange);
  }

  /* ---------- relationships */
  /** a column (or columns) is covered by an index starting with them, the primary key, or unique */
  const indexed = (t: TableAst, cols: string[]) => {
    const pk = pkCols(t);
    if (cols.every((c, i) => pk[i] === c)) return true;
    if (cols.length === 1 && t.columns.find((c) => c.name === cols[0])?.unique) return true;
    return t.indexes.some((ix) => cols.every((c, i) => ix.columns[i]?.name === c));
  };
  const uniqueOn = (t: TableAst, cols: string[]) => {
    const pk = pkCols(t);
    if (pk.length === cols.length && cols.every((c) => pk.includes(c))) return true;
    if (cols.length === 1 && t.columns.find((c) => c.name === cols[0])?.unique) return true;
    return t.indexes.some((ix) => ix.unique && ix.columns.length === cols.length && cols.every((c) => ix.columns.some((x) => x.name === c)));
  };
  const wantIndex = new Map<TableAst, string[][]>();
  for (const r of sql ? ast.refs : []) {
    if (r.settings.some((s) => s.key === 'inactive')) continue;
    const [a, b] = r.ends.map((e) => findTable(ast, e.table));
    if (!a || !b) continue;
    const poly = polymorphicOf(r);
    const sh = refShape(r);
    if (sh.fk === 'both') continue;
    const [child, ce, parent, pe] = sh.fk === 'left' ? [a, r.ends[0], b, r.ends[1]] : [b, r.ends[1], a, r.ends[0]];
    // where to point: the key column's definition (an inline ref has no endpoint text of its own)
    const at = child.columns.find((c) => c.name === ce.columns[0])?.nameRange ?? r.range;
    const atParent = parent.columns.find((c) => c.name === pe.columns[0])?.nameRange ?? r.range;
    if (poly) {
      const cols = [poly.typeColumn, ...ce.columns];
      if (child.columns.some((c) => c.name === poly.typeColumn) && !indexed(child, cols) && !(wantIndex.get(child) ?? []).some((x) => x.join() === cols.join())) {
        (wantIndex.get(child) ?? wantIndex.set(child, []).get(child)!).push(cols);
        add('polymorphic-index', 'warning', say('Polymorphic key {column} has no index on ({columns}) — lookups by type and id scan the table', { column: `${title(child)}.${ce.columns.join(', ')}`, columns: cols.join(', ') }), at, indexFix(child, cols));
      }
      continue;
    }
    if (!indexed(child, ce.columns) && !(wantIndex.get(child) ?? []).some((x) => x.join() === ce.columns.join())) {
      (wantIndex.get(child) ?? wantIndex.set(child, []).get(child)!).push(ce.columns);
      add('fk-index', 'warning', say(db === 'oracle' ? 'Foreign key {column} has no index — joins, and deletes in {parent}, scan the whole table (in Oracle they also lock it)' : 'Foreign key {column} has no index — joins, and deletes in {parent}, scan the whole table', { column: `${title(child)}.${ce.columns.join(', ')}`, parent: title(parent) }),
        at, indexFix(child, ce.columns));
    }
    if (!uniqueOn(parent, pe.columns)) add('ref-not-unique', 'warning', say('{column} is not a primary key or unique — a foreign key cannot point at it', { column: `${title(parent)}.${pe.columns.join(', ')}` }), atParent);
    ce.columns.forEach((cn, i) => {
      const c = child.columns.find((x) => x.name === cn), p = parent.columns.find((x) => x.name === pe.columns[i]);
      if (!c || !p || c.fromPartial) return;
      const isEnum = (col: ColumnAst) => ast.enums.some((e) => e.name === col.type || `${e.schema}.${e.name}` === col.type);
      if (isEnum(c) || isEnum(p)) return;
      if (baseType(c.type) !== baseType(p.type)) add('fk-type', 'warning', say('{column} is {type} but points at {target}, which is {targetType}', { column: `${title(child)}.${cn}`, type: c.type, target: `${title(parent)}.${p.name}`, targetType: p.type }), c.typeRange,
        fix(say('Make it {type}', { type: p.type }), [{ start: c.typeRange.start, end: c.typeRange.end, text: p.type.includes(' ') && !/\b(unsigned|precision|varying|zone)\b/.test(p.type) ? `"${p.type}"` : p.type }]));
    });
  }
  /** an index line in the table's indexes block, or a new block before its closing brace */
  function indexFix(t: TableAst, cols: string[]): LintIssue['fix'] {
    const ind = indentIn(t);
    const line = `(${cols.join(', ')})`;
    const block = /indexes\s*\{/i.exec(src.slice(t.bodyOpen, t.bodyClose));
    if (block) {
      const open = t.bodyOpen + block.index + block[0].length;
      return fix(say('Add index {index}', { index: line }), [{ start: open, end: open, text: `\n${ind}${ind}${line}` }]);
    }
    const at = src.lastIndexOf('\n', t.bodyClose - 1) + 1 > t.bodyOpen ? src.lastIndexOf('\n', t.bodyClose - 1) : t.bodyClose;
    return fix(say('Add index {index}', { index: line }), [{ start: at, end: at, text: `\n${ind}indexes {\n${ind}${ind}${line}\n${ind}}` }]);
  }

  /* ---------- columns */
  for (const t of tables) {
    for (const c of own(t)) {
      if (sql && /^(price|amount|total|balance|cost|fee|salary|money|subtotal|tax|discount|paid|due)(_|$)|_(price|amount|total|balance|cost|fee)$/i.test(c.name) && /^(float|float4|float8|real|double|double precision|binary_float|binary_double)$/i.test(c.type)) {
        add('money-float', 'warning', say('{column} holds money in {type} — floating point rounds cents; use decimal', { column: `${title(t)}.${c.name}`, type: c.type }), c.typeRange,
          fix(say('Make it {type}', { type: 'decimal(18,2)' }), [{ start: c.typeRange.start, end: c.typeRange.end, text: 'decimal(18,2)' }]));
      }
      if (db === 'mysql' && /^(varchar|nvarchar|varbinary)$/i.test(c.type)) {
        add('varchar-length', 'warning', say('{column} is {type} with no length — MySQL needs one (export uses 255)', { column: `${title(t)}.${c.name}`, type: c.type }), c.typeRange,
          fix(say('Make it {type}', { type: `${c.type.toLowerCase()}(255)` }), [{ start: c.typeRange.end, end: c.typeRange.end, text: '(255)' }]));
      }
    }
  }

  /* ---------- names */
  if (sql) {
    const dbs = db ? [db] : ['postgres', 'mysql', 'mssql', 'oracle'];
    const check = (name: string, range: { start: number; end: number }, what: string) => {
      const hit = dbs.filter((d) => RESERVED[d].includes(name.toLowerCase()));
      if (hit.length) add('reserved', db ? 'warning' : 'info', say(what === 'Table' ? 'Table name {name} is a reserved word in {dbs} — it must always be quoted; a different name is easier' : what === 'Column' ? 'Column name {name} is a reserved word in {dbs} — it must always be quoted; a different name is easier' : 'Index name {name} is a reserved word in {dbs} — it must always be quoted; a different name is easier', { name, dbs: hit.map((d) => DB_NAME[d]).join(', ') }), range);
      const limit = db ? MAX_NAME[db] : 0;
      if (limit && name.length > limit) add('name-length', 'warning', say(db === 'oracle' ? 'Name {name} is {n} characters — {db} takes {max} (before 12.2; 128 since)' : 'Name {name} is {n} characters — {db} takes {max}', { name, n: name.length, db: DB_NAME[db], max: limit }), range);
    };
    for (const t of tables) {
      check(t.name, t.nameRange, 'Table');
      for (const c of own(t)) if (!c.name.includes('.')) check(c.name, c.nameRange, 'Column');
      t.indexes.forEach((ix) => { if (ix.name) check(ix.name, ix.range, 'Index'); });
    }
  }
  // the style most names use, and the ones that differ (renamed everywhere by the fix)
  const naming = (items: { name: string; range: { start: number; end: number }; rename: (to: string) => Edit[]; what: string }[]) => {
    const counts = new Map<string, number>();
    for (const x of items) { const s = styleOf(x.name); if (s !== 'other') counts.set(s, (counts.get(s) ?? 0) + 1); }
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    const [main, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    if (total < 5 || n / total < .7) return;
    for (const x of items) {
      const s = styleOf(x.name);
      if (s === main || s === 'other' || words(x.name).length < 2 && (s === 'camel' || s === 'snake') && (main === 'camel' || main === 'snake')) continue;
      const to = restyle(x.name, main as 'snake');
      if (to === x.name) continue;
      const styleName = (v: string) => (v === 'camel' ? 'camelCase' : v === 'pascal' ? 'PascalCase' : v === 'upper' ? 'UPPER_CASE' : 'snake_case');
      add('naming', 'info', say('{name} is written {style}; most names here are {main}', { name: x.name, style: styleName(s), main: styleName(main) }), x.range,
        fix(say('Rename to {name}', { name: to }), () => x.rename(to)));
    }
  };
  naming(tables.map((t) => ({ name: t.name, range: t.nameRange, what: 'Table', rename: (to: string) => renameTable(src, ast, t, t.schema !== 'public' ? `${t.schema}.${to}` : to) })));
  naming(tables.flatMap((t) => own(t).filter((c) => !c.name.includes('.') && !c.name.includes('[')).map((c) => ({ name: c.name, range: c.nameRange, what: 'Column', rename: (to: string) => renameColumn(src, ast, t, c.name, to) }))));

  /* ---------- indexes */
  for (const t of tables) {
    const list = t.indexes.filter((ix) => !ix.pk && ix.columns.every((c) => c.name));
    const sig = (ix: IndexAst) => ix.columns.map((c) => `${c.name}${c.order === 'desc' ? ' desc' : ''}`);
    list.forEach((ix, i) => {
      if (ix.unique || ix.type) return;
      const a = sig(ix);
      const by = list.find((o, j) => j !== i && !o.type && (o.columns.length > ix.columns.length || (o.columns.length === ix.columns.length && j < i)) && a.every((x, k) => sig(o)[k] === x));
      if (!by) return;
      const ls = src.lastIndexOf('\n', ix.range.start) + 1, le = src.indexOf('\n', ix.range.end);
      const whole = /^[ \t]*$/.test(src.slice(ls, ix.range.start)) && /^[ \t]*$/.test(src.slice(ix.range.end, le < 0 ? src.length : le));
      add('dup-index', by.columns.length === ix.columns.length ? 'warning' : 'info',
        say('Index ({index}) on {table} is covered by ({by}) — it costs writes and space for nothing', { index: a.join(', '), table: title(t), by: sig(by).join(', ') }), ix.range,
        fix(say('Remove this index'), [whole ? { start: ls, end: (le < 0 ? src.length : le + 1), text: '' } : { start: ix.range.start, end: ix.range.end, text: '' }]));
    });
  }

  /* ---------- enums, lonely tables */
  for (const e of ast.enums) {
    const used = tables.some((t) => t.columns.some((c) => c.type === e.name || c.type === `${e.schema}.${e.name}` || (e.alias && c.type === e.alias)));
    if (!used) add('enum-unused', 'info', say('Enum {name} is not used by any column', { name: e.name }), e.nameRange);
  }
  if (sql && tables.length >= 3 && ast.refs.length) {
    const linked = new Set<TableAst>();
    for (const r of ast.refs) for (const e of r.ends) { const t = findTable(ast, e.table); if (t) linked.add(t); }
    for (const d of ast.deps) for (const e of d.edges) { if (e.from.table) linked.add(e.from.table); if (e.to.table) linked.add(e.to.table); }
    for (const t of tables) if (!linked.has(t)) add('orphan', 'info', say('Table {table} has no relationships', { table: title(t) }), t.nameRange);
  }
  return out.sort((a, b) => (a.level === b.level ? a.start - b.start : a.level === 'warning' ? -1 : 1));
}
