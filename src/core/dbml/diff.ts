/**
 * Schema migrations: what changed between two versions of a DBML schema (a saved baseline and the
 * code now, or two pages), and the ALTER script that takes a database from the old one to the new
 * one in PostgreSQL, MySQL or SQL Server. A table or column that disappeared while exactly one with
 * the same shape appeared is taken as a rename (the script renames it instead of dropping data).
 */
import { findTable, polymorphicOf, refShape, type ColumnAst, type DbmlAst, type EnumAst, type IndexAst, type RefAst, type TableAst } from './parse';
import { dialectKit, dialectName, fkName, indexName, type Dialect } from './sql';

export type ChangeObject = 'schema' | 'enum' | 'enum value' | 'table' | 'column' | 'index' | 'foreign key' | 'check' | 'primary key';
export interface SchemaChange {
  kind: 'add' | 'drop' | 'change' | 'rename';
  object: ChangeObject;
  /** what it is: "users", "users.email", "users_index_0", "orders.user_id → users.id" */
  name: string;
  /** for changes: "varchar → text", "null → not null"; for renames: the new name */
  detail?: string;
  /** loses data when applied (dropped tables / columns, narrowed enums) */
  destructive?: boolean;
}

export const tkey = (t: TableAst) => `${t.schema}.${t.name}`;
const title = (t: TableAst) => (t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name);
const colSig = (c: ColumnAst) => `${c.type.toLowerCase()}|${c.pk}|${c.notNull}|${c.unique}`;
export const ownCols = (t: TableAst) => t.columns.filter((c) => !c.name.startsWith('~'));
export const pkOf = (t: TableAst) => { const ix = t.indexes.find((x) => x.pk); return ix ? ix.columns.map((c) => c.name ?? '').filter(Boolean) : ownCols(t).filter((c) => c.pk).map((c) => c.name); };
export const ixSig = (ix: IndexAst) => `${ix.unique ? 'u' : ''}${ix.type ?? ''}(${ix.columns.map((c) => (c.expr ? '`' + c.expr + '`' : c.name) + (c.order ?? '')).join(',')})`;

export interface Fk { ref: RefAst; child: TableAst; parent: TableAst; cols: string[]; parentCols: string[]; sig: string }
export function fksOf(ast: DbmlAst, tableName: (t: TableAst) => string): Fk[] {
  const out: Fk[] = [];
  for (const r of ast.refs) {
    if (r.settings.some((s) => s.key === 'inactive') || polymorphicOf(r)) continue;
    const [a, b] = r.ends.map((e) => findTable(ast, e.table));
    if (!a || !b) continue;
    const sh = refShape(r);
    if (sh.fk === 'both') continue; // many-to-many: a join table, not a key on either side
    const [child, ce, parent, pe] = sh.fk === 'left' ? [a, r.ends[0], b, r.ends[1]] : [b, r.ends[1], a, r.ends[0]];
    const act = (k: string) => r.settings.find((s) => s.key === k)?.value.toLowerCase() ?? '';
    out.push({ ref: r, child, parent, cols: ce.columns, parentCols: pe.columns, sig: `${tableName(child)}(${ce.columns.join(',')})>${tableName(parent)}(${pe.columns.join(',')})|${act('delete')}|${act('update')}` });
  }
  return out;
}

export interface SchemaDiff {
  changes: SchemaChange[];
  /** old table key → new table, for tables kept (also renamed ones) */
  tables: Map<string, { from: TableAst; to: TableAst; columns: Map<string, string> }>;
  added: TableAst[]; dropped: TableAst[];
  enumsAdded: EnumAst[]; enumsDropped: EnumAst[]; enumValues: { from: EnumAst; to: EnumAst; added: string[]; removed: string[] }[];
}

/** What changed from `a` (old) to `b` (new). */
export function diffSchemas(a: DbmlAst, b: DbmlAst): SchemaDiff {
  const changes: SchemaChange[] = [];
  const tables = new Map<string, { from: TableAst; to: TableAst; columns: Map<string, string> }>();
  const oldBy = new Map(a.tables.map((t) => [tkey(t), t])), newBy = new Map(b.tables.map((t) => [tkey(t), t]));
  let gone = a.tables.filter((t) => !newBy.has(tkey(t)));
  let fresh = b.tables.filter((t) => !oldBy.has(tkey(t)));
  // renamed tables: the same columns under another name (one candidate each way)
  const shape = (t: TableAst) => ownCols(t).map((c) => c.name + ':' + c.type.toLowerCase()).join(',');
  for (const f of [...fresh]) {
    const same = gone.filter((g) => shape(g) === shape(f));
    if (same.length === 1 && fresh.filter((x) => shape(x) === shape(f)).length === 1) {
      tables.set(tkey(same[0]), { from: same[0], to: f, columns: new Map() });
      changes.push({ kind: 'rename', object: 'table', name: title(same[0]), detail: title(f) });
      gone = gone.filter((g) => g !== same[0]); fresh = fresh.filter((x) => x !== f);
    }
  }
  for (const t of a.tables) { const n = newBy.get(tkey(t)); if (n) tables.set(tkey(t), { from: t, to: n, columns: new Map() }); }
  // schemas and enums first (columns may use them)
  const oldSchemas = new Set(a.tables.map((t) => t.schema).concat(a.enums.map((e) => e.schema)));
  for (const s of new Set(b.tables.map((t) => t.schema).concat(b.enums.map((e) => e.schema)))) if (s !== 'public' && !oldSchemas.has(s)) changes.push({ kind: 'add', object: 'schema', name: s });
  const ekey = (e: EnumAst) => `${e.schema}.${e.name}`;
  const enumsAdded = b.enums.filter((e) => !a.enums.some((x) => ekey(x) === ekey(e)));
  const enumsDropped = a.enums.filter((e) => !b.enums.some((x) => ekey(x) === ekey(e)));
  const enumValues: SchemaDiff['enumValues'] = [];
  for (const e of enumsAdded) changes.push({ kind: 'add', object: 'enum', name: e.name, detail: e.values.map((v) => v.name).join(', ') });
  for (const e of a.enums) {
    const n = b.enums.find((x) => ekey(x) === ekey(e)); if (!n) continue;
    const added = n.values.filter((v) => !e.values.some((x) => x.name === v.name)).map((v) => v.name);
    const removed = e.values.filter((v) => !n.values.some((x) => x.name === v.name)).map((v) => v.name);
    if (added.length || removed.length) enumValues.push({ from: e, to: n, added, removed });
    for (const v of added) changes.push({ kind: 'add', object: 'enum value', name: `${e.name}.${v}` });
    for (const v of removed) changes.push({ kind: 'drop', object: 'enum value', name: `${e.name}.${v}`, destructive: true });
  }
  for (const t of fresh) changes.push({ kind: 'add', object: 'table', name: title(t), detail: `${ownCols(t).length} columns` });
  // columns of the tables kept
  for (const [, pair] of tables) {
    const { from, to } = pair;
    const oc = ownCols(from), nc = ownCols(to);
    let goneC = oc.filter((c) => !nc.some((x) => x.name === c.name));
    let freshC = nc.filter((c) => !oc.some((x) => x.name === c.name));
    for (const f of [...freshC]) {
      const same = goneC.filter((g) => colSig(g) === colSig(f));
      if (same.length === 1 && freshC.filter((x) => colSig(x) === colSig(f)).length === 1 && goneC.length === freshC.length) {
        pair.columns.set(same[0].name, f.name);
        changes.push({ kind: 'rename', object: 'column', name: `${title(to)}.${same[0].name}`, detail: f.name });
        goneC = goneC.filter((g) => g !== same[0]); freshC = freshC.filter((x) => x !== f);
      }
    }
    for (const c of oc) if (nc.some((x) => x.name === c.name)) pair.columns.set(c.name, c.name);
    for (const c of freshC) changes.push({ kind: 'add', object: 'column', name: `${title(to)}.${c.name}`, detail: c.type });
    for (const c of goneC) changes.push({ kind: 'drop', object: 'column', name: `${title(to)}.${c.name}`, destructive: true });
    for (const [o, n] of pair.columns) {
      const x = oc.find((c) => c.name === o)!, y = nc.find((c) => c.name === n)!;
      if (x.type.toLowerCase() !== y.type.toLowerCase()) changes.push({ kind: 'change', object: 'column', name: `${title(to)}.${n}`, detail: `${x.type} → ${y.type}` });
      if (!!x.notNull !== !!y.notNull && !y.pk) changes.push({ kind: 'change', object: 'column', name: `${title(to)}.${n}`, detail: `${x.notNull ? 'not null' : 'null'} → ${y.notNull ? 'not null' : 'null'}` });
      if ((x.default ?? '') !== (y.default ?? '')) changes.push({ kind: 'change', object: 'column', name: `${title(to)}.${n}`, detail: `default ${x.default ?? '—'} → ${y.default ?? '—'}` });
      if (!!x.unique !== !!y.unique && !y.pk) changes.push({ kind: y.unique ? 'add' : 'drop', object: 'index', name: `${title(to)}.${n}`, detail: 'unique' });
    }
    const pa = pkOf(from).map((c) => pair.columns.get(c) ?? c).join(','), pb = pkOf(to).join(',');
    if (pa !== pb) changes.push({ kind: 'change', object: 'primary key', name: title(to), detail: `(${pa}) → (${pb})` });
    const ia = new Set(from.indexes.filter((ix) => !ix.pk).map(ixSig)), ib = new Set(to.indexes.filter((ix) => !ix.pk).map(ixSig));
    to.indexes.filter((ix) => !ix.pk).forEach((ix, i) => { if (!ia.has(ixSig(ix))) changes.push({ kind: 'add', object: 'index', name: indexName(to, ix, i), detail: ixSig(ix) }); });
    from.indexes.filter((ix) => !ix.pk).forEach((ix, i) => { if (!ib.has(ixSig(ix))) changes.push({ kind: 'drop', object: 'index', name: indexName(from, ix, i), detail: ixSig(ix) }); });
    for (const chk of to.checks) if (!from.checks.includes(chk)) changes.push({ kind: 'add', object: 'check', name: title(to), detail: chk });
    for (const chk of from.checks) if (!to.checks.includes(chk)) changes.push({ kind: 'drop', object: 'check', name: title(to), detail: chk });
  }
  for (const t of gone) changes.push({ kind: 'drop', object: 'table', name: title(t), destructive: true });
  // foreign keys, compared with old tables under their new names
  const renamedTo = (t: TableAst) => tables.get(tkey(t))?.to ?? t;
  const oldFks = fksOf(a, (t) => tkey(renamedTo(t))), newFks = fksOf(b, tkey);
  for (const f of newFks) if (!oldFks.some((o) => o.sig === f.sig || mapped(o, tables) === f.sig)) changes.push({ kind: 'add', object: 'foreign key', name: `${title(f.child)}.${f.cols.join(',')} → ${title(f.parent)}.${f.parentCols.join(',')}` });
  for (const o of oldFks) if (!newFks.some((f) => f.sig === o.sig || f.sig === mapped(o, tables))) changes.push({ kind: 'drop', object: 'foreign key', name: `${title(o.child)}.${o.cols.join(',')} → ${title(o.parent)}.${o.parentCols.join(',')}` });
  for (const e of enumsDropped) changes.push({ kind: 'drop', object: 'enum', name: e.name, destructive: true });
  return { changes, tables, added: fresh, dropped: gone, enumsAdded, enumsDropped, enumValues };
}

/** an old foreign key's signature with renamed columns mapped to their new names */
export function mapped(o: Fk, tables: SchemaDiff['tables']) {
  const ct = tables.get(tkey(o.child)), pt = tables.get(tkey(o.parent));
  const cols = o.cols.map((c) => ct?.columns.get(c) ?? c), pcols = o.parentCols.map((c) => pt?.columns.get(c) ?? c);
  return o.sig.replace(/\(([^)]*)\)>/, `(${cols.join(',')})>`).replace(/>([^(]*)\(([^)]*)\)/, `>$1(${pcols.join(',')})`);
}

/** The ALTER script from `a` (old) to `b` (new). */
export function migrationSql(a: DbmlAst, b: DbmlAst, chosen: Dialect, diff = diffSchemas(a, b)): string {
  const K = dialectKit(b, chosen), O = dialectKit(a, chosen);
  const { q, full, tname, go, columnDef, plainType, defaultSql, indexSql, str, dialect } = K;
  const out: string[] = [`-- Migration (${dialectName(chosen)}) generated by Iso Draw Studio`, `-- ${diff.changes.length} change(s)${diff.changes.some((c) => c.destructive) ? ' — includes drops: back up first' : ''}`, ''];
  if (!diff.changes.length) return out.concat('-- Nothing changed.').join('\n') + '\n';
  const push = (s: string) => out.push(s.endsWith(go) ? s : s + ';' + go);
  const oldTn = (t: TableAst) => O.tname(t);

  // schemas, enums
  for (const c of diff.changes) if (c.object === 'schema' && c.kind === 'add') {
    if (dialect === 'oracle') out.push(`-- Oracle: schema ${q(c.name)} is a user — create it (CREATE USER …) first`, '');
    else push(`CREATE SCHEMA ${q(c.name)}`);
  }
  if (dialect === 'postgres') {
    for (const e of diff.enumsAdded) push(`CREATE TYPE ${full(e.schema, e.name)} AS ENUM (${e.values.map((v) => str(v.name)).join(', ')})`);
    for (const ev of diff.enumValues) {
      for (const v of ev.added) push(`ALTER TYPE ${full(ev.to.schema, ev.to.name)} ADD VALUE ${str(v)}`);
      if (ev.removed.length) out.push(`-- ${full(ev.to.schema, ev.to.name)}: PostgreSQL cannot drop enum values (${ev.removed.join(', ')}); recreate the type if they must go.`, '');
    }
  }
  // foreign keys that go (before their columns / tables)
  const renamedTo = (t: TableAst) => diff.tables.get(tkey(t))?.to ?? t;
  const oldFks = fksOf(a, (t) => tkey(renamedTo(t))), newFks = fksOf(b, tkey);
  const keepFk = (o: Fk) => newFks.some((f) => f.sig === o.sig || f.sig === mapped(o, diff.tables));
  for (const o of oldFks) if (!keepFk(o)) {
    const name = q(fkName(o.ref, o.child, o.cols));
    push(dialect === 'mysql' ? `ALTER TABLE ${oldTn(o.child)} DROP FOREIGN KEY ${name}` : `ALTER TABLE ${oldTn(o.child)} DROP CONSTRAINT ${name}`);
  }
  // indexes that go
  for (const [, { from, to }] of diff.tables) {
    const ib = new Set(to.indexes.filter((ix) => !ix.pk).map(ixSig));
    from.indexes.filter((ix) => !ix.pk).forEach((ix, i) => {
      if (ib.has(ixSig(ix))) return;
      const name = q(indexName(from, ix, i));
      push(dialect === 'postgres' || dialect === 'oracle' ? `DROP INDEX ${from.schema !== 'public' ? q(from.schema) + '.' : ''}${name}` : `DROP INDEX ${name} ON ${oldTn(from)}`);
    });
  }
  // renamed tables, new tables
  for (const [, { from, to }] of diff.tables) {
    if (tkey(from) === tkey(to)) continue;
    if (dialect === 'mssql') push(`EXEC sp_rename ${str((from.schema === 'public' ? 'dbo' : from.schema) + '.' + from.name)}, ${str(to.name)}`);
    else if (dialect === 'mysql') push(`RENAME TABLE ${oldTn(from)} TO ${tname(to)}`);
    else push(`ALTER TABLE ${oldTn(from)} RENAME TO ${q(to.name)}`);
  }
  for (const t of diff.added) {
    const pk = pkOf(t);
    const lines = ownCols(t).map((c) => '  ' + columnDef(c, pk.length <= 1, t));
    if (pk.length > 1) lines.push(`  ${K.namesKeys ? `CONSTRAINT ${q(t.name + '_pkey')} ` : ''}PRIMARY KEY (${pk.map(q).join(', ')})`);
    for (const chk of t.checks) lines.push(`  CHECK (${chk})`);
    push(`CREATE TABLE ${tname(t)} (\n${lines.join(',\n')}\n)${K.tableTail(t)}`);
    if (K.legacy) for (const c of ownCols(t)) if (c.increment) out.push(K.oracleCounter(t, c));
    const syn = K.synonymSql(t); if (syn) out.push(syn);
  }
  // columns of kept tables
  const alter = (t: TableAst) => `ALTER TABLE ${tname(t)}`;
  for (const [, pair] of diff.tables) {
    const { from, to, columns } = pair;
    const oc = ownCols(from), nc = ownCols(to);
    for (const [o, n] of columns) if (o !== n) {
      if (dialect === 'mssql') push(`EXEC sp_rename ${str((to.schema === 'public' ? 'dbo' : to.schema) + '.' + to.name + '.' + o)}, ${str(n)}, 'COLUMN'`);
      else push(`${alter(to)} RENAME COLUMN ${q(o)} TO ${q(n)}`);
    }
    for (const c of nc) if (![...columns.values()].includes(c.name)) {
      if (c.notNull && c.default === undefined && !c.increment) out.push(`-- ${tname(to)}.${q(c.name)} is NOT NULL with no default: fill existing rows or add a default first`);
      push(dialect === 'oracle' ? `${alter(to)} ADD (${columnDef(c, false, to)})` : `${alter(to)} ADD ${dialect === 'postgres' || dialect === 'mysql' ? 'COLUMN ' : ''}${columnDef(c, false, to)}`);
    }
    for (const [o, n] of columns) {
      const x = oc.find((c) => c.name === o)!, y = nc.find((c) => c.name === n)!;
      // MySQL writes an enum's values on the column itself; SQL Server and Oracle in a CHECK
      const enumChanged = dialect === 'mysql' && diff.enumValues.some((ev) => K.enumOf(y) === ev.to);
      if ((dialect === 'mssql' || dialect === 'oracle') && diff.enumValues.some((ev) => K.enumOf(y) === ev.to)) out.push(`-- ${tname(to)}.${q(n)}: the enum's values changed — replace its CHECK (… IN (…)) constraint`, '');
      const typeChanged = x.type.toLowerCase() !== y.type.toLowerCase() || enumChanged, nullChanged = !!x.notNull !== !!y.notNull && !y.pk, defChanged = (x.default ?? '') !== (y.default ?? '');
      if (dialect === 'mysql') {
        if (typeChanged || nullChanged || defChanged) push(`${alter(to)} MODIFY COLUMN ${columnDef({ ...y, unique: false, pk: false }, false)}`);
      } else if (dialect === 'oracle') {
        if (typeChanged) push(`${alter(to)} MODIFY (${q(n)} ${plainType(y)})`);
        if (nullChanged) push(`${alter(to)} MODIFY (${q(n)} ${y.notNull ? 'NOT NULL' : 'NULL'})`);
        if (defChanged) push(`${alter(to)} MODIFY (${q(n)} DEFAULT ${y.default !== undefined ? defaultSql(y.default) : 'NULL'})`);
      } else if (dialect === 'postgres') {
        if (typeChanged) push(`${alter(to)} ALTER COLUMN ${q(n)} TYPE ${plainType(y)} USING ${q(n)}::${plainType(y)}`);
        if (nullChanged) push(`${alter(to)} ALTER COLUMN ${q(n)} ${y.notNull ? 'SET' : 'DROP'} NOT NULL`);
        if (defChanged) push(y.default !== undefined ? `${alter(to)} ALTER COLUMN ${q(n)} SET DEFAULT ${defaultSql(y.default)}` : `${alter(to)} ALTER COLUMN ${q(n)} DROP DEFAULT`);
      } else {
        if (typeChanged || nullChanged) push(`${alter(to)} ALTER COLUMN ${q(n)} ${plainType(y)}${y.notNull ? ' NOT NULL' : ' NULL'}`);
        if (defChanged) {
          if (x.default !== undefined) out.push(`-- SQL Server: drop the old DEFAULT constraint of ${tname(to)}.${q(n)} by its name first`, '');
          if (y.default !== undefined) push(`${alter(to)} ADD DEFAULT ${defaultSql(y.default)} FOR ${q(n)}`);
        }
      }
      if (!!x.unique !== !!y.unique && !y.pk) {
        const name = q(`${to.name}_${n}_key`);
        // the names the database gave them: MySQL names a unique index after its column
        if (y.unique) push(`${alter(to)} ADD CONSTRAINT ${name} UNIQUE (${q(n)})`);
        else push(dialect === 'mysql' ? `${alter(to)} DROP INDEX ${q(o)}` : `${alter(to)} DROP CONSTRAINT ${q(`${from.name}_${o}_key`)}`);
      }
    }
    const pa = pkOf(from).map((c) => columns.get(c) ?? c), pb = pkOf(to);
    if (pa.join(',') !== pb.join(',')) {
      if (pa.length) push(dialect === 'mysql' || dialect === 'oracle' ? `${alter(to)} DROP PRIMARY KEY` : `${alter(to)} DROP CONSTRAINT ${q(`${from.name}_pkey`)}`);
      if (pb.length) push(`${alter(to)} ADD ${K.namesKeys ? `CONSTRAINT ${q(`${to.name}_pkey`)} ` : ''}PRIMARY KEY (${pb.map(q).join(', ')})`);
    }
    for (const chk of to.checks) if (!from.checks.includes(chk)) push(`${alter(to)} ADD CHECK (${chk})`);
    for (const chk of from.checks) if (!to.checks.includes(chk)) out.push(`-- remove CHECK (${chk}) from ${tname(to)} by its constraint name`, '');
    for (const c of oc) if (!columns.has(c.name)) push(`${alter(to)} DROP COLUMN ${q(c.name)}`);
  }
  // tables that go, then new indexes and keys
  for (const t of diff.dropped) push(`DROP TABLE ${oldTn(t)}${dialect === 'oracle' ? ' CASCADE CONSTRAINTS' : ''}`);
  for (const [, { from, to }] of diff.tables) {
    const ia = new Set(from.indexes.filter((ix) => !ix.pk).map(ixSig));
    to.indexes.filter((ix) => !ix.pk).forEach((ix, i) => { if (!ia.has(ixSig(ix))) out.push(indexSql(to, ix, i)); });
  }
  for (const t of diff.added) t.indexes.filter((ix) => !ix.pk).forEach((ix, i) => out.push(indexSql(t, ix, i)));
  for (const f of newFks) if (!oldFks.some((o) => o.sig === f.sig || mapped(o, diff.tables) === f.sig)) { const fk = K.fkOf(f.ref); if (fk) out.push(fk.add); }
  if (dialect === 'postgres') for (const e of diff.enumsDropped) push(`DROP TYPE ${O.full(e.schema, e.name)}`);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
