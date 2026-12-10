/**
 * The same schema changes (diff.ts) written for migration tools:
 *  - Flyway: the SQL script under a versioned file name (V202612031400__desc.sql);
 *  - Liquibase: a YAML changelog, one changeSet per change (createTable, addColumn, renameColumn,
 *    modifyDataType, addNotNullConstraint, addDefaultValue, createIndex, addForeignKeyConstraint…),
 *    with rollbacks Liquibase can work out itself;
 *  - Laravel: a migration with up() and a down() that undoes what can be undone.
 * Pure.
 */
import { diffSchemas, fksOf, ixSig, mapped, ownCols, pkOf, tkey, type Fk, type SchemaDiff } from './diff';
import { enumFor, type ColumnAst, type DbmlAst, type IndexAst, type TableAst } from './parse';
import { indexName } from './sql';
import { laravelColumn, laravelForeignKeys, laravelTableBody, phpMigration } from './codegen';

/* ------------------------------------------------------------------ Flyway */

/** V<yyyyMMddHHmm>__<description>.sql (Flyway's versioned migration name) */
export function flywayName(description: string, at = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  const v = `${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}${p(at.getHours())}${p(at.getMinutes())}`;
  const d = description.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase() || 'schema_change';
  return `V${v}__${d}.sql`;
}

/* ------------------------------------------------------------------ Liquibase */

/** a Liquibase column type: its generic names where there is one */
function lbType(c: ColumnAst, ast: DbmlAst): string {
  if (enumFor(ast, c.type)) return 'VARCHAR(255)';
  const t = c.type.toLowerCase().replace(/\s+(unsigned|signed|zerofill)\b/g, '').trim();
  let m: RegExpExecArray | null;
  if (/^(int|integer|int4|serial|mediumint)$/.test(t)) return 'INT';
  if (/^(bigint|int8|bigserial|long)$/.test(t)) return 'BIGINT';
  if (/^(smallint|int2)$/.test(t)) return 'SMALLINT';
  if (/^tinyint\(1\)$|^(bool|boolean|bit)$/.test(t)) return 'BOOLEAN';
  if (/^tinyint/.test(t)) return 'TINYINT';
  if ((m = /^(?:n?varchar|character varying|varchar2|string)\((\d+)\)$/.exec(t))) return `VARCHAR(${m[1]})`;
  if (/^(n?varchar|string|character varying)$/.test(t)) return 'VARCHAR(255)';
  if ((m = /^n?char(?:acter)?\((\d+)\)$/.exec(t))) return `CHAR(${m[1]})`;
  if (/^(text|clob|longtext|mediumtext|ntext)$/.test(t)) return 'CLOB';
  if ((m = /^(?:decimal|numeric|number)\((\d+)(?:\s*,\s*(\d+))?\)$/.exec(t))) return `DECIMAL(${m[1]}, ${m[2] ?? 0})`;
  if (/^(decimal|numeric|money|number)$/.test(t)) return 'DECIMAL';
  if (/^(float|real|float4)$/.test(t)) return 'FLOAT';
  if (/^(double|double precision|float8)$/.test(t)) return 'DOUBLE';
  if (/^date$/.test(t)) return 'DATE';
  if (/^(time|time without time zone)$/.test(t)) return 'TIME';
  if (/^(timestamptz|timestamp with time zone)$/.test(t)) return 'TIMESTAMP WITH TIME ZONE';
  if (/^(timestamp|datetime|datetime2)/.test(t)) return 'DATETIME';
  if (/^(uuid|uniqueidentifier)$/.test(t)) return 'UUID';
  if (/^(bytea|blob|binary|varbinary|longblob)/.test(t)) return 'BLOB';
  if (/^(json|jsonb)$/.test(t)) return 'JSON';
  return c.type.toUpperCase();
}

/** YAML scalar: plain when safe, quoted otherwise */
const y = (v: string | number | boolean) => (typeof v !== 'string' ? String(v) : /^[A-Za-z_][\w .()-]*$/.test(v) && !/^(true|false|yes|no|null|on|off)$/i.test(v) && !/: |\s$/.test(v) ? v : JSON.stringify(v));

/** column default as Liquibase writes it */
function lbDefault(raw: string): [string, string | number | boolean] {
  const v = raw.trim();
  if (v.startsWith('`')) { const e = v.slice(1, -1); return ['defaultValueComputed', /^now\(\)$/i.test(e) ? 'CURRENT_TIMESTAMP' : e]; }
  if (/^'''[\s\S]*'''$/.test(v)) return ['defaultValue', v.slice(3, -3)];
  if (/^'.*'$/s.test(v)) return ['defaultValue', v.slice(1, -1).replace(/\\'/g, "'")];
  if (/^(true|false)$/i.test(v)) return ['defaultValueBoolean', /^true$/i.test(v)];
  if (/^-?\d+(\.\d+)?$/.test(v)) return ['defaultValueNumeric', Number(v)];
  return ['defaultValueComputed', v];
}

function lbColumn(c: ColumnAst, ast: DbmlAst, pad: string, inlinePk: boolean): string[] {
  const out = [`${pad}- column:`, `${pad}    name: ${y(c.name)}`, `${pad}    type: ${y(lbType(c, ast))}`];
  if (c.increment) out.push(`${pad}    autoIncrement: true`);
  if (c.default !== undefined) { const [k, v] = lbDefault(c.default); out.push(`${pad}    ${k}: ${y(v)}`); }
  const en = enumFor(ast, c.type);
  const remarks = [c.note, en ? `one of: ${en.values.map((v) => v.name).join(', ')}` : ''].filter(Boolean).join(' — ');
  if (remarks) out.push(`${pad}    remarks: ${y(remarks)}`);
  const cons: string[] = [];
  if (c.pk && inlinePk) cons.push('primaryKey: true', 'nullable: false');
  else if (c.notNull) cons.push('nullable: false');
  if (c.unique && !c.pk) cons.push('unique: true');
  if (cons.length) out.push(`${pad}    constraints:`, ...cons.map((x) => `${pad}      ${x}`));
  return out;
}

export function liquibaseChangelog(a: DbmlAst, b: DbmlAst, diff = diffSchemas(a, b), o: { author?: string; idPrefix?: string } = {}): string {
  const author = o.author ?? 'iso-draw-studio';
  const prefix = o.idPrefix ?? new Date().toISOString().slice(0, 10).replace(/-/g, '');
  let n = 0;
  const sets: string[] = [];
  const set = (comment: string, changes: string[]) => {
    n++;
    sets.push(`  - changeSet:`, `      id: ${y(`${prefix}-${n}`)}`, `      author: ${y(author)}`, `      comment: ${y(comment)}`, `      changes:`, ...changes.flatMap((l) => l.split('\n')).map((l) => '        ' + l));
  };
  const sch = (t: TableAst) => (t.schema !== 'public' ? [`  schemaName: ${y(t.schema)}`] : []);
  const head = (kind: string, t: TableAst, extra: string[] = []) => [`- ${kind}:`, `    tableName: ${y(t.name)}`, ...sch(t).map((l) => '  ' + l), ...extra];
  const index = (t: TableAst, ix: IndexAst, i: number) => [...head('createIndex', t, [`    indexName: ${y(ix.name ?? indexName(t, ix, i))}`, ...(ix.unique ? ['    unique: true'] : []), '    columns:']),
    ...ix.columns.filter((c) => c.name).map((c) => `      - column:\n          name: ${y(c.name!)}${c.order === 'desc' ? '\n          descending: true' : ''}`)];
  const fkChange = (f: Fk) => {
    const act = (k: string) => f.ref.settings.find((s) => s.key === k)?.value.toUpperCase();
    const del = act('delete'), upd = act('update');
    return [`- addForeignKeyConstraint:`, `    constraintName: ${y(fkName(f))}`, `    baseTableName: ${y(f.child.name)}`, ...(f.child.schema !== 'public' ? [`    baseTableSchemaName: ${y(f.child.schema)}`] : []),
      `    baseColumnNames: ${y(f.cols.join(', '))}`, `    referencedTableName: ${y(f.parent.name)}`, ...(f.parent.schema !== 'public' ? [`    referencedTableSchemaName: ${y(f.parent.schema)}`] : []),
      `    referencedColumnNames: ${y(f.parentCols.join(', '))}`, ...(del ? [`    onDelete: ${y(del)}`] : []), ...(upd ? [`    onUpdate: ${y(upd)}`] : [])];
  };
  const fkName = (f: Fk) => f.ref.name ?? `${f.child.name}_${f.cols.join('_')}_fkey`;

  // renamed tables, new tables
  for (const [, { from, to }] of diff.tables) if (tkey(from) !== tkey(to)) set(`rename table ${from.name} to ${to.name}`, [`- renameTable:`, `    oldTableName: ${y(from.name)}`, `    newTableName: ${y(to.name)}`, ...sch(to).map((l) => '  ' + l)]);
  for (const t of diff.added) {
    const pk = pkOf(t);
    set(`create table ${t.name}`, [...head('createTable', t, [...(t.note ? [`    remarks: ${y(t.note)}`] : []), '    columns:']), ...ownCols(t).flatMap((c) => lbColumn(c, b, '      ', pk.length <= 1))]);
    if (pk.length > 1) set(`primary key of ${t.name}`, [...head('addPrimaryKey', t, [`    columnNames: ${y(pk.join(', '))}`, `    constraintName: ${y(t.name + '_pkey')}`])]);
    t.indexes.filter((ix) => !ix.pk).forEach((ix, i) => set(`index on ${t.name}`, index(t, ix, i)));
  }
  // columns of kept tables
  for (const [, pair] of diff.tables) {
    const { from, to, columns } = pair;
    const oc = ownCols(from), nc = ownCols(to);
    for (const [o2, n2] of columns) if (o2 !== n2) set(`rename ${to.name}.${o2}`, [...head('renameColumn', to, [`    oldColumnName: ${y(o2)}`, `    newColumnName: ${y(n2)}`])]);
    const added = nc.filter((c) => ![...columns.values()].includes(c.name));
    if (added.length) set(`add columns to ${to.name}`, [...head('addColumn', to, ['    columns:']), ...added.flatMap((c) => lbColumn(c, b, '      ', false))]);
    for (const [o2, n2] of columns) {
      const x = oc.find((c) => c.name === o2)!, z = nc.find((c) => c.name === n2)!;
      if (x.type.toLowerCase() !== z.type.toLowerCase()) set(`type of ${to.name}.${n2}`, [...head('modifyDataType', to, [`    columnName: ${y(n2)}`, `    newDataType: ${y(lbType(z, b))}`])]);
      if (!!x.notNull !== !!z.notNull && !z.pk) set(`${z.notNull ? 'not null' : 'null'} ${to.name}.${n2}`, [...head(z.notNull ? 'addNotNullConstraint' : 'dropNotNullConstraint', to, [`    columnName: ${y(n2)}`, `    columnDataType: ${y(lbType(z, b))}`])]);
      if ((x.default ?? '') !== (z.default ?? '')) {
        if (z.default !== undefined) { const [k, v] = lbDefault(z.default); set(`default of ${to.name}.${n2}`, [...head('addDefaultValue', to, [`    columnName: ${y(n2)}`, `    ${k}: ${y(v)}`])]); }
        else set(`drop default of ${to.name}.${n2}`, [...head('dropDefaultValue', to, [`    columnName: ${y(n2)}`])]);
      }
      if (!!x.unique !== !!z.unique && !z.pk) set(`${z.unique ? 'unique' : 'not unique'} ${to.name}.${n2}`, z.unique
        ? [...head('addUniqueConstraint', to, [`    columnNames: ${y(n2)}`, `    constraintName: ${y(`${to.name}_${n2}_key`)}`])]
        : [...head('dropUniqueConstraint', to, [`    constraintName: ${y(`${from.name}_${o2}_key`)}`])]);
    }
    const pa = pkOf(from).map((c) => columns.get(c) ?? c), pb = pkOf(to);
    if (pa.join(',') !== pb.join(',')) {
      if (pa.length) set(`drop primary key of ${to.name}`, [...head('dropPrimaryKey', to, [`    constraintName: ${y(`${from.name}_pkey`)}`])]);
      if (pb.length) set(`primary key of ${to.name}`, [...head('addPrimaryKey', to, [`    columnNames: ${y(pb.join(', '))}`, `    constraintName: ${y(`${to.name}_pkey`)}`])]);
    }
    const ia = new Set(from.indexes.filter((ix) => !ix.pk).map(ixSig)), ib = new Set(to.indexes.filter((ix) => !ix.pk).map(ixSig));
    from.indexes.filter((ix) => !ix.pk).forEach((ix, i) => { if (!ib.has(ixSig(ix))) set(`drop index on ${to.name}`, [...head('dropIndex', to, [`    indexName: ${y(ix.name ?? indexName(from, ix, i))}`])]); });
    to.indexes.filter((ix) => !ix.pk).forEach((ix, i) => { if (!ia.has(ixSig(ix))) set(`index on ${to.name}`, index(to, ix, i)); });
    const gone = oc.filter((c) => !columns.has(c.name));
    if (gone.length) set(`drop columns of ${to.name}`, [...head('dropColumn', to, ['    columns:']), ...gone.map((c) => `      - column:\n          name: ${y(c.name)}`)]);
  }
  // foreign keys: dropped ones first in the file would be cleaner, but Liquibase runs in order — drops go before table drops
  const renamedTo = (t: TableAst) => diff.tables.get(tkey(t))?.to ?? t;
  const oldFks = fksOf(a, (t) => tkey(renamedTo(t))), newFks = fksOf(b, tkey);
  for (const f of oldFks) if (!newFks.some((x) => x.sig === f.sig || x.sig === mapped(f, diff.tables))) set(`drop foreign key ${fkName(f)}`, [`- dropForeignKeyConstraint:`, `    baseTableName: ${y(renamedTo(f.child).name)}`, `    constraintName: ${y(fkName(f))}`]);
  for (const t of diff.dropped) set(`drop table ${t.name}`, [...head('dropTable', t, ['    cascadeConstraints: true'])]);
  for (const f of newFks) if (!oldFks.some((x) => x.sig === f.sig || mapped(x, diff.tables) === f.sig)) set(`foreign key ${fkName(f)}`, fkChange(f));
  if (!n) return 'databaseChangeLog: []\n';
  return ['# Liquibase changelog generated by Iso Draw Studio', `# ${diff.changes.length} change(s)${diff.changes.some((c) => c.destructive) ? ' — includes drops: back up first' : ''}`, 'databaseChangeLog:', ...sets].join('\n') + '\n';
}

/** A Liquibase changelog that creates the whole schema (diff from an empty one). */
export function liquibaseFull(ast: DbmlAst, o: { author?: string; idPrefix?: string } = {}): string {
  const empty: DbmlAst = { tables: [], refs: [], enums: [], groups: [], notes: [], partials: [], deps: [], views: [], metadata: [], errors: [], warnings: [] };
  return liquibaseChangelog(empty, ast, undefined, o);
}

/* ------------------------------------------------------------------ Laravel */

const php = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const tn = (t: TableAst) => (t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name);

export function laravelMigration(a: DbmlAst, b: DbmlAst, diff: SchemaDiff = diffSchemas(a, b)): string {
  const up: string[] = [], down: string[] = [];
  const block = (t: TableAst, lines: string[], fn = 'table') => (lines.length ? [`Schema::${fn}(${php(tn(t))}, function (Blueprint $table) {`, ...lines.map((l) => '    ' + l), '});', ''] : []);
  const renamedTo = (t: TableAst) => diff.tables.get(tkey(t))?.to ?? t;
  const oldFks = fksOf(a, (t) => tkey(renamedTo(t))), newFks = fksOf(b, tkey);
  const dropFks = oldFks.filter((f) => !newFks.some((x) => x.sig === f.sig || x.sig === mapped(f, diff.tables)));
  const addFks = newFks.filter((f) => !oldFks.some((x) => x.sig === f.sig || mapped(x, diff.tables) === f.sig));
  // keys that go, before their columns and tables
  const byChild = new Map<TableAst, string[]>();
  for (const f of dropFks) (byChild.get(renamedTo(f.child)) ?? byChild.set(renamedTo(f.child), []).get(renamedTo(f.child))!).push(`$table->dropForeign([${f.cols.map(php).join(', ')}]);`);
  for (const [t, lines] of byChild) up.push(...block(t, lines));
  for (const [, { from, to }] of diff.tables) if (tkey(from) !== tkey(to)) { up.push(`Schema::rename(${php(tn(from))}, ${php(tn(to))});`, ''); down.unshift(`Schema::rename(${php(tn(to))}, ${php(tn(from))});`); }
  for (const t of diff.added) { up.push(...block(t, laravelTableBody(t, b), 'create')); down.unshift(`Schema::dropIfExists(${php(tn(t))});`); }
  for (const [, pair] of diff.tables) {
    const { from, to, columns } = pair;
    const oc = ownCols(from), nc = ownCols(to);
    const lines: string[] = [], undo: string[] = [];
    for (const [o2, n2] of columns) if (o2 !== n2) { lines.push(`$table->renameColumn(${php(o2)}, ${php(n2)});`); undo.push(`$table->renameColumn(${php(n2)}, ${php(o2)});`); }
    const pk1 = pkOf(to).length === 1;
    for (const c of nc) if (![...columns.values()].includes(c.name)) { const l = laravelColumn(c, b, to, pk1); if (l) lines.push(l); undo.push(`$table->dropColumn(${php(c.name)});`); }
    for (const [o2, n2] of columns) {
      const x = oc.find((c) => c.name === o2)!, z = nc.find((c) => c.name === n2)!;
      const changed = x.type.toLowerCase() !== z.type.toLowerCase() || (!!x.notNull !== !!z.notNull && !z.pk) || (x.default ?? '') !== (z.default ?? '');
      if (changed) {
        // ->change() restates the whole column (Laravel 10+ without doctrine/dbal: every modifier must be repeated)
        const l = laravelColumn({ ...z, unique: false, pk: false }, b, to, false);
        if (l) lines.push(l.replace(/;$/, '->change();'));
        const back = laravelColumn({ ...x, name: n2, unique: false, pk: false }, a, from, false);
        if (back) undo.push(back.replace(/;$/, '->change();'));
      }
      if (!!x.unique !== !!z.unique && !z.pk) {
        if (z.unique) { lines.push(`$table->unique(${php(n2)});`); undo.push(`$table->dropUnique([${php(n2)}]);`); }
        else { lines.push(`$table->dropUnique([${php(n2)}]);`); undo.push(`$table->unique(${php(n2)});`); }
      }
    }
    const pa = pkOf(from).map((c) => columns.get(c) ?? c), pb = pkOf(to);
    if (pa.join(',') !== pb.join(',')) {
      if (pa.length) lines.push('$table->dropPrimary();');
      if (pb.length) lines.push(`$table->primary([${pb.map(php).join(', ')}]);`);
      undo.push('// restore the old primary key: (' + pa.join(', ') + ')');
    }
    const ia = new Set(from.indexes.filter((ix) => !ix.pk).map(ixSig)), ib = new Set(to.indexes.filter((ix) => !ix.pk).map(ixSig));
    from.indexes.filter((ix) => !ix.pk).forEach((ix, i) => { if (!ib.has(ixSig(ix))) { lines.push(`$table->drop${ix.unique ? 'Unique' : 'Index'}(${php(ix.name ?? indexName(from, ix, i))});`); undo.push(`$table->${ix.unique ? 'unique' : 'index'}([${ix.columns.map((c) => php(c.name ?? '')).join(', ')}]${ix.name ? ', ' + php(ix.name) : ''});`); } });
    to.indexes.filter((ix) => !ix.pk).forEach((ix, i) => { if (!ia.has(ixSig(ix))) { lines.push(`$table->${ix.unique ? 'unique' : 'index'}([${ix.columns.map((c) => php(c.name ?? '')).join(', ')}], ${php(ix.name ?? indexName(to, ix, i))});`); undo.push(`$table->drop${ix.unique ? 'Unique' : 'Index'}(${php(ix.name ?? indexName(to, ix, i))});`); } });
    const gone = oc.filter((c) => !columns.has(c.name));
    if (gone.length) { lines.push(`$table->dropColumn([${gone.map((c) => php(c.name)).join(', ')}]);`); undo.push(`// re-create the dropped columns: ${gone.map((c) => c.name).join(', ')}`); }
    up.push(...block(to, lines));
    if (undo.length) down.unshift(...block(to, undo.reverse()));
  }
  for (const t of diff.dropped) { up.push(`Schema::dropIfExists(${php(tn(t))});`, ''); down.push(`// re-create ${tn(t)} (dropped)`); }
  // new keys after every table and column exists
  const keyLines = new Map<TableAst, string[]>();
  for (const f of addFks) {
    const lines = laravelForeignKeys(f.child, b).filter((l) => l.includes(`foreign(${f.cols.length === 1 ? php(f.cols[0]) : '[' + f.cols.map(php).join(', ') + ']'})`) && l.includes(`->on(${php(tn(f.parent))})`));
    if (lines.length) (keyLines.get(f.child) ?? keyLines.set(f.child, []).get(f.child)!).push(lines[0]);
  }
  for (const [t, lines] of keyLines) { up.push(...block(t, lines)); down.unshift(...block(t, lines.map((l) => `$table->dropForeign([${/foreign\((\[[^\]]*\]|'[^']*')\)/.exec(l)![1].replace(/^\[|\]$/g, '')}]);`))); }
  if (!up.length) up.push('// Nothing changed.');
  return phpMigration(up, down, `${diff.changes.length} change(s)${diff.changes.some((c) => c.destructive) ? ' — includes drops: back up first' : ''}`);
}
