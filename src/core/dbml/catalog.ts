/**
 * Reading the schema of a running database without connecting to it: a query over the database's
 * own catalog (information_schema, pg_catalog, sys.*, USER_* views) that the user runs in their SQL
 * client, then pastes the result here (tab- or comma-separated with the header row, psql / mysql
 * boxed output, or JSON). Every query returns the same columns, one row per column, key column,
 * index column, comment or enum value. No password ever reaches the editor or its server.
 */
import { normalizeType } from './sql-import';
import { columnLine, quoteName, quoteString, refLine, tableName, type ColumnSpec, type RefSpec } from './print';

export type CatalogDb = 'postgres' | 'mysql' | 'mssql' | 'oracle' | 'oracle11';
export const CATALOG_DBS: [CatalogDb, string][] = [['postgres', 'PostgreSQL'], ['mysql', 'MySQL / MariaDB'], ['mssql', 'SQL Server'], ['oracle', 'Oracle 12c+'], ['oracle11', 'Oracle 11g']];
export const CATALOG_COLUMNS = ['kind', 'table_schema', 'table_name', 'column_name', 'position', 'data_type', 'nullable', 'default_value', 'is_identity', 'comment', 'constraint_name', 'ref_schema', 'ref_table', 'ref_column', 'delete_rule', 'is_unique'] as const;

const PG = `-- Iso Draw Studio: read the schema (PostgreSQL). Run, then copy every row WITH the header row.
SELECT 'column'::text AS kind, c.table_schema::text AS table_schema, c.table_name::text AS table_name, c.column_name::text AS column_name,
  c.ordinal_position::int AS position, format_type(a.atttypid, a.atttypmod) AS data_type, c.is_nullable::text AS nullable,
  c.column_default::text AS default_value, c.is_identity::text AS is_identity, col_description(a.attrelid, a.attnum) AS comment,
  NULL::text AS constraint_name, NULL::text AS ref_schema, NULL::text AS ref_table, NULL::text AS ref_column, NULL::text AS delete_rule, NULL::text AS is_unique
FROM information_schema.columns c
JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name AND tb.table_type = 'BASE TABLE'
JOIN pg_catalog.pg_attribute a ON a.attrelid = (quote_ident(c.table_schema) || '.' || quote_ident(c.table_name))::regclass AND a.attname = c.column_name
WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema') AND c.table_schema NOT LIKE 'pg_toast%'
UNION ALL
SELECT 'table', n.nspname::text, cl.relname::text, NULL, NULL, NULL, NULL, NULL, NULL, obj_description(cl.oid, 'pg_class'), NULL, NULL, NULL, NULL, NULL, NULL
FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace
WHERE cl.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND obj_description(cl.oid, 'pg_class') IS NOT NULL
UNION ALL
SELECT CASE con.contype WHEN 'p' THEN 'pk' WHEN 'u' THEN 'unique' ELSE 'fk' END, n.nspname::text, cl.relname::text, att.attname::text, k.ord::int,
  NULL, NULL, NULL, NULL, NULL, con.conname::text, rn.nspname::text, rcl.relname::text, ratt.attname::text,
  CASE con.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' WHEN 'd' THEN 'SET DEFAULT' WHEN 'r' THEN 'RESTRICT' END, NULL
FROM pg_constraint con
JOIN pg_class cl ON cl.oid = con.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
CROSS JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k.attnum
LEFT JOIN pg_class rcl ON rcl.oid = con.confrelid LEFT JOIN pg_namespace rn ON rn.oid = rcl.relnamespace
LEFT JOIN pg_attribute ratt ON ratt.attrelid = con.confrelid AND ratt.attnum = con.confkey[k.ord]
WHERE con.contype IN ('p', 'u', 'f') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
UNION ALL
SELECT 'index', n.nspname::text, t.relname::text, a.attname::text, k.ord::int, NULL, NULL, NULL, NULL, NULL, i.relname::text, NULL, NULL, NULL, NULL,
  CASE WHEN ix.indisunique THEN 'YES' ELSE 'NO' END
FROM pg_index ix JOIN pg_class i ON i.oid = ix.indexrelid JOIN pg_class t ON t.oid = ix.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
CROSS JOIN LATERAL unnest(ix.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND NOT ix.indisprimary
  AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = ix.indexrelid)
UNION ALL
SELECT 'enum', n.nspname::text, t.typname::text, e.enumlabel::text, e.enumsortorder::int, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
ORDER BY 1, 2, 3, 5;`;

const MYSQL = `-- Iso Draw Studio: read the schema of the current database (MySQL / MariaDB). Run, then copy every row WITH the header row.
SELECT 'column' AS kind, c.TABLE_SCHEMA AS table_schema, c.TABLE_NAME AS table_name, c.COLUMN_NAME AS column_name, c.ORDINAL_POSITION AS position,
  c.COLUMN_TYPE AS data_type, c.IS_NULLABLE AS nullable, c.COLUMN_DEFAULT AS default_value,
  IF(c.EXTRA LIKE '%auto_increment%', 'YES', 'NO') AS is_identity, c.COLUMN_COMMENT AS comment,
  NULL AS constraint_name, NULL AS ref_schema, NULL AS ref_table, NULL AS ref_column, NULL AS delete_rule, NULL AS is_unique
FROM information_schema.COLUMNS c
JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME AND t.TABLE_TYPE = 'BASE TABLE'
WHERE c.TABLE_SCHEMA = DATABASE()
UNION ALL
SELECT 'table', TABLE_SCHEMA, TABLE_NAME, NULL, NULL, NULL, NULL, NULL, NULL, TABLE_COMMENT, NULL, NULL, NULL, NULL, NULL, NULL
FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' AND TABLE_COMMENT <> ''
UNION ALL
SELECT CASE tc.CONSTRAINT_TYPE WHEN 'PRIMARY KEY' THEN 'pk' WHEN 'UNIQUE' THEN 'unique' ELSE 'fk' END, k.TABLE_SCHEMA, k.TABLE_NAME, k.COLUMN_NAME,
  k.ORDINAL_POSITION, NULL, NULL, NULL, NULL, NULL, k.CONSTRAINT_NAME, k.REFERENCED_TABLE_SCHEMA, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, rc.DELETE_RULE, NULL
FROM information_schema.KEY_COLUMN_USAGE k
JOIN information_schema.TABLE_CONSTRAINTS tc ON tc.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND tc.TABLE_NAME = k.TABLE_NAME AND tc.CONSTRAINT_NAME = k.CONSTRAINT_NAME
LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS rc ON rc.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND rc.CONSTRAINT_NAME = k.CONSTRAINT_NAME
WHERE k.TABLE_SCHEMA = DATABASE() AND tc.CONSTRAINT_TYPE IN ('PRIMARY KEY', 'UNIQUE', 'FOREIGN KEY')
UNION ALL
SELECT 'index', s.TABLE_SCHEMA, s.TABLE_NAME, s.COLUMN_NAME, s.SEQ_IN_INDEX, NULL, NULL, NULL, NULL, NULL, s.INDEX_NAME, NULL, NULL, NULL, NULL, IF(s.NON_UNIQUE = 0, 'YES', 'NO')
FROM information_schema.STATISTICS s
WHERE s.TABLE_SCHEMA = DATABASE() AND s.INDEX_NAME <> 'PRIMARY' AND s.COLUMN_NAME IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS x WHERE x.TABLE_SCHEMA = s.TABLE_SCHEMA AND x.TABLE_NAME = s.TABLE_NAME AND x.CONSTRAINT_NAME = s.INDEX_NAME)
ORDER BY 1, 2, 3, 5;`;

const MSSQL = `-- Iso Draw Studio: read the schema of the current database (SQL Server). Results to Grid, select all, Copy with Headers.
SELECT 'column' AS kind, s.name AS table_schema, t.name AS table_name, c.name AS column_name, c.column_id AS position,
  ty.name + CASE WHEN ty.name IN ('varchar', 'char', 'varbinary', 'binary') THEN '(' + CASE WHEN c.max_length = -1 THEN 'max' ELSE CAST(c.max_length AS varchar(10)) END + ')'
    WHEN ty.name IN ('nvarchar', 'nchar') THEN '(' + CASE WHEN c.max_length = -1 THEN 'max' ELSE CAST(c.max_length / 2 AS varchar(10)) END + ')'
    WHEN ty.name IN ('decimal', 'numeric') THEN '(' + CAST(c.precision AS varchar(10)) + ',' + CAST(c.scale AS varchar(10)) + ')' ELSE '' END AS data_type,
  CASE WHEN c.is_nullable = 1 THEN 'YES' ELSE 'NO' END AS nullable, OBJECT_DEFINITION(c.default_object_id) AS default_value,
  CASE WHEN c.is_identity = 1 THEN 'YES' ELSE 'NO' END AS is_identity, CAST(ep.value AS nvarchar(4000)) AS comment,
  CAST(NULL AS sysname) AS constraint_name, CAST(NULL AS sysname) AS ref_schema, CAST(NULL AS sysname) AS ref_table, CAST(NULL AS sysname) AS ref_column,
  CAST(NULL AS nvarchar(60)) AS delete_rule, CAST(NULL AS varchar(3)) AS is_unique
FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id JOIN sys.schemas s ON s.schema_id = t.schema_id JOIN sys.types ty ON ty.user_type_id = c.user_type_id
LEFT JOIN sys.extended_properties ep ON ep.class = 1 AND ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.name = 'MS_Description'
WHERE t.is_ms_shipped = 0
UNION ALL
SELECT 'table', s.name, t.name, NULL, NULL, NULL, NULL, NULL, NULL, CAST(ep.value AS nvarchar(4000)), NULL, NULL, NULL, NULL, NULL, NULL
FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
JOIN sys.extended_properties ep ON ep.class = 1 AND ep.major_id = t.object_id AND ep.minor_id = 0 AND ep.name = 'MS_Description'
UNION ALL
SELECT CASE WHEN i.is_primary_key = 1 THEN 'pk' WHEN i.is_unique_constraint = 1 THEN 'unique' ELSE 'index' END, s.name, t.name, c.name, ic.key_ordinal,
  NULL, NULL, NULL, NULL, NULL, i.name, NULL, NULL, NULL, NULL, CASE WHEN i.is_unique = 1 THEN 'YES' ELSE 'NO' END
FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
JOIN sys.tables t ON t.object_id = i.object_id JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE t.is_ms_shipped = 0 AND i.type > 0 AND ic.is_included_column = 0
UNION ALL
SELECT 'fk', s.name, t.name, c.name, fkc.constraint_column_id, NULL, NULL, NULL, NULL, NULL, fk.name, rs.name, rt.name, rc.name, fk.delete_referential_action_desc, NULL
FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
JOIN sys.tables t ON t.object_id = fk.parent_object_id JOIN sys.schemas s ON s.schema_id = t.schema_id
JOIN sys.columns c ON c.object_id = fkc.parent_object_id AND c.column_id = fkc.parent_column_id
JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id JOIN sys.schemas rs ON rs.schema_id = rt.schema_id
JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
ORDER BY 1, 2, 3, 5;`;

const oracle = (identity: boolean) => `-- Iso Draw Studio: read the schema of the current user (Oracle${identity ? ' 12c or later' : ' 11g'}). Run as a script or statement, then copy every row WITH the header row.
-- (SQL Developer: click the result grid, Ctrl+A, then Ctrl+Shift+C "Copy with Headers".) Column defaults are not read (LONG columns).
SELECT 'column' AS kind, USER AS table_schema, c.table_name, c.column_name, c.column_id AS position,
  c.data_type || CASE WHEN c.data_type IN ('VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR', 'RAW') THEN '(' || c.char_length || ')'
    WHEN c.data_type = 'NUMBER' AND c.data_precision IS NOT NULL THEN '(' || c.data_precision || CASE WHEN c.data_scale > 0 THEN ',' || c.data_scale END || ')' END AS data_type,
  CASE c.nullable WHEN 'Y' THEN 'YES' ELSE 'NO' END AS nullable, NULL AS default_value,
  ${identity ? "CASE WHEN EXISTS (SELECT 1 FROM user_tab_identity_cols ic WHERE ic.table_name = c.table_name AND ic.column_name = c.column_name) THEN 'YES' ELSE 'NO' END" : "'NO'"} AS is_identity,
  cm.comments AS comment, NULL AS constraint_name, NULL AS ref_schema, NULL AS ref_table, NULL AS ref_column, NULL AS delete_rule, NULL AS is_unique
FROM user_tab_columns c JOIN user_tables t ON t.table_name = c.table_name
LEFT JOIN user_col_comments cm ON cm.table_name = c.table_name AND cm.column_name = c.column_name
WHERE c.table_name NOT LIKE 'BIN$%'
UNION ALL
SELECT 'table', USER, tc.table_name, NULL, NULL, NULL, NULL, NULL, NULL, tc.comments, NULL, NULL, NULL, NULL, NULL, NULL
FROM user_tab_comments tc WHERE tc.table_type = 'TABLE' AND tc.comments IS NOT NULL AND tc.table_name NOT LIKE 'BIN$%'
UNION ALL
SELECT CASE con.constraint_type WHEN 'P' THEN 'pk' WHEN 'U' THEN 'unique' ELSE 'fk' END, USER, cc.table_name, cc.column_name, cc.position,
  NULL, NULL, NULL, NULL, NULL, con.constraint_name, rcon.owner, rcc.table_name, rcc.column_name, con.delete_rule, NULL
FROM user_constraints con JOIN user_cons_columns cc ON cc.constraint_name = con.constraint_name
LEFT JOIN all_constraints rcon ON rcon.owner = con.r_owner AND rcon.constraint_name = con.r_constraint_name
LEFT JOIN all_cons_columns rcc ON rcc.owner = rcon.owner AND rcc.constraint_name = rcon.constraint_name AND rcc.position = cc.position
WHERE con.constraint_type IN ('P', 'U', 'R') AND cc.table_name NOT LIKE 'BIN$%'
UNION ALL
SELECT 'index', USER, ic.table_name, ic.column_name, ic.column_position, NULL, NULL, NULL, NULL, NULL, ic.index_name, NULL, NULL, NULL, NULL,
  CASE i.uniqueness WHEN 'UNIQUE' THEN 'YES' ELSE 'NO' END
FROM user_ind_columns ic JOIN user_indexes i ON i.index_name = ic.index_name
WHERE ic.table_name NOT LIKE 'BIN$%' AND ic.column_name NOT LIKE 'SYS\\_NC%' ESCAPE '\\'
  AND NOT EXISTS (SELECT 1 FROM user_constraints x WHERE x.index_name = ic.index_name AND x.constraint_type IN ('P', 'U'))
ORDER BY 1, 2, 3, 5`;

export function catalogQuery(db: CatalogDb): string {
  return db === 'postgres' ? PG : db === 'mysql' ? MYSQL : db === 'mssql' ? MSSQL : oracle(db === 'oracle');
}

export type CatalogRow = Partial<Record<(typeof CATALOG_COLUMNS)[number], string>>;

/** Split pasted text into rows: JSON, psql / mysql boxed tables, tab- or comma-separated with a header. */
export function readCatalogRows(text: string): CatalogRow[] {
  const src = text.replace(/^﻿/, '').trim();
  if (!src) return [];
  const clean = (v: unknown) => { if (v === null || v === undefined) return undefined; const s = String(v); return /^(null|\(null\)|<null>)$/i.test(s.trim()) || s === '' ? undefined : s; };
  const fromObjects = (list: Record<string, unknown>[]) => list.map((o) => {
    const row: CatalogRow = {};
    for (const [k, v] of Object.entries(o)) { const key = k.toLowerCase() as keyof CatalogRow; if ((CATALOG_COLUMNS as readonly string[]).includes(key)) row[key] = clean(v); }
    return row;
  });
  if (/^[[{]/.test(src)) {
    try {
      const v = JSON.parse(src) as unknown;
      const list = Array.isArray(v) ? v : (v as Record<string, unknown>).rows ?? (v as Record<string, unknown>).results ?? Object.values(v as object).find(Array.isArray);
      if (Array.isArray(list)) return fromObjects(list.flat() as Record<string, unknown>[]);
    } catch { /* not JSON after all */ }
  }
  const lines = src.split(/\r?\n/).filter((l) => l.trim() && !/^[\s+|=-]+$/.test(l) && !/^\(\d+ rows?\)$/.test(l.trim()) && !/^\d+ rows? (in set|selected)/i.test(l.trim()));
  if (!lines.length) return [];
  const head = lines[0];
  // psql (" a | b ") and mysql ("| a | b |") boxed output
  const sep = head.includes('\t') ? '\t' : head.includes('|') ? '|' : head.includes(';') && !head.includes(',') ? ';' : ',';
  const split = (line: string): string[] => {
    if (sep === '|') { const cells = line.split('|').map((c) => c.trim()); if (line.trim().startsWith('|')) cells.shift(); if (line.trim().endsWith('|')) cells.pop(); return cells; }
    if (sep === '\t') return line.split('\t').map((c) => c.replace(/^"(.*)"$/s, '$1').replace(/""/g, '"'));
    // CSV with quotes
    const out: string[] = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === sep) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const header = split(head).map((h) => h.trim().toLowerCase());
  if (!header.includes('kind') || !header.includes('table_name')) throw new Error('The pasted result has no header row with kind and table_name — copy it with the column names');
  return lines.slice(1).map((l) => { const cells = split(l); const o: Record<string, unknown> = {}; header.forEach((h, i) => { o[h] = cells[i]?.trim(); }); return o; }).map((o) => fromObjects([o])[0]);
}

/** A column default as DBML writes it, from what the catalog says (undefined: none worth keeping). */
function defaultOf(raw: string | undefined, type: string, db: CatalogDb): { value?: string; increment?: boolean } {
  if (raw === undefined) return {};
  let v = raw.trim();
  if (db === 'mssql') while (/^\(.*\)$/s.test(v) && balanced(v.slice(1, -1))) v = v.slice(1, -1).trim();
  if (/^nextval\(/i.test(v)) return { increment: true };
  if (/^null$/i.test(v)) return {};
  v = v.replace(/::[\w\s".[\]]+(\(\d+\))?$/g, '');
  if (/^(now\(\)|current_timestamp(\(\d*\))?|getdate\(\)|sysdatetime\(\)|getutcdate\(\)|sysdate|systimestamp|localtimestamp)$/i.test(v)) return { value: '`now()`' };
  if (/^(true|false)$/i.test(v)) return { value: v.toLowerCase() };
  if (/^(b?'[01]'|[01])$/i.test(v) && /^(bool|boolean|bit|tinyint\(1\))$/i.test(type)) return { value: /1/.test(v) ? 'true' : 'false' };
  if (/^-?\d+(\.\d+)?$/.test(v)) return { value: v };
  const s = /^N?'((?:[^']|'')*)'$/s.exec(v);
  if (s) return { value: quoteString(s[1].replace(/''/g, "'")) };
  // MySQL writes string defaults without quotes
  if (db === 'mysql' && /char|text|enum|set/i.test(type) && !/\(.*\)/.test(v)) return { value: quoteString(v) };
  return { value: '`' + v.replace(/`/g, '') + '`' };
}
function balanced(s: string) { let d = 0; for (const ch of s) { if (ch === '(') d++; if (ch === ')') { d--; if (d < 0) return false; } } return d === 0; }

/** a catalog type as DBML writes it */
function typeOf(raw: string, db: CatalogDb): string {
  let t = raw.trim();
  if (db === 'mssql') t = t.replace(/\((-1)\)/, '(max)');
  if (db === 'postgres') {
    t = t.replace(/^character varying/, 'varchar').replace(/^timestamp\(\d+\) /, 'timestamp ').replace(/^timestamp( without time zone)$/, 'timestamp')
      .replace(/^timestamp with time zone$/, 'timestamptz').replace(/^time without time zone$/, 'time').replace(/^integer$/, 'integer').replace(/^character\((\d+)\)$/, 'char($1)');
  }
  return normalizeType(t);
}

export interface CatalogOptions { db: CatalogDb; lowercase?: boolean; name?: string }

/** The pasted catalog rows as DBML: tables, columns, keys, indexes, relationships, comments, enums. */
export function catalogToDbml(text: string, o: CatalogOptions): { dbml: string; tables: number; refs: number } {
  const rows = readCatalogRows(text);
  if (!rows.length) throw new Error('Nothing to read — paste the rows the query returned');
  const low = (s?: string) => (s === undefined ? '' : o.lowercase ? s.toLowerCase() : s);
  interface T { schema: string; name: string; note?: string; cols: (ColumnSpec & { position: number })[]; keys: Map<string, { kind: string; cols: { col: string; pos: number; ref?: [string, string, string] }[]; rule?: string; unique?: boolean }> }
  const tables = new Map<string, T>();
  const enums = new Map<string, { schema: string; values: { v: string; pos: number }[] }>();
  const tkey = (s: string, n: string) => `${s}\u0000${n}`;
  const table = (r: CatalogRow) => {
    const schema = low(r.table_schema), name = low(r.table_name);
    const k = tkey(schema, name);
    return tables.get(k) ?? tables.set(k, { schema, name, cols: [], keys: new Map() }).get(k)!;
  };
  for (const r of rows) {
    const kind = (r.kind ?? '').toLowerCase();
    if (!r.table_name) continue;
    if (kind === 'enum') {
      const k = `${low(r.table_schema)}.${low(r.table_name)}`;
      const e = enums.get(k) ?? enums.set(k, { schema: low(r.table_schema), values: [] }).get(k)!;
      if (r.column_name) e.values.push({ v: r.column_name, pos: Number(r.position ?? e.values.length) });
      continue;
    }
    const t = table(r);
    if (kind === 'table') { if (r.comment) t.note = r.comment; continue; }
    if (kind === 'column' && r.column_name) {
      const type = typeOf(r.data_type ?? 'varchar', o.db);
      const def = defaultOf(r.default_value, type, o.db);
      t.cols.push({ name: low(r.column_name), type, position: Number(r.position ?? t.cols.length + 1), notNull: /^(no|n|false|0)$/i.test(r.nullable ?? ''), increment: /^(yes|y|true|1)$/i.test(r.is_identity ?? '') || def.increment || undefined, default: def.value, note: r.comment });
      continue;
    }
    if ((kind === 'pk' || kind === 'unique' || kind === 'fk' || kind === 'index') && r.column_name) {
      const name = r.constraint_name ?? `${kind}_${t.name}`;
      const key = t.keys.get(name) ?? t.keys.set(name, { kind, cols: [], rule: r.delete_rule, unique: /^(yes|y|true|1)$/i.test(r.is_unique ?? '') }).get(name)!;
      key.cols.push({ col: low(r.column_name), pos: Number(r.position ?? key.cols.length + 1), ref: kind === 'fk' && r.ref_table ? [low(r.ref_schema), low(r.ref_table), low(r.ref_column)] : undefined });
    }
  }
  const list = [...tables.values()].filter((t) => t.cols.length);
  if (!list.length) throw new Error('No columns were found in the pasted rows');
  // one schema (the database's default, dbo, the Oracle user): leave it out of the names
  const schemas = new Set(list.map((t) => t.schema));
  const plain = (s: string) => schemas.size === 1 || /^(public|dbo)$/i.test(s);
  const sch = (s: string) => (plain(s) ? undefined : s);
  // enum types used by columns (PostgreSQL), MySQL enum('a','b') columns
  for (const t of list) for (const c of t.cols) {
    const en = [...enums.entries()].find(([k]) => k.split('.').pop() === c.type.replace(/^"|"$/g, '').split('.').pop());
    if (en) { c.type = (sch(en[1].schema) ? en[1].schema + '.' : '') + en[0].split('.').pop()!; continue; }
    const my = /^enum\((.*)\)$/i.exec(c.type);
    if (my) {
      const name = `${t.name}_${c.name}`;
      enums.set(`${t.schema}.${name}`, { schema: t.schema, values: [...my[1].matchAll(/'((?:[^']|'')*)'/g)].map((m, i) => ({ v: m[1].replace(/''/g, "'"), pos: i })) });
      c.type = (sch(t.schema) ? t.schema + '.' : '') + name;
    }
  }
  const out: string[] = [`// Imported from ${CATALOG_DBS.find((d) => d[0] === o.db)![1]} (catalog query)`, ''];
  out.push(`Project ${quoteName(o.name || 'database')} {`, `  database_type: '${o.db === 'postgres' ? 'PostgreSQL' : o.db === 'mysql' ? 'MySQL' : o.db === 'mssql' ? 'SQL Server' : 'Oracle'}'`, '}', '');
  for (const [k, e] of enums) {
    if (!e.values.length) continue;
    out.push(`Enum ${tableName(sch(e.schema), k.split('.').pop()!)} {`, ...e.values.sort((a, b) => a.pos - b.pos).map((x) => `  ${/^[\p{L}_][\p{L}\p{N}_]*$/u.test(x.v) ? x.v : quoteString(x.v).replace(/^'|'$/g, '"')}`), '}', '');
  }
  const refs: RefSpec[] = [];
  const action = (rule?: string) => { const r = (rule ?? '').toLowerCase().replace(/_/g, ' '); return /^(cascade|set null|set default|restrict)$/.test(r) ? [`delete: ${r}`] : []; };
  for (const t of list.sort((a, b) => (a.schema + a.name).localeCompare(b.schema + b.name))) {
    const cols = t.cols.sort((a, b) => a.position - b.position);
    const keys = [...t.keys.entries()].map(([name, k]) => ({ name, ...k, cols: k.cols.sort((a, b) => a.pos - b.pos) }));
    const pk = keys.find((k) => k.kind === 'pk');
    if (pk?.cols.length === 1) { const c = cols.find((x) => x.name === pk.cols[0].col); if (c) c.pk = true; }
    for (const u of keys.filter((k) => k.kind === 'unique' || (k.kind === 'index' && k.unique))) if (u.cols.length === 1) { const c = cols.find((x) => x.name === u.cols[0].col); if (c && !c.pk) c.unique = true; }
    const indexes: string[] = [];
    if (pk && pk.cols.length > 1) indexes.push(`(${pk.cols.map((c) => quoteName(c.col)).join(', ')}) [pk]`);
    for (const k of keys) {
      if (k.kind === 'unique' && k.cols.length > 1) indexes.push(`(${k.cols.map((c) => quoteName(c.col)).join(', ')}) [unique, name: ${quoteString(k.name)}]`);
      if (k.kind === 'index' && !(k.unique && k.cols.length === 1)) indexes.push(`(${k.cols.map((c) => quoteName(c.col)).join(', ')}) [${k.unique ? 'unique, ' : ''}name: ${quoteString(k.name)}]`);
      if (k.kind === 'fk' && k.cols[0]?.ref) {
        const [rs, rt] = k.cols[0].ref;
        refs.push({ name: k.name, from: { schema: sch(t.schema), table: t.name, columns: k.cols.map((c) => c.col) }, to: { schema: sch(rs || t.schema), table: rt, columns: k.cols.map((c) => c.ref?.[2] ?? '') }, op: '>', settings: action(k.rule) });
      }
    }
    out.push(`Table ${tableName(sch(t.schema), t.name)}${t.note ? ` [note: ${quoteString(t.note)}]` : ''} {`, ...cols.map((c) => '  ' + columnLine(c)));
    if (indexes.length) out.push('', '  indexes {', ...indexes.map((x) => '    ' + x), '  }');
    out.push('}', '');
  }
  for (const r of refs) out.push(refLine(r));
  return { dbml: out.join('\n').trimEnd() + '\n', tables: list.length, refs: refs.length };
}
