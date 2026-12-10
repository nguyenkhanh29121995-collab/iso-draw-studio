/**
 * NoSQL from DBML. The Project's `database_type` says which database a page models (MongoDB,
 * Cassandra / ScyllaDB, DynamoDB, Elasticsearch / OpenSearch); a table is a collection, table or
 * index. Documents are written as field paths in a table — `address.city`, `items[].sku` (`[]`: the
 * elements of an array), `tags string[]` — and keys as column settings (`[partition key]`,
 * `[clustering key: desc]`, `[sort key]`, `[static]`), secondary indexes as `indexes` with
 * `type: gsi | lsi | text | 2dsphere…`. This module turns that model into each database's own
 * definitions: mongosh (createCollection + $jsonSchema + indexes), Mongoose, JSON Schema, CQL,
 * DynamoDB (CloudFormation, AWS CLI) and Elasticsearch mappings.
 */
import { enumFor, findTable, refShape, type ColumnAst, type DbmlAst, type IndexAst, type TableAst } from './parse';

export type DbKind = 'sql' | 'mongodb' | 'cassandra' | 'dynamodb' | 'elasticsearch';
export const NOSQL_KINDS: [Exclude<DbKind, 'sql'>, string][] = [['mongodb', 'MongoDB'], ['cassandra', 'Cassandra / ScyllaDB'], ['dynamodb', 'DynamoDB'], ['elasticsearch', 'Elasticsearch']];

/** which database the code models (its Project's database_type) */
export function dbKind(ast: Pick<DbmlAst, 'project'>): DbKind {
  const t = (ast.project?.databaseType ?? '').toLowerCase();
  if (/mongo|documentdb|cosmos/.test(t)) return 'mongodb';
  if (/cassandra|scylla|keyspaces|cql/.test(t)) return 'cassandra';
  if (/dynamo/.test(t)) return 'dynamodb';
  if (/elastic|opensearch/.test(t)) return 'elasticsearch';
  return 'sql';
}

export type NoSqlTarget = 'mongodb' | 'mongoose' | 'jsonschema' | 'cql' | 'dynamodb-cfn' | 'dynamodb-cli' | 'elasticsearch';
export const NOSQL_TARGETS: [NoSqlTarget, string, string][] = [
  ['mongodb', 'MongoDB — mongosh (validator + indexes)', 'js'], ['mongoose', 'MongoDB — Mongoose schemas', 'js'], ['jsonschema', 'JSON Schema', 'json'],
  ['cql', 'Cassandra / ScyllaDB — CQL', 'cql'], ['dynamodb-cfn', 'DynamoDB — CloudFormation', 'yaml'], ['dynamodb-cli', 'DynamoDB — AWS CLI', 'sh'],
  ['elasticsearch', 'Elasticsearch — mappings', 'txt']
];
export const nosqlExt = (t: NoSqlTarget) => NOSQL_TARGETS.find((x) => x[0] === t)![2];

/* ------------------------------------------------------------------ the document tree */

export interface Field {
  name: string;
  /** the column this field was written as (absent for a parent only implied by its children) */
  col?: ColumnAst;
  /** an array: of the children (array of documents) or of `col`'s type */
  array: boolean;
  children: Map<string, Field>;
}
/** `items[]` → items, array */
const seg = (s: string) => ({ name: s.replace(/\[\]$/, ''), array: s.endsWith('[]') });
/** "string[]" → base type "string", array */
export const baseType = (t: string) => ({ type: t.replace(/(\[\])+$/, ''), array: /\[\]$/.test(t) });
const isObjectType = (t: string) => /^(object|document|json|jsonb|map|struct|nested|record|subdocument)$/i.test(t);

/** The fields of a table as a tree: address.city → address { city }; items[].sku → items [ { sku } ]. */
export function fieldTree(t: TableAst): Field {
  const root: Field = { name: '', array: false, children: new Map() };
  for (const c of t.columns) {
    if (c.name.startsWith('~')) continue;
    const parts = c.name.split('.');
    let node = root;
    parts.forEach((p, i) => {
      const s = seg(p);
      let child = node.children.get(s.name);
      if (!child) node.children.set(s.name, child = { name: s.name, array: false, children: new Map() });
      if (s.array) child.array = true;
      if (i === parts.length - 1) {
        child.col = c;
        const bt = baseType(c.type);
        if (bt.array) child.array = true;
      }
      node = child;
    });
  }
  return root;
}
const required = (f: Field) => !!(f.col?.notNull || f.col?.pk);

/* ------------------------------------------------------------------ MongoDB */

/** a DBML type as a BSON type */
export function bsonType(type: string): string {
  const t = baseType(type).type.toLowerCase();
  if (/^(objectid|object_id|oid)$/.test(t)) return 'objectId';
  if (/^(int|integer|int4|int32|smallint|tinyint|mediumint)$/.test(t)) return 'int';
  if (/^(bigint|int8|int64|long|serial|bigserial)$/.test(t)) return 'long';
  if (/^(double|float|real|float8|float4|number|double precision)$/.test(t)) return 'double';
  if (/^(decimal|numeric|decimal128|money)(\(.*\))?$/.test(t)) return 'decimal';
  if (/^(bool|boolean|bit)$/.test(t)) return 'bool';
  if (/^(date|datetime|timestamp|timestamptz|time)$/.test(t)) return 'date';
  if (/^(bytea|blob|binary|bindata|varbinary)$/.test(t)) return 'binData';
  if (isObjectType(t)) return 'object';
  if (t === 'array') return 'array';
  return 'string';
}

/** $jsonSchema of a collection (also the body of JSON Schema / validators). */
export function mongoSchema(ast: DbmlAst, t: TableAst): Record<string, unknown> {
  const node = (f: Field): Record<string, unknown> => {
    let inner: Record<string, unknown>;
    if (f.children.size) {
      const props: Record<string, unknown> = {};
      for (const [k, c] of f.children) props[k] = node(c);
      const req = [...f.children.values()].filter(required).map((c) => c.name);
      inner = { bsonType: 'object', ...(req.length ? { required: req } : {}), properties: props };
    } else {
      const type = f.col ? bsonType(f.col.type) : 'object';
      const en = f.col ? enumFor(ast, baseType(f.col.type).type) : undefined;
      inner = en ? { enum: en.values.map((v) => v.name) } : { bsonType: type };
    }
    if (f.col?.note && !f.array) inner = { ...inner, description: f.col.note };
    return f.array ? { bsonType: 'array', items: inner, ...(f.col?.note ? { description: f.col.note } : {}) } : inner;
  };
  const root = fieldTree(t);
  const props: Record<string, unknown> = {};
  for (const [k, c] of root.children) props[k] = node(c);
  const req = [...root.children.values()].filter(required).map((c) => c.name);
  return { bsonType: 'object', ...(t.note ? { title: t.note } : {}), ...(req.length ? { required: req } : {}), properties: props };
}

/** JSON with short objects and arrays kept on one line (readable validators and mappings) */
export function compactJson(v: unknown, keys: 'quoted' | 'bare' = 'quoted', indent = 0): string {
  const key = (k: string) => (keys === 'bare' && /^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
  const one = (x: unknown): string => (Array.isArray(x) ? `[${x.map(one).join(', ')}]` : x && typeof x === 'object' ? `{ ${Object.entries(x as Record<string, unknown>).map(([k, y]) => `${key(k)}: ${one(y)}`).join(', ')} }`.replace('{  }', '{}') : JSON.stringify(x));
  const flat = one(v);
  if (flat.length + indent * 2 <= 88 || !v || typeof v !== 'object') return flat;
  const pad = '  '.repeat(indent + 1), end = '  '.repeat(indent);
  if (Array.isArray(v)) return `[\n${v.map((x) => pad + compactJson(x, keys, indent + 1)).join(',\n')}\n${end}]`;
  return `{\n${Object.entries(v as Record<string, unknown>).map(([k, y]) => `${pad}${key(k)}: ${compactJson(y, keys, indent + 1)}`).join(',\n')}\n${end}}`;
}
const js = (v: unknown, indent = 1) => compactJson(v, 'bare', indent);
/** MongoDB index options written in DBML (lower-cased by the parser) under their real names */
const MONGO_INDEX_OPTIONS: Record<string, string> = { expireafterseconds: 'expireAfterSeconds', partialfilterexpression: 'partialFilterExpression', sparse: 'sparse', hidden: 'hidden', collation: 'collation', weights: 'weights', default_language: 'default_language', wildcardprojection: 'wildcardProjection', bits: 'bits', min: 'min', max: 'max' };
const ixKeys = (ix: IndexAst) => {
  const dir = ix.type && /^(text|2dsphere|2d|hashed)$/i.test(ix.type) ? JSON.stringify(ix.type.toLowerCase()) : undefined;
  return `{ ${ix.columns.map((c) => `${JSON.stringify((c.name ?? c.expr ?? '').replace(/\[\]/g, ''))}: ${dir ?? (c.order === 'desc' ? -1 : 1)}`).join(', ')} }`;
};
const propValue = (v: string) => (/^-?\d+(\.\d+)?$/.test(v) ? v : /^(true|false)$/i.test(v) ? v.toLowerCase() : JSON.stringify(v));

export const mongoDb = (t: TableAst) => (t.schema !== 'public' ? `db.getSiblingDB(${JSON.stringify(t.schema)})` : 'db');
export const mongoColl = (t: TableAst) => `${mongoDb(t)}.getCollection(${JSON.stringify(t.name)})`;
/** the indexes of a collection: unique fields and `indexes`, with the name MongoDB gives them */
export function mongoIndexes(t: TableAst): { name: string; create: string }[] {
  const out: { name: string; create: string }[] = [];
  for (const c of t.columns) if (c.unique && !c.pk && c.name !== '_id') out.push({ name: `${c.name.replace(/\[\]/g, '')}_1`, create: `${mongoColl(t)}.createIndex({ ${JSON.stringify(c.name.replace(/\[\]/g, ''))}: 1 }, { unique: true });` });
  for (const ix of t.indexes) {
    if (ix.pk) continue;
    const opts = [ix.name ? `name: ${JSON.stringify(ix.name)}` : '', ix.unique ? 'unique: true' : '', ...ix.props.map((p) => `${MONGO_INDEX_OPTIONS[p.key] ?? p.key}: ${propValue(p.value)}`)].filter(Boolean);
    const text = ix.type && /^(text|2dsphere|2d|hashed)$/i.test(ix.type);
    const name = ix.name ?? ix.columns.map((c) => `${(c.name ?? c.expr ?? '').replace(/\[\]/g, '')}_${text ? ix.type!.toLowerCase() : c.order === 'desc' ? -1 : 1}`).join('_');
    out.push({ name, create: `${mongoColl(t)}.createIndex(${ixKeys(ix)}${opts.length ? `, { ${opts.join(', ')} }` : ''});` });
  }
  return out;
}
/** createCollection with its validator, then its indexes */
export function mongoCreate(ast: DbmlAst, t: TableAst): string[] {
  return [...(t.note ? [`// ${t.name}: ${t.note.replace(/\n/g, ' ')}`] : []),
    `${mongoDb(t)}.createCollection(${JSON.stringify(t.name)}, {`, `  validator: { $jsonSchema: ${js(mongoSchema(ast, t))} },`, `  validationLevel: "moderate"`, '});',
    ...mongoIndexes(t).map((x) => x.create)];
}

/** mongosh script: collections with their $jsonSchema validator, then indexes. */
export function toMongo(ast: DbmlAst): string {
  const out = ['// MongoDB (mongosh) generated by Iso Draw Studio from DBML', '// Run with: mongosh "mongodb://…/<database>" schema.js', ''];
  const dbs = new Set(ast.tables.map((t) => t.schema).filter((s) => s !== 'public'));
  if (dbs.size) out.push(`// databases: ${[...dbs].join(', ')}`, '');
  for (const t of ast.tables) out.push(...mongoCreate(ast, t), '');
  const refs = ast.refs.map((r) => { const [a, b] = r.ends.map((e) => findTable(ast, e.table)); return a && b ? `//   ${a.name}.${r.ends[0].columns.join(',')} ${r.op} ${b.name}.${r.ends[1].columns.join(',')}` : ''; }).filter(Boolean);
  if (refs.length) out.push('// References (kept by the application; MongoDB does not enforce them):', ...refs, '');
  return out.join('\n').trimEnd() + '\n';
}

const pascal = (s: string) => s.replace(/(^|[_\-\s.]+)(\w)/g, (_m, _a, c: string) => c.toUpperCase());
/** model name: singular PascalCase of the collection ("order_items" → "OrderItem") */
export const modelName = (coll: string) => pascal(coll.replace(/ies$/, 'y').replace(/(ss|us|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1'));

/** Mongoose schemas and models. */
export function toMongoose(ast: DbmlAst): string {
  const refTo = new Map<string, string>(); // "table.column" → referenced model
  for (const r of ast.refs) {
    const [a, b] = r.ends.map((e) => findTable(ast, e.table)); if (!a || !b) continue;
    const sh = refShape(r);
    const [child, ce, parent] = sh.fk === 'right' ? [b, r.ends[1], a] : [a, r.ends[0], b];
    for (const c of ce.columns) refTo.set(`${child.name}.${c}`, modelName(parent.name));
  }
  const type = (t: TableAst, c: ColumnAst | undefined, path: string) => {
    if (!c) return 'Schema.Types.Mixed';
    if (refTo.has(`${t.name}.${path}`)) return 'Schema.Types.ObjectId';
    const b = bsonType(c.type);
    return b === 'objectId' ? 'Schema.Types.ObjectId' : b === 'int' || b === 'long' || b === 'double' ? 'Number' : b === 'decimal' ? 'Schema.Types.Decimal128'
      : b === 'bool' ? 'Boolean' : b === 'date' ? 'Date' : b === 'binData' ? 'Buffer' : b === 'object' ? 'Schema.Types.Mixed' : 'String';
  };
  const def = (raw: string) => { const v = raw.trim(); return /^`now\(\)`$/i.test(v) ? 'Date.now' : v.startsWith('`') ? JSON.stringify(v.slice(1, -1)) : /^'(.*)'$/s.test(v) ? JSON.stringify(v.slice(1, -1)) : v; };
  const out = ["// Mongoose schemas generated by Iso Draw Studio from DBML", "const { Schema, model } = require('mongoose');", ''];
  const names: string[] = [];
  for (const t of ast.tables) {
    const field = (f: Field, path: string, depth: number): string => {
      const pad = '  '.repeat(depth);
      if (f.children.size) {
        const body = [...f.children.values()].map((c) => `${pad}  ${/^[A-Za-z_$][\w$]*$/.test(c.name) ? c.name : JSON.stringify(c.name)}: ${field(c, path ? `${path}.${c.name}` : c.name, depth + 1)}`).join(',\n');
        return f.array ? `[{\n${body}\n${pad}}]` : `{\n${body}\n${pad}}`;
      }
      const c = f.col;
      const opts = [`type: ${type(t, c, path)}`];
      const ref = refTo.get(`${t.name}.${path}`); if (ref) opts.push(`ref: '${ref}'`);
      if (c?.notNull && !c.pk) opts.push('required: true');
      if (c?.unique && !c.pk) opts.push('unique: true');
      const en = c ? enumFor(ast, baseType(c.type).type) : undefined; if (en) opts.push(`enum: [${en.values.map((v) => JSON.stringify(v.name)).join(', ')}]`);
      if (c?.default !== undefined) opts.push(`default: ${def(c.default)}`);
      const one = `{ ${opts.join(', ')} }`;
      return f.array ? `[${one}]` : one;
    };
    const root = fieldTree(t);
    const fields = [...root.children.values()].filter((f) => !(f.name === '_id' && (!f.col || bsonType(f.col.type) === 'objectId')));
    const m = modelName(t.name);
    names.push(m);
    if (t.note) out.push(`/** ${t.note.replace(/\*\//g, '* /')} */`);
    out.push(`const ${m}Schema = new Schema({`, fields.map((f) => `  ${/^[A-Za-z_$][\w$]*$/.test(f.name) ? f.name : JSON.stringify(f.name)}: ${field(f, f.name, 1)}`).join(',\n'), `}, { collection: '${t.name}' });`);
    for (const ix of t.indexes) {
      if (ix.pk) continue;
      const ttl = ix.props.find((p) => p.key === 'expireafterseconds')?.value;
      const opts = [ix.unique ? 'unique: true' : '', ix.name ? `name: '${ix.name}'` : '', ttl ? `expires: ${ttl}` : ''].filter(Boolean);
      out.push(`${m}Schema.index(${ixKeys(ix)}${opts.length ? `, { ${opts.join(', ')} }` : ''});`);
    }
    out.push(`const ${m} = model('${m}', ${m}Schema);`, '');
  }
  out.push(`module.exports = { ${names.join(', ')} };`);
  return out.join('\n') + '\n';
}

/** JSON Schema (draft 2020-12): one definition per collection. */
export function toJsonSchema(ast: DbmlAst): string {
  const conv = (s: unknown): unknown => {
    if (Array.isArray(s)) return s.map(conv);
    if (!s || typeof s !== 'object') return s;
    const o = s as Record<string, unknown>, out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) {
      if (k !== 'bsonType') { out[k] = conv(v); continue; }
      const b = String(v);
      if (b === 'objectId') Object.assign(out, { type: 'string', pattern: '^[0-9a-fA-F]{24}$' });
      else if (b === 'date') Object.assign(out, { type: 'string', format: 'date-time' });
      else if (b === 'int' || b === 'long') out.type = 'integer';
      else if (b === 'double' || b === 'decimal') out.type = 'number';
      else if (b === 'bool') out.type = 'boolean';
      else if (b === 'binData') Object.assign(out, { type: 'string', contentEncoding: 'base64' });
      else out.type = b;
    }
    return out;
  };
  const defs: Record<string, unknown> = {};
  for (const t of ast.tables) defs[t.name] = conv(mongoSchema(ast, t));
  return compactJson({ $schema: 'https://json-schema.org/draft/2020-12/schema', ...(ast.project?.name ? { title: ast.project.name } : {}), $defs: defs }) + '\n';
}

/* ------------------------------------------------------------------ Cassandra / ScyllaDB */

export function cqlType(type: string, ast?: DbmlAst): string {
  const { type: t0, array } = baseType(type);
  const t = t0.toLowerCase();
  let out: string;
  if (/^(list|set|map|frozen|tuple|vector)</.test(t) || /^(text|ascii|varint|timeuuid|counter|duration|inet|tinyint|smallint|int|bigint|float|double|decimal|boolean|timestamp|date|time|uuid|blob)$/.test(t)) out = t0;
  else if (ast && enumFor(ast, t0)) out = 'text';
  else if (/^(varchar|string|char|character varying|citext|objectid|enum|json|jsonb)(\(.*\))?$/.test(t)) out = 'text';
  else if (/^(integer|int4|mediumint|serial)$/.test(t)) out = 'int';
  else if (/^(int8|long|bigserial)$/.test(t)) out = 'bigint';
  else if (/^(numeric|number|money)(\(.*\))?$|^decimal\(.*\)$/.test(t)) out = 'decimal';
  else if (/^(real|float4)$/.test(t)) out = 'float';
  else if (/^(double precision|float8)$/.test(t)) out = 'double';
  else if (/^bool$/.test(t)) out = 'boolean';
  else if (/^(datetime|timestamptz|timestamp without time zone)$/.test(t)) out = 'timestamp';
  else if (/^(bytea|binary|bindata|varbinary)$/.test(t)) out = 'blob';
  else out = t0;
  return array ? `list<${out}>` : out;
}

/** The primary key of a Cassandra table: partition columns, then clustering columns (with order). */
export function cqlKey(t: TableAst): { partition: string[]; clustering: { name: string; order: 'asc' | 'desc' }[]; guessed: boolean } {
  const cols = t.columns.filter((c) => !c.name.includes('.'));
  let partition = cols.filter((c) => c.partitionKey).map((c) => c.name);
  let clustering = cols.filter((c) => c.clusteringKey).map((c) => ({ name: c.name, order: c.clusteringKey! }));
  let guessed = false;
  if (!partition.length) {
    const ixPk = t.indexes.find((ix) => ix.pk)?.columns.map((c) => c.name!).filter(Boolean) ?? [];
    const pks = ixPk.length ? ixPk : cols.filter((c) => c.pk).map((c) => c.name);
    if (pks.length) { partition = [pks[0]]; if (!clustering.length) clustering = pks.slice(1).map((name) => ({ name, order: 'asc' as const })); }
    else if (cols[0]) { partition = [cols[0].name]; guessed = true; }
  }
  return { partition, clustering, guessed };
}

export const cqlQ = (n: string) => (/^[a-z_][a-z0-9_]*$/.test(n) ? n : `"${n.replace(/"/g, '""')}"`);
export const cqlKeyspace = (ast: DbmlAst, t: TableAst) => (t.schema !== 'public' ? t.schema : ast.project?.name?.replace(/\W+/g, '_').toLowerCase() || 'app');
/** the user-defined type a document field becomes (table_path) */
export const cqlUdtName = (table: string, path: string[]) => [table, ...path].join('_').toLowerCase().replace(/\W+/g, '_');

export function toCql(ast: DbmlAst): string {
  const out = ['-- CQL (Cassandra / ScyllaDB) generated by Iso Draw Studio from DBML', ''];
  for (const ks of new Set(ast.tables.map((t) => cqlKeyspace(ast, t)))) out.push(`CREATE KEYSPACE IF NOT EXISTS ${cqlQ(ks)} WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1};`);
  out.push('');
  for (const t of ast.tables) out.push(...cqlTable(ast, t), '');
  return out.join('\n').trimEnd() + '\n';
}
/** CREATE TYPE (documents), CREATE TABLE and CREATE INDEX of one table */
export function cqlTable(ast: DbmlAst, t: TableAst): string[] {
  const q = cqlQ;
  const out: string[] = [];
  const udts: string[] = [];
  {
    const ks = q(cqlKeyspace(ast, t));
    const root = fieldTree(t);
    // documents inside a row: user-defined types (frozen), arrays of them as list<frozen<…>>
    const typeOf = (f: Field, path: string[]): string => {
      if (!f.children.size) return f.col ? cqlType(f.col.type, ast) : 'text';
      // the type the column already names (frozen<address>, list<frozen<address>>), else table_path
      const named = f.col ? /^(?:(?:list|set)<\s*)?(?:frozen<\s*)?([A-Za-z_]\w*)\s*>?\s*>?$/.exec(f.col.type.trim())?.[1] : undefined;
      const udt = named && !/^(object|document|map|json|jsonb|nested|struct)$/i.test(named) ? named : cqlUdtName(t.name, path);
      udts.push(`CREATE TYPE IF NOT EXISTS ${ks}.${q(udt)} (\n${[...f.children.values()].map((c) => `  ${q(c.name)} ${typeOf(c, [...path, c.name])}`).join(',\n')}\n);`);
      return f.array ? `list<frozen<${q(udt)}>>` : `frozen<${q(udt)}>`;
    };
    const lines = [...root.children.values()].map((f) => {
      const explicit = f.col && !f.children.size ? cqlType(f.col.type, ast) : typeOf(f, [f.name]);
      const ty = !f.children.size && f.array && !/^list</.test(explicit) ? `list<${explicit}>` : explicit;
      return `  ${q(f.name)} ${ty}${f.col?.isStatic ? ' STATIC' : ''}`;
    });
    const key = cqlKey(t);
    if (key.guessed) out.push(`-- ${t.name}: no partition key in the code — the first column is used`);
    lines.push(`  PRIMARY KEY ((${key.partition.map(q).join(', ')})${key.clustering.map((c) => ', ' + q(c.name)).join('')})`);
    const withs = [key.clustering.some((c) => c.order === 'desc') ? `CLUSTERING ORDER BY (${key.clustering.map((c) => `${q(c.name)} ${c.order.toUpperCase()}`).join(', ')})` : '', t.note ? `comment = '${t.note.replace(/'/g, "''")}'` : ''].filter(Boolean);
    const table = `CREATE TABLE IF NOT EXISTS ${ks}.${q(t.name)} (\n${lines.join(',\n')}\n)${withs.length ? ` WITH ${withs.join(' AND ')}` : ''};`;
    out.push(...udts.splice(0), table);
    t.indexes.filter((ix) => !ix.pk).forEach((ix) => {
      if (ix.columns.length === 1 && ix.columns[0].name) out.push(`CREATE INDEX IF NOT EXISTS ${ix.name ? q(ix.name) + ' ' : ''}ON ${ks}.${q(t.name)} (${q(ix.columns[0].name)});`);
      else out.push(`-- ${t.name}: index (${ix.columns.map((c) => c.name ?? c.expr).join(', ')}) — Cassandra indexes one column; use a query table instead`);
    });
    for (const c of t.columns) if (c.unique && !c.pk) out.push(`-- ${t.name}.${c.name}: Cassandra has no UNIQUE — enforce it with a lookup table (LWT INSERT … IF NOT EXISTS)`);
  }
  return out;
}

/* ------------------------------------------------------------------ DynamoDB */

const ddbType = (type: string) => { const b = bsonType(type); return b === 'int' || b === 'long' || b === 'double' || b === 'decimal' ? 'N' : b === 'binData' ? 'B' : 'S'; };
export interface DdbTable {
  name: string; hash: string; range?: string;
  attributes: { name: string; type: string }[];
  gsi: { name: string; hash: string; range?: string; projection: string; include: string[] }[];
  lsi: { name: string; range: string; projection: string; include: string[] }[];
  guessed: boolean;
}
/** keys and secondary indexes of a DynamoDB table from its DBML */
export function dynamoTable(t: TableAst): DdbTable {
  const cols = t.columns.filter((c) => !c.name.includes('.'));
  const pks = (t.indexes.find((ix) => ix.pk)?.columns.map((c) => c.name!).filter(Boolean)) ?? cols.filter((c) => c.pk).map((c) => c.name);
  let hash = cols.find((c) => c.partitionKey)?.name ?? pks[0];
  let range = cols.find((c) => c.sortKey || c.clusteringKey)?.name ?? (cols.some((c) => c.partitionKey) ? undefined : pks[1]);
  let guessed = false;
  if (!hash) { hash = cols[0]?.name ?? 'pk'; guessed = true; }
  if (range === hash) range = undefined;
  const typeOf = (n: string) => ddbType(t.columns.find((c) => c.name === n)?.type ?? 'string');
  const keyAttrs = new Set([hash, ...(range ? [range] : [])]);
  const projection = (ix: IndexAst) => {
    const p = ix.props.find((x) => x.key === 'projection')?.value ?? 'ALL';
    const inc = /^include/i.test(p) ? p.replace(/^include\s*:?\s*/i, '').split(/[\s,]+/).filter(Boolean) : [];
    return { projection: inc.length ? 'INCLUDE' : p.toUpperCase().replace(/\s+/g, '_'), include: inc };
  };
  const gsi: DdbTable['gsi'] = [], lsi: DdbTable['lsi'] = [];
  t.indexes.filter((ix) => !ix.pk).forEach((ix, i) => {
    const cs = ix.columns.map((c) => c.name!).filter(Boolean);
    if (!cs.length) return;
    const name = ix.name ?? `${t.name}_${cs.join('_')}_index`.replace(/\W+/g, '_') ?? `index_${i}`;
    if (/^lsi$/i.test(ix.type ?? '')) { lsi.push({ name, range: cs[cs.length - 1], ...projection(ix) }); keyAttrs.add(cs[cs.length - 1]); }
    else { gsi.push({ name, hash: cs[0], range: cs[1], ...projection(ix) }); cs.slice(0, 2).forEach((c) => keyAttrs.add(c)); }
  });
  return { name: t.name, hash, range, attributes: [...keyAttrs].map((n) => ({ name: n, type: typeOf(n) })), gsi, lsi, guessed };
}
export const ddbJson = (d: DdbTable) => ({
  TableName: d.name,
  BillingMode: 'PAY_PER_REQUEST',
  AttributeDefinitions: d.attributes.map((a) => ({ AttributeName: a.name, AttributeType: a.type })),
  KeySchema: [{ AttributeName: d.hash, KeyType: 'HASH' }, ...(d.range ? [{ AttributeName: d.range, KeyType: 'RANGE' }] : [])],
  ...(d.gsi.length ? { GlobalSecondaryIndexes: d.gsi.map((g) => ({ IndexName: g.name, KeySchema: [{ AttributeName: g.hash, KeyType: 'HASH' }, ...(g.range ? [{ AttributeName: g.range, KeyType: 'RANGE' }] : [])], Projection: { ProjectionType: g.projection, ...(g.include.length ? { NonKeyAttributes: g.include } : {}) } })) } : {}),
  ...(d.lsi.length ? { LocalSecondaryIndexes: d.lsi.map((l) => ({ IndexName: l.name, KeySchema: [{ AttributeName: d.hash, KeyType: 'HASH' }, { AttributeName: l.range, KeyType: 'RANGE' }], Projection: { ProjectionType: l.projection, ...(l.include.length ? { NonKeyAttributes: l.include } : {}) } })) } : {})
});
/** a value as YAML (plain JSON values written as YAML) */
function yaml(v: unknown, indent = 0): string {
  const pad = '  '.repeat(indent);
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === 'object' ? `${pad}- ${yaml(x, indent + 1).trimStart()}` : `${pad}- ${scalar(x)}`)).join('\n');
  if (v && typeof v === 'object') return Object.entries(v as Record<string, unknown>).map(([k, x]) => (x && typeof x === 'object' ? `${pad}${k}:\n${yaml(x, indent + 1)}` : `${pad}${k}: ${scalar(x)}`)).join('\n');
  return pad + scalar(v);
}
const scalar = (x: unknown) => (typeof x === 'string' && (/^[\w./:-]+$/.test(x) && !/:$|^(true|false|null|yes|no|\d.*)$/i.test(x)) ? x : JSON.stringify(x));

export function toDynamoCloudFormation(ast: DbmlAst): string {
  const res: Record<string, unknown> = {};
  const notes: string[] = [];
  for (const t of ast.tables) {
    const d = dynamoTable(t);
    if (d.guessed) notes.push(`# ${t.name}: no partition key in the code — "${d.hash}" is used`);
    res[pascal(t.name) + 'Table'] = { Type: 'AWS::DynamoDB::Table', Properties: ddbJson(d) };
  }
  return ['# DynamoDB tables (CloudFormation) generated by Iso Draw Studio from DBML', ...notes, "AWSTemplateFormatVersion: '2010-09-09'", 'Description: DynamoDB tables', yaml({ Resources: res })].join('\n') + '\n';
}
export function toDynamoCli(ast: DbmlAst): string {
  const out = ['#!/bin/sh', '# DynamoDB tables (AWS CLI) generated by Iso Draw Studio from DBML', ''];
  for (const t of ast.tables) {
    const d = dynamoTable(t);
    if (d.guessed) out.push(`# ${t.name}: no partition key in the code — "${d.hash}" is used`);
    out.push(`aws dynamodb create-table --cli-input-json '${JSON.stringify(ddbJson(d), null, 2).replace(/'/g, "'\\''")}'`, '');
  }
  return out.join('\n');
}

/* ------------------------------------------------------------------ Elasticsearch */

const ES_TYPES = /^(text|keyword|constant_keyword|wildcard|long|integer|short|byte|double|float|half_float|scaled_float|unsigned_long|date|date_nanos|boolean|binary|object|nested|flattened|geo_point|geo_shape|ip|completion|search_as_you_type|dense_vector|sparse_vector|rank_feature|histogram|join|percolator|version|alias|integer_range|long_range|float_range|double_range|date_range|ip_range|match_only_text)$/;
const ES_PARAMS = new Set(['analyzer', 'search_analyzer', 'normalizer', 'format', 'index', 'doc_values', 'store', 'ignore_above', 'null_value', 'copy_to', 'scaling_factor', 'dims', 'similarity', 'coerce', 'enabled', 'dynamic', 'eager_global_ordinals', 'fielddata', 'index_options', 'norms', 'position_increment_gap', 'term_vector', 'ignore_malformed']);
export function esType(type: string, ast?: DbmlAst): string {
  const t = baseType(type).type.toLowerCase();
  if (ES_TYPES.test(t)) return t;
  if (ast && enumFor(ast, baseType(type).type)) return 'keyword';
  if (/^(varchar|char|string|uuid|objectid|citext|character varying)(\(.*\))?$/.test(t)) return 'keyword';
  if (/^(int|int4|mediumint|serial)$/.test(t)) return 'integer';
  if (/^(bigint|int8|long|bigserial)$/.test(t)) return 'long';
  if (/^(smallint|int2|tinyint)$/.test(t)) return 'short';
  if (/^(decimal|numeric|number|money)(\(.*\))?$/.test(t)) return 'double';
  if (/^(real|float4)$/.test(t)) return 'float';
  if (/^(double precision|float8)$/.test(t)) return 'double';
  if (/^bool$/.test(t)) return 'boolean';
  if (/^(timestamp|timestamptz|datetime|time)$/.test(t)) return 'date';
  if (/^(json|jsonb|document|map|struct)$/.test(t)) return 'object';
  if (/^(bytea|blob|bindata|varbinary)$/.test(t)) return 'binary';
  if (/^inet$/.test(t)) return 'ip';
  return 'keyword';
}
export function esMapping(ast: DbmlAst, t: TableAst): Record<string, unknown> {
  const node = (f: Field): Record<string, unknown> => {
    const params: Record<string, unknown> = {};
    for (const p of f.col?.props ?? []) if (ES_PARAMS.has(p.key)) params[p.key] = /^-?\d+(\.\d+)?$/.test(p.value) ? Number(p.value) : /^(true|false)$/i.test(p.value) ? p.value.toLowerCase() === 'true' : p.value;
    if (f.children.size) {
      const props: Record<string, unknown> = {};
      for (const [k, c] of f.children) props[k] = node(c);
      // an array of documents is "nested" (each element queried on its own); a document is "object"
      const declared = f.col ? baseType(f.col.type).type.toLowerCase() : '';
      return { ...(f.array || declared === 'nested' ? { type: 'nested' } : declared === 'flattened' ? { type: 'flattened' } : {}), properties: props, ...params };
    }
    const type = f.col ? esType(f.col.type, ast) : 'object';
    return { type, ...params };
  };
  const props: Record<string, unknown> = {};
  for (const [k, c] of fieldTree(t).children) props[k] = node(c);
  return { properties: props };
}
export function toElasticsearch(ast: DbmlAst): string {
  const out = ['# Elasticsearch index mappings generated by Iso Draw Studio from DBML', '# Paste into Kibana Dev Tools (or send each request with curl -XPUT -H "Content-Type: application/json")', ''];
  for (const t of ast.tables) {
    const settings: Record<string, unknown> = {};
    for (const p of t.props) if (/^(number_of_shards|number_of_replicas|refresh_interval)$/.test(p.key)) settings[p.key] = /^\d+$/.test(p.value) ? Number(p.value) : p.value;
    const body = { ...(Object.keys(settings).length ? { settings } : {}), mappings: esMapping(ast, t) };
    if (t.note) out.push(`# ${t.note.replace(/\n/g, ' ')}`);
    out.push(`PUT /${t.name}`, compactJson(body), '');
  }
  return out.join('\n');
}

/** NoSQL output for a target. */
export function toNoSql(ast: DbmlAst, target: NoSqlTarget): string {
  switch (target) {
    case 'mongodb': return toMongo(ast);
    case 'mongoose': return toMongoose(ast);
    case 'jsonschema': return toJsonSchema(ast);
    case 'cql': return toCql(ast);
    case 'dynamodb-cfn': return toDynamoCloudFormation(ast);
    case 'dynamodb-cli': return toDynamoCli(ast);
    case 'elasticsearch': return toElasticsearch(ast);
  }
}
