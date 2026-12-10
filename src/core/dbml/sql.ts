/** DBML → SQL DDL for PostgreSQL, MySQL, SQL Server and Oracle (tables, keys, indexes, enums, notes,
 *  foreign keys, many-to-many join tables, records as INSERTs). */
import { enumFor, findTable, polymorphicOf, refShape, type ColumnAst, type DbmlAst, type IndexAst, type RecordValue, type RefAst, type TableAst } from './parse';

/** oracle11: Oracle before 12c — no identity columns (a sequence and a trigger), no JSON type */
export type Dialect = 'postgres' | 'mysql' | 'mssql' | 'oracle' | 'oracle11';
export const DIALECTS: [Dialect, string][] = [['postgres', 'PostgreSQL'], ['mysql', 'MySQL'], ['mssql', 'SQL Server'], ['oracle', 'Oracle'], ['oracle11', 'Oracle 11g']];
export const dialectName = (d: Dialect) => DIALECTS.find((x) => x[0] === d)![1];

/** A DBML type in Oracle: VARCHAR2, NUMBER, CLOB, TIMESTAMP… (undefined: keep it as written) */
export function oracleType(t: string): string | undefined {
  const x = t.trim().toLowerCase();
  let m: RegExpExecArray | null;
  if (/^(int|integer|int4|mediumint)$/.test(x)) return 'NUMBER(10)';
  if (/^(smallint|int2|tinyint)$/.test(x)) return 'NUMBER(5)';
  if (/^(bigint|int8|long)$/.test(x)) return 'NUMBER(19)';
  if ((m = /^(?:var)?char(?:acter)?\s+varying\s*\((\d+)\)$|^varchar\((\d+)\)$/.exec(x))) return `VARCHAR2(${m[1] ?? m[2]})`;
  if (/^(varchar|string|character varying|citext)$/.test(x)) return 'VARCHAR2(255)';
  if ((m = /^nvarchar\((\d+|max)\)$/.exec(x))) return m[1] === 'max' ? 'NCLOB' : `NVARCHAR2(${m[1]})`;
  if ((m = /^char(?:acter)?\((\d+)\)$/.exec(x))) return `CHAR(${m[1]})`;
  if (/^(text|clob|longtext|mediumtext|ntext)$/.test(x)) return 'CLOB';
  if ((m = /^(?:decimal|numeric|number)\((\d+)(?:,\s*(\d+))?\)$/.exec(x))) return `NUMBER(${m[1]}${m[2] ? ',' + m[2] : ''})`;
  if (/^(decimal|numeric|money)$/.test(x)) return 'NUMBER';
  if (/^(float|real|float4)$/.test(x)) return 'BINARY_FLOAT';
  if (/^(double|double precision|float8)$/.test(x)) return 'BINARY_DOUBLE';
  if (/^(bool|boolean|bit)$/.test(x)) return 'NUMBER(1)';
  if (/^date$/.test(x)) return 'DATE';
  if (/^(timestamp|datetime|datetime2|timestamp without time zone)$/.test(x)) return 'TIMESTAMP';
  if (/^(timestamptz|timestamp with time zone)$/.test(x)) return 'TIMESTAMP WITH TIME ZONE';
  if (/^(time|interval)$/.test(x)) return 'INTERVAL DAY TO SECOND';
  if (/^(json|jsonb)$/.test(x)) return 'JSON';
  if (/^uuid$/.test(x)) return 'RAW(16)';
  if (/^(bytea|blob|binary|varbinary|longblob)$/.test(x)) return 'BLOB';
  if (/\[\]$/.test(x)) return 'JSON'; // arrays: kept as JSON
  return undefined;
}

const str = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Names, types, literals, column definitions and constraints in one SQL dialect (also used by
 *  migration scripts, diff.ts). */
export function dialectKit(ast: DbmlAst, d: Dialect) {
  const legacy = d === 'oracle11';
  const dialect: Exclude<Dialect, 'oracle11'> = legacy ? 'oracle' : (d as Exclude<Dialect, 'oracle11'>);
  const q = (n: string) => (dialect === 'mysql' ? `\`${n.replace(/`/g, '``')}\`` : dialect === 'mssql' ? `[${n.replace(/]/g, ']]')}]` : `"${n.replace(/"/g, '""')}"`);
  /** SQL Server and Oracle name their keys only when told: the names migrations drop them by */
  const namesKeys = dialect === 'mssql' || dialect === 'oracle';
  const full = (schema: string, name: string) => (schema && schema !== 'public' ? `${q(schema)}.` : '') + q(name);
  const tname = (t: TableAst) => full(t.schema, t.name);
  const go = dialect === 'mssql' ? '\nGO\n' : '\n';
  const enumOf = (c: ColumnAst) => enumFor(ast, c.type);
  const intType = (t: string) => /^(int|integer|int4|smallint|int2|bigint|int8)$/i.test(t);
  const typeOf = (c: ColumnAst) => {
    const en = enumOf(c);
    if (en) return dialect === 'postgres' ? full(en.schema, en.name) : dialect === 'mysql' ? `ENUM (${en.values.map((v) => str(v.name)).join(', ')})` : dialect === 'oracle' ? 'VARCHAR2(255)' : 'nvarchar(255)';
    // unsigned / zerofill: MySQL only
    const t = dialect === 'mysql' ? c.type : c.type.replace(/\s+(unsigned|signed|zerofill)\b/gi, '');
    if (dialect === 'oracle') { const o = oracleType(t) ?? t.toUpperCase(); return legacy && o === 'JSON' ? 'CLOB' : o; }
    if (c.increment && dialect === 'postgres' && intType(t)) return /big|int8/i.test(t) ? 'BIGSERIAL' : /small|int2/i.test(t) ? 'SMALLSERIAL' : 'SERIAL';
    if (dialect === 'mssql') {
      if (/^varchar$/i.test(t)) return 'nvarchar(255)';
      if (/^text$/i.test(t)) return 'nvarchar(max)';
      if (/^timestamp$/i.test(t)) return 'datetime';
      if (/^bool(ean)?$/i.test(t)) return 'bit';
    }
    if (dialect === 'mysql' && /^varchar$/i.test(t)) return 'varchar(255)';
    return t;
  };
  /** the plain type, for ALTER … TYPE (no SERIAL) */
  const plainType = (c: ColumnAst) => typeOf({ ...c, increment: false });
  const literal = (raw: string) => {
    const v = raw.trim();
    if (v.startsWith('`') && v.endsWith('`')) return v.slice(1, -1);
    if (/^'''[\s\S]*'''$/.test(v)) return str(v.slice(3, -3));
    if (v.startsWith("'") && v.endsWith("'")) return str(v.slice(1, -1).replace(/\\'/g, "'"));
    if (/^(true|false)$/i.test(v)) return dialect === 'mssql' || dialect === 'oracle' ? (/^true$/i.test(v) ? '1' : '0') : v.toUpperCase();
    if (/^null$/i.test(v)) return 'NULL';
    return v;
  };
  /** expressions that only PostgreSQL / MySQL know, in Oracle */
  const oracleExpr = (v: string) => v.replace(/^now\(\)$/i, 'CURRENT_TIMESTAMP').replace(/^current_date$/i, 'CURRENT_DATE').replace(/^gen_random_uuid\(\)$|^uuid\(\)$/i, 'SYS_GUID()');
  const defaultSql = (raw: string) => {
    const lit = dialect === 'oracle' ? oracleExpr(literal(raw)) : literal(raw);
    return /^(-?[\w.]+|'(?:[^']|'')*'|CURRENT_TIMESTAMP|SYS_GUID\(\))$/.test(lit) ? lit : `(${lit})`;
  };
  /** one column of CREATE TABLE / ADD COLUMN (SQL Server: keys get the names migrations drop them by) */
  const columnDef = (c: ColumnAst, inlinePk = true, table?: TableAst) => {
    const named = (n: string) => (namesKeys && table ? `CONSTRAINT ${q(n)} ` : '');
    if (dialect === 'oracle') {
      // Oracle: identity or DEFAULT first, then the constraints
      let o = `${q(c.name)} ${typeOf(c)}`;
      if (c.increment && !legacy) o += ' GENERATED BY DEFAULT AS IDENTITY';
      else if (c.default !== undefined && !c.increment) o += ` DEFAULT ${defaultSql(c.default)}`;
      if (c.pk && inlinePk) o += ` ${named(`${table?.name}_pkey`)}PRIMARY KEY`;
      if (c.notNull && !(c.pk && inlinePk)) o += ' NOT NULL';
      if (c.unique && !c.pk) o += ` ${named(`${table?.name}_${c.name}_key`)}UNIQUE`;
      const en = enumOf(c);
      if (en) o += ` CHECK (${q(c.name)} IN (${en.values.map((v) => str(v.name)).join(', ')}))`;
      if (/^bool(ean)?$/i.test(c.type)) o += ` CHECK (${q(c.name)} IN (0, 1))`;
      for (const chk of c.checks) o += ` CHECK (${chk})`;
      return o;
    }
    let l = `${q(c.name)} ${typeOf(c)}`;
    if (c.increment && dialect === 'mysql') l += ' AUTO_INCREMENT';
    if (c.increment && dialect === 'mssql') l += ' IDENTITY(1, 1)';
    if (c.increment && dialect === 'postgres' && !intType(c.type.replace(/\s+(unsigned|signed|zerofill)\b/gi, ''))) l += ' GENERATED BY DEFAULT AS IDENTITY';
    if (c.pk && inlinePk) l += ` ${named(`${table?.name}_pkey`)}PRIMARY KEY`;
    if (c.notNull && !(c.pk && inlinePk)) l += ' NOT NULL';
    if (c.unique && !c.pk) l += ` ${named(`${table?.name}_${c.name}_key`)}UNIQUE`;
    if (c.default !== undefined) l += ` DEFAULT ${defaultSql(c.default)}`;
    const en = enumOf(c);
    if (en && dialect === 'mssql') l += ` CHECK (${q(c.name)} IN (${en.values.map((v) => str(v.name)).join(', ')}))`;
    for (const chk of c.checks) l += ` CHECK (${chk})`;
    if (c.note && dialect === 'mysql') l += ` COMMENT ${str(c.note)}`;
    return l;
  };
  const indexSql = (t: TableAst, ix: IndexAst, i: number) => {
    const cols = ix.columns.map((c) => (c.expr ? (dialect === 'postgres' ? `(${c.expr})` : c.expr) : q(c.name!)) + (c.order ? ' ' + c.order.toUpperCase() : '')).join(', ');
    const name = q(indexName(t, ix, i));
    const using = ix.type ? (dialect === 'postgres' ? ` USING ${ix.type.toUpperCase()}` : '') : '';
    if (dialect === 'oracle') return `CREATE ${ix.unique ? 'UNIQUE ' : ix.type?.toLowerCase() === 'bitmap' ? 'BITMAP ' : ''}INDEX ${name} ON ${tname(t)} (${cols});${go}`;
    return `CREATE ${ix.unique ? 'UNIQUE ' : ''}INDEX ${name} ON ${tname(t)}${using} (${cols})${ix.type && dialect === 'mysql' ? ` USING ${ix.type.toUpperCase()}` : ''};${go}`;
  };
  /** a foreign key: the table that holds it, and its ADD statement (many-to-many: undefined) */
  const fkOf = (r: RefAst) => {
    const [a, b] = r.ends.map((e) => findTable(ast, e.table));
    if (!a || !b) return undefined;
    const shape = refShape(r);
    if (shape.fk === 'both' || polymorphicOf(r)) return undefined;
    const action = (key: string) => {
      const v = r.settings.find((x) => x.key === key)?.value;
      // Oracle: ON DELETE CASCADE / SET NULL only (no ON UPDATE; restrict / no action are its default)
      if (dialect === 'oracle' && (key === 'update' || !/^(cascade|set null)$/i.test(v ?? ''))) return '';
      return v ? ` ON ${key.toUpperCase()} ${v.toUpperCase()}` : '';
    };
    const [child, childEnd, parent, parentEnd] = shape.fk === 'left' ? [a, r.ends[0], b, r.ends[1]] : [b, r.ends[1], a, r.ends[0]];
    const name = fkName(r, child, childEnd.columns);
    // PostgreSQL names an unnamed key "<table>_<cols>_fkey" itself; the others get that name written
    return { child, name, add: `ALTER TABLE ${tname(child)} ADD ${r.name || dialect !== 'postgres' ? `CONSTRAINT ${q(name)} ` : ''}FOREIGN KEY (${childEnd.columns.map(q).join(', ')}) REFERENCES ${tname(parent)} (${parentEnd.columns.map(q).join(', ')})${action('delete')}${action('update')};${go}` };
  };
  /** Oracle 11g: a counter column is a sequence plus a trigger that fills it in (names ≤ 30 characters) */
  const oracleCounter = (t: TableAst, c: ColumnAst) => {
    const base = t.name.slice(0, 26);
    const seq = q(base + '_seq'), trg = q(t.name.slice(0, 27) + '_bi');
    return `CREATE SEQUENCE ${t.schema !== 'public' ? q(t.schema) + '.' : ''}${seq} START WITH 1 INCREMENT BY 1 NOCACHE;\nCREATE OR REPLACE TRIGGER ${t.schema !== 'public' ? q(t.schema) + '.' : ''}${trg}\nBEFORE INSERT ON ${tname(t)}\nFOR EACH ROW\nWHEN (new.${q(c.name)} IS NULL)\nBEGIN\n  SELECT ${t.schema !== 'public' ? q(t.schema) + '.' : ''}${seq}.NEXTVAL INTO :new.${q(c.name)} FROM dual;\nEND;\n/\n`;
  };
  /** what goes after CREATE TABLE (…): tablespace and partitioning from the table's settings */
  const tableTail = (t: TableAst) => {
    // storage clauses are written for one database: only for that one (or when the code names none)
    const db = (ast.project?.databaseType ?? '').toLowerCase();
    if (db && !(dialect === 'oracle' ? /oracle/ : dialect === 'postgres' ? /postgres/ : dialect === 'mysql' ? /mysql|maria/ : /sql server|mssql/).test(db)) return '';
    const prop = (k: string) => t.props.find((p) => p.key === k)?.value;
    const ts = prop('tablespace'), part = prop('partition_by') ?? prop('partition');
    let tail = '';
    if (part && dialect !== 'mssql') tail += ` PARTITION BY ${part}`;
    if (ts && (dialect === 'oracle' || dialect === 'postgres')) tail = (dialect === 'oracle' ? ` TABLESPACE ${ts}` : '') + tail + (dialect === 'postgres' ? ` TABLESPACE ${ts}` : '');
    return tail;
  };
  /** Oracle: CREATE [PUBLIC] SYNONYM for a table with [synonym: …] */
  const synonymSql = (t: TableAst) => {
    const v = t.props.find((p) => p.key === 'synonym')?.value;
    if (!v || dialect !== 'oracle') return '';
    return /^public$/i.test(v) ? `CREATE OR REPLACE PUBLIC SYNONYM ${q(t.name)} FOR ${tname(t)};${go}` : `CREATE OR REPLACE SYNONYM ${q(v)} FOR ${tname(t)};${go}`;
  };
  return { q, full, tname, go, typeOf, plainType, literal, defaultSql, columnDef, indexSql, fkOf, enumOf, str, namesKeys, legacy, dialect, oracleCounter, tableTail, synonymSql };
}
/** the name an index gets when the code does not give one */
export const indexName = (t: TableAst, ix: IndexAst, i: number) => ix.name ?? `${t.name}_index_${i}`;
/** the name a foreign key gets: its Ref name, else PostgreSQL's default "<table>_<cols>_fkey" */
export const fkName = (r: RefAst, child: TableAst, cols: string[]) => r.name ?? `${child.name}_${cols.join('_')}_fkey`;

export function toSql(ast: DbmlAst, chosen: Dialect): string {
  const { q, full, tname, go, typeOf, columnDef, indexSql, fkOf, legacy, dialect, oracleCounter, tableTail, synonymSql } = dialectKit(ast, chosen);
  const out: string[] = [`-- SQL (${dialectName(chosen)}) generated by Iso Draw Studio from DBML`];
  if (ast.project?.name) out.push(`-- Project: ${ast.project.name}`);
  out.push('');

  const schemas = new Set([...ast.tables.map((t) => t.schema), ...ast.enums.map((e) => e.schema)].filter((s) => s && s !== 'public'));
  for (const s of schemas) out.push(dialect === 'oracle' ? `-- Oracle: schema ${q(s)} is a user — create it (CREATE USER …) before running this script${go}` : `CREATE SCHEMA ${q(s)};${go}`);

  if (dialect === 'postgres') for (const e of ast.enums) out.push(`CREATE TYPE ${full(e.schema, e.name)} AS ENUM (\n${e.values.map((v) => '  ' + str(v.name)).join(',\n')}\n);${go}`);

  const comments: string[] = [];
  const note = (target: string, text: string, table: TableAst, column?: string) => {
    if (dialect === 'postgres' || dialect === 'oracle') comments.push(`COMMENT ON ${column ? 'COLUMN' : 'TABLE'} ${target} IS ${str(text)};`);
    else if (dialect === 'mssql') comments.push(`EXEC sp_addextendedproperty @name = N'Column_Description', @value = ${str(text)}, @level0type = N'Schema', @level0name = ${str(table.schema === 'public' ? 'dbo' : table.schema)}, @level1type = N'Table', @level1name = ${str(table.name)}${column ? `, @level2type = N'Column', @level2name = ${str(column)}` : ''};${go}`);
  };

  for (const t of ast.tables) {
    const pkCols = t.columns.filter((c) => c.pk).map((c) => c.name);
    const ixPk = t.indexes.find((ix) => ix.pk);
    const composite = ixPk ? ixPk.columns.map((c) => c.name!).filter(Boolean) : pkCols.length > 1 ? pkCols : [];
    const lines = t.columns.map((c) => '  ' + columnDef(c, !composite.length, t));
    if (composite.length) lines.push(`  ${dialect === 'mssql' || dialect === 'oracle' ? `CONSTRAINT ${q(t.name + '_pkey')} ` : ''}PRIMARY KEY (${composite.map(q).join(', ')})`);
    for (const chk of t.checks) lines.push(`  CHECK (${chk})`);
    out.push(`CREATE TABLE ${tname(t)} (\n${lines.join(',\n')}\n)${tableTail(t)}${dialect === 'mysql' && t.note ? ` COMMENT = ${str(t.note)}` : ''};${go}`);
    if (legacy) for (const c of t.columns) if (c.increment) out.push(oracleCounter(t, c));
    const syn = synonymSql(t); if (syn) out.push(syn);
    t.indexes.filter((ix) => !ix.pk).forEach((ix, i) => out.push(indexSql(t, ix, i)));
    if (t.note) note(tname(t), t.note, t);
    for (const c of t.columns) if (c.note) note(`${tname(t)}.${q(c.name)}`, c.note, t, c.name);
  }

  // relationships
  const junctions: string[] = [];
  const fks: string[] = [];
  for (const r of ast.refs) {
    if (r.settings.some((s) => s.key === 'inactive')) continue;
    const [a, b] = r.ends.map((e) => findTable(ast, e.table));
    if (!a || !b) continue;
    const poly = polymorphicOf(r);
    if (poly) {
      // a polymorphic key points at several tables: no foreign key can say that
      const [child, parent] = poly.side === 0 ? [a, b] : [b, a];
      comments.push(`-- ${child.name}.${r.ends[poly.side].columns.join(', ')} → ${parent.name}.${r.ends[1 - poly.side].columns.join(', ')} when ${poly.typeColumn} = ${str(poly.value)} (polymorphic: no foreign key)`);
      continue;
    }
    const shape = refShape(r);
    if (shape.fk === 'both') {
      // many-to-many: a join table holding both keys
      const jt = `${a.name}_${b.name}`;
      const colsA = r.ends[0].columns.map((c) => ({ name: `${a.name}_${c}`, src: a.columns.find((x) => x.name === c) }));
      const colsB = r.ends[1].columns.map((c) => ({ name: `${b.name}_${c}`, src: b.columns.find((x) => x.name === c) }));
      const all = [...colsA, ...colsB];
      junctions.push(`CREATE TABLE ${full(a.schema, jt)} (\n${all.map((c) => `  ${q(c.name)} ${c.src ? typeOf({ ...c.src, increment: false, pk: false }) : 'int'}`).join(',\n')},\n  PRIMARY KEY (${all.map((c) => q(c.name)).join(', ')})\n);${go}`);
      fks.push(`ALTER TABLE ${full(a.schema, jt)} ADD FOREIGN KEY (${colsA.map((c) => q(c.name)).join(', ')}) REFERENCES ${tname(a)} (${r.ends[0].columns.map(q).join(', ')});${go}`);
      fks.push(`ALTER TABLE ${full(a.schema, jt)} ADD FOREIGN KEY (${colsB.map((c) => q(c.name)).join(', ')}) REFERENCES ${tname(b)} (${r.ends[1].columns.map(q).join(', ')});${go}`);
      continue;
    }
    const fk = fkOf(r); if (fk) fks.push(fk.add);
  }
  out.push(...junctions, ...comments, ...fks);

  // data
  const value = (v: RecordValue) => (v.kind === 'str' || v.kind === 'id' ? str(v.text) : v.kind === 'bool' ? (dialect === 'mssql' || dialect === 'oracle' ? (v.text === 'true' ? '1' : '0') : v.text.toUpperCase()) : v.kind === 'null' ? 'NULL' : v.text);
  for (const t of ast.tables) {
    const rec = t.records;
    if (!rec || rec.example || !rec.rows.length) continue;
    // Oracle (before 23ai) takes one row per INSERT
    if (dialect === 'oracle') { for (const row of rec.rows) out.push(`INSERT INTO ${tname(t)} (${rec.columns.map(q).join(', ')}) VALUES (${row.map(value).join(', ')});`); out.push(''); continue; }
    out.push(`INSERT INTO ${tname(t)} (${rec.columns.map(q).join(', ')})\nVALUES\n${rec.rows.map((row) => `  (${row.map(value).join(', ')})`).join(',\n')};${go}`);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
