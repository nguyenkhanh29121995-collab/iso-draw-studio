/**
 * NoSQL schemas → DBML (a database page): MongoDB sample documents (JSON array, NDJSON, mongoexport,
 * Extended JSON, shell literals), $jsonSchema validators and JSON Schema, Mongoose models; Cassandra /
 * ScyllaDB CQL; DynamoDB table definitions (AWS CLI, describe-table, CloudFormation JSON / YAML, NoSQL
 * Workbench); Elasticsearch mappings (GET _mapping, index bodies, Kibana Dev Tools requests).
 * Documents become field paths (address.city, items[].sku); keys become [partition key] / [sort key]…
 */
import { parseYaml } from '../io/infra-import';
import { quoteField, quoteName, quoteString, quoteType } from './print';

/* ------------------------------------------------------------------ a forgiving JS / JSON reader */

export type Loose = string | number | boolean | null | undefined | Loose[] | { [k: string]: Loose } | LooseRef;
/** an identifier (String, Schema.Types.ObjectId), a call (ObjectId("…"), Date.now()) or `new X(…)` */
export interface LooseRef { $ref: string; args?: Loose[]; isNew?: boolean }
export const isRef = (v: Loose): v is LooseRef => !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as LooseRef).$ref === 'string' && Object.keys(v).every((k) => k === '$ref' || k === 'args' || k === 'isNew');
const isObj = (v: Loose): v is { [k: string]: Loose } => !!v && typeof v === 'object' && !Array.isArray(v) && !isRef(v);

/** Read a JS object / array literal (or JSON) starting at `from`: unquoted keys, ' " ` strings,
 *  comments, trailing commas, identifiers, calls and `new`. Returns the value and where it ended. */
export function readLoose(src: string, from = 0): { value: Loose; end: number } {
  let i = from;
  const ws = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (src.startsWith('/*', i)) { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
      return;
    }
  };
  const fail = (what: string): never => { throw new Error(`${what} at ${i}`); };
  const value = (): Loose => {
    ws();
    const c = src[i];
    if (c === '{') {
      i++; const o: { [k: string]: Loose } = {};
      for (;;) {
        ws();
        if (src[i] === '}') { i++; return o; }
        if (src.startsWith('...', i)) { i += 3; value(); ws(); if (src[i] === ',') i++; continue; }
        let k: string;
        if (src[i] === '"' || src[i] === "'" || src[i] === '`') k = str();
        else if (src[i] === '[') { i++; const kv = value(); ws(); if (src[i] === ']') i++; k = String(isRef(kv) ? kv.$ref : kv); }
        else { const m = /^[\w$.-]+/.exec(src.slice(i)); if (!m) fail('Expected a key'); k = m![0]; i += k.length; }
        ws();
        if (src[i] === ':') { i++; o[k] = value(); }
        else if (src[i] === '(') { o[k] = { $ref: 'function' }; skipBalanced(); ws(); if (src[i] === '{') skipBalanced(); } // method shorthand
        else o[k] = { $ref: k }; // shorthand { name }
        ws();
        if (src[i] === ',') i++;
      }
    }
    if (c === '[') {
      i++; const a: Loose[] = [];
      for (;;) { ws(); if (src[i] === ']') { i++; return a; } a.push(value()); ws(); if (src[i] === ',') i++; }
    }
    if (c === '"' || c === "'" || c === '`') return str();
    if (c === '/' && src[i + 1] !== '/' && src[i + 1] !== '*') { const m = /^\/(?:[^/\\\n]|\\.)+\/[gimsuy]*/.exec(src.slice(i)); if (m) { i += m[0].length; return { $ref: 'RegExp' }; } }
    const num = /^-?(?:0x[\da-f]+|\d+(?:\.\d+)?(?:e[-+]?\d+)?)/i.exec(src.slice(i));
    if (num) { i += num[0].length; return Number(num[0]); }
    if (src.startsWith('=>', i)) fail('Arrow');
    const id = /^(new\s+)?([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)/.exec(src.slice(i));
    if (id) {
      i += id[0].length;
      const name = id[2].replace(/\s+/g, '');
      if (name === 'true' || name === 'false') return name === 'true';
      if (name === 'null') return null;
      if (name === 'undefined') return undefined;
      ws();
      if (src[i] === '(') {
        i++; const args: Loose[] = [];
        for (;;) { ws(); if (src[i] === ')') { i++; break; } if (i >= src.length) fail('Unclosed call'); try { args.push(value()); } catch { skipTo(',)'); } ws(); if (src[i] === ',') i++; }
        ws();
        if (src.startsWith('=>', i)) { i += 2; ws(); if (src[i] === '{') skipBalanced(); else value(); return { $ref: 'function' }; }
        return { $ref: name, args, ...(id[1] ? { isNew: true } : {}) };
      }
      if (src.startsWith('=>', i)) { i += 2; ws(); if (src[i] === '{') skipBalanced(); else value(); return { $ref: 'function' }; }
      if (name === 'function' || name === 'async') { skipTo('{'); skipBalanced(); return { $ref: 'function' }; }
      return { $ref: name };
    }
    if (c === '(') { skipBalanced(); ws(); if (src.startsWith('=>', i)) { i += 2; ws(); if (src[i] === '{') skipBalanced(); else value(); } return { $ref: 'function' }; }
    return fail('Unexpected "' + (c ?? 'end') + '"');
  };
  const str = (): string => {
    const q = src[i++]; let out = '';
    while (i < src.length && src[i] !== q) { if (src[i] === '\\') { const n = src[i + 1]; out += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'u' ? String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16)) : n; i += n === 'u' ? 6 : 2; continue; } out += src[i++]; }
    i++; return out;
  };
  const skipBalanced = () => {
    const open = src[i], close = open === '(' ? ')' : open === '[' ? ']' : '}';
    let depth = 0;
    for (; i < src.length; i++) {
      const ch = src[i];
      if (ch === '"' || ch === "'" || ch === '`') { str(); i--; continue; }
      if (ch === open) depth++;
      else if (ch === close && --depth === 0) { i++; return; }
    }
  };
  const skipTo = (chars: string) => { while (i < src.length && !chars.includes(src[i])) i++; };
  const v = value();
  return { value: v, end: i };
}

/* ------------------------------------------------------------------ shared output */

interface Col { name: string; type: string; settings: string[] }
interface Tbl { schema?: string; name: string; note?: string; settings?: string[]; cols: Col[]; indexes: string[] }
function dbmlOf(kind: string, tables: Tbl[], extra: string[] = [], enums: Map<string, string[]> = new Map(), name = kind.toLowerCase()) {
  const out = [`// Imported from ${kind}`, `Project ${quoteName(name.replace(/\W+/g, '_') || 'db')} {\n  database_type: '${kind}'\n}`];
  for (const [n, vals] of enums) out.push(`Enum ${quoteName(n)} {\n${vals.map((v) => '  ' + (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(v) ? v : JSON.stringify(v))).join('\n')}\n}`);
  for (const t of tables) {
    const set = [...(t.settings ?? []), ...(t.note ? [`note: ${quoteString(t.note)}`] : [])];
    const body = t.cols.map((c) => `  ${quoteField(c.name)} ${quoteType(c.type)}${c.settings.length ? ` [${c.settings.join(', ')}]` : ''}`);
    if (t.indexes.length) body.push('', '  indexes {', ...t.indexes.map((x) => '    ' + x), '  }');
    out.push(`Table ${t.schema ? quoteName(t.schema) + '.' : ''}${quoteName(t.name)}${set.length ? ` [${set.join(', ')}]` : ''} {\n${body.join('\n')}\n}`);
  }
  out.push(...extra);
  return out.join('\n\n') + '\n';
}
const singular = (s: string) => (/ies$/i.test(s) ? s.slice(0, -3) + 'y' : /(ss|us|x|ch|sh)es$/i.test(s) ? s.slice(0, -2) : /[^s]s$/i.test(s) ? s.slice(0, -1) : s);
const plural = (s: string) => (/[^aeiou]y$/i.test(s) ? s.slice(0, -1) + 'ies' : /(s|x|ch|sh)$/i.test(s) ? s + 'es' : s + 's');

/* ------------------------------------------------------------------ MongoDB: sample documents */

/** a value's BSON-ish type (Extended JSON wrappers and shell calls understood) */
function typeOfValue(v: Loose, key: string): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return Number.isInteger(v) ? (Math.abs(v) > 2147483647 ? 'long' : 'int') : 'double';
  if (typeof v === 'string') {
    if (/^[0-9a-f]{24}$/i.test(v) && /(^_id$|id$|Id$|_ids?$|Ids$)/.test(key)) return 'objectId';
    if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(v)) return 'date';
    return 'string';
  }
  if (isRef(v)) {
    const n = v.$ref.replace(/^.*\./, '');
    return n === 'ObjectId' || n === 'ObjectID' ? 'objectId' : /^(ISODate|Date|Timestamp)$/.test(n) ? 'date' : n === 'NumberLong' || n === 'Long' ? 'long' : n === 'NumberInt' || n === 'Int32' ? 'int'
      : n === 'NumberDecimal' || n === 'Decimal128' ? 'decimal' : n === 'BinData' || n === 'UUID' ? (n === 'UUID' ? 'uuid' : 'binData') : 'string';
  }
  if (Array.isArray(v)) return 'array';
  const o = v as { [k: string]: Loose };
  if ('$oid' in o) return 'objectId';
  if ('$date' in o) return 'date';
  if ('$numberLong' in o) return 'long';
  if ('$numberInt' in o) return 'int';
  if ('$numberDouble' in o) return 'double';
  if ('$numberDecimal' in o) return 'decimal';
  if ('$binary' in o) return 'binData';
  if ('$timestamp' in o) return 'timestamp';
  if ('$regularExpression' in o || '$regex' in o) return 'regex';
  return 'object';
}
const isDoc = (v: Loose) => isObj(v) && typeOfValue(v, '') === 'object';

interface Stat { types: Map<string, number>; present: number; order: number }
/** the fields of a collection, inferred from its documents */
function inferCollection(docs: Loose[]): Col[] {
  const stats = new Map<string, Stat>(), seen = new Map<string, number>();
  let order = 0;
  const note = (path: string, type: string) => {
    let s = stats.get(path);
    if (!s) stats.set(path, s = { types: new Map(), present: 0, order: order++ });
    s.present++; s.types.set(type, (s.types.get(type) ?? 0) + 1);
  };
  const walk = (doc: { [k: string]: Loose }, prefix: string, depth: number) => {
    seen.set(prefix, (seen.get(prefix) ?? 0) + 1);
    for (const [k, v] of Object.entries(doc)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (Array.isArray(v)) {
        const docsIn = v.filter(isDoc) as { [k: string]: Loose }[];
        if (v.length && docsIn.length === v.length && depth < 6) { note(path, 'object[]'); for (const d of docsIn) walk(d, path + '[]', depth + 1); }
        else { const inner = v.filter((x) => x !== null && x !== undefined).map((x) => typeOfValue(x, singular(k))); note(path, inner.length ? merge(inner) + '[]' : 'array'); }
      } else if (isDoc(v) && depth < 6) { note(path, 'object'); walk(v as { [k: string]: Loose }, path, depth + 1); }
      else note(path, typeOfValue(v, k));
    }
  };
  for (const d of docs) if (isObj(d)) walk(d, '', 0);
  const cols: Col[] = [];
  // a field right under its parent, in the order they first appear: the rank of each ancestor in turn
  const rank = (path: string): number[] => { const parts = path.split('.'); return parts.map((_, i) => { const p = parts.slice(0, i + 1).join('.'); return p === '_id' ? -1 : stats.get(p)?.order ?? stats.get(p.replace(/\[\]$/, ''))?.order ?? 0; }); };
  const cmp = (a: number[], b: number[]) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; };
  for (const [path, s] of [...stats].sort((a, b) => cmp(rank(a[0]), rank(b[0])))) {
    // an empty array says nothing about its elements
    if ([...s.types.keys()].some((t) => t.endsWith('[]'))) s.types.delete('array');
    const types = [...s.types].filter(([t]) => t !== 'null');
    const type = types.length ? merge(types.flatMap(([t, n]) => Array(n).fill(t))) : 'string';
    const parent = path.includes('.') ? path.slice(0, path.lastIndexOf('.')) : '';
    const parents = seen.get(parent) ?? 0;
    const settings: string[] = [];
    if (path === '_id') settings.push('pk');
    else if (s.present >= parents && !s.types.has('null')) settings.push('not null');
    if (types.length > 1) settings.push(`note: ${quoteString('mixed: ' + types.map(([t]) => t).join(' | '))}`);
    cols.push({ name: path, type, settings });
  }
  return cols;
}
/** the type most values have (int + double → double, int + long → long) */
function merge(types: string[]): string {
  const set = new Set(types);
  if (set.size === 1) return types[0];
  if ([...set].every((t) => /^(int|long|double|decimal)$/.test(t))) return set.has('decimal') ? 'decimal' : set.has('double') ? 'double' : 'long';
  const count = new Map<string, number>(); for (const t of types) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0][0];
}
/** relationships the field names suggest: customer_id / customerId (ObjectId) → customers._id */
function guessRefs(tables: Tbl[]): string[] {
  const refs: string[] = [];
  const byName = new Map(tables.map((t) => [t.name.toLowerCase(), t.name]));
  for (const t of tables) for (const c of t.cols) {
    if (!/^objectId(\[\])?$/.test(c.type) || c.name === '_id') continue;
    const leaf = c.name.split('.').pop()!.replace(/\[\]$/, '');
    const base = leaf.replace(/(_ids?|Ids?)$/, '');
    if (!base || base === leaf) continue;
    const target = [base, plural(base), plural(singular(base)), base + 's'].map((x) => byName.get(x.toLowerCase())).find(Boolean);
    if (target && target !== t.name || target === t.name && base !== t.name) refs.push(`Ref: ${quoteName(t.name)}.${quoteName(c.name)} > ${quoteName(target!)}._id`);
  }
  return refs;
}

/** sample documents: an array, one document, { collection: [docs] }, NDJSON / mongoexport lines */
export function mongoDocsToDbml(text: string, name = 'documents'): string {
  let value: Loose;
  try { value = readLoose(text.trim()).value; } catch { value = undefined; }
  let collections = new Map<string, Loose[]>();
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (value === undefined || (lines.length > 1 && lines.every((l) => l.startsWith('{')) && !Array.isArray(value) && lines.length > 1 && /^\{[\s\S]*\}$/.test(lines[0]))) {
    collections.set(name, lines.map((l) => { try { return readLoose(l).value; } catch { return null; } }).filter(isObj));
  } else if (Array.isArray(value)) collections.set(name, value);
  else if (isObj(value)) {
    const entries = Object.entries(value);
    if (entries.length && entries.every(([, v]) => Array.isArray(v) && v.length && v.every(isDoc))) collections = new Map(entries as [string, Loose[]][]);
    else collections.set(name, [value]);
  }
  const tables: Tbl[] = [...collections].map(([n, docs]) => ({ name: n, cols: inferCollection(docs), indexes: [], note: `${docs.length} sample document(s)` }));
  if (!tables.some((t) => t.cols.length)) throw new Error('No documents found.');
  return dbmlOf('MongoDB', tables, guessRefs(tables));
}

/* ------------------------------------------------------------------ MongoDB / JSON Schema */

/** collections described by $jsonSchema validators (JSON, or a mongosh createCollection script) or JSON Schema */
export function mongoSchemaToDbml(text: string, name = 'collection'): string {
  const schemas: [string, { [k: string]: Loose }][] = [];
  const enums = new Map<string, string[]>();
  // mongosh: db.createCollection("x", { validator: { $jsonSchema: … } }) / collMod
  for (const m of text.matchAll(/(?:createCollection|collMod)\s*\(?\s*:?\s*["'`]([\w.-]+)["'`]\s*,?/g)) {
    const at = text.indexOf('$jsonSchema', m.index!);
    if (at < 0) continue;
    const brace = text.indexOf('{', at);
    try { const v = readLoose(text, brace).value; if (isObj(v)) schemas.push([m[1], v]); } catch { /* skip */ }
  }
  if (!schemas.length) {
    const v = readLoose(text.trim()).value;
    const root = isObj(v) ? v : {};
    const js = (isObj(root.validator) && isObj(root.validator.$jsonSchema) ? root.validator.$jsonSchema : isObj(root.$jsonSchema) ? root.$jsonSchema : root) as { [k: string]: Loose };
    const defs = (isObj(js.$defs) ? js.$defs : isObj(js.definitions) ? js.definitions : undefined) as { [k: string]: Loose } | undefined;
    if (defs && !js.properties) for (const [k, d] of Object.entries(defs)) { if (isObj(d)) schemas.push([k, d]); }
    else schemas.push([typeof js.title === 'string' && /^[\w-]+$/.test(js.title) ? js.title : name, js]);
  }
  const allDefs = (() => { try { const v = readLoose(text.trim()).value; return isObj(v) ? ((isObj(v.$defs) ? v.$defs : isObj(v.definitions) ? v.definitions : {}) as { [k: string]: Loose }) : {}; } catch { return {}; } })();
  const tables: Tbl[] = schemas.map(([coll, s]) => {
    const cols: Col[] = [];
    const walk = (node: { [k: string]: Loose }, prefix: string, req: string[], depth: number) => {
      const props = isObj(node.properties) ? node.properties : {};
      for (const [k, raw] of Object.entries(props)) {
        let p = isObj(raw) ? raw : {};
        if (typeof p.$ref === 'string') { const d = allDefs[p.$ref.split('/').pop()!]; if (isObj(d)) p = { ...d, ...p }; }
        const path = prefix ? `${prefix}.${k}` : k;
        const settings: string[] = [];
        if (path === '_id') settings.push('pk'); else if (req.includes(k)) settings.push('not null');
        if (typeof p.description === 'string') settings.push(`note: ${quoteString(p.description)}`);
        const t = typeName(p);
        if (Array.isArray(p.enum) && p.enum.every((x) => typeof x === 'string')) {
          const en = `${coll}_${path.replace(/\W+/g, '_')}`; enums.set(en, p.enum as string[]);
          cols.push({ name: path, type: en, settings });
          continue;
        }
        if (t === 'array') {
          const items = isObj(p.items) ? p.items : {};
          if (isObj(items.properties) && depth < 6) { cols.push({ name: path, type: 'object[]', settings }); walk(items, path + '[]', Array.isArray(items.required) ? (items.required as string[]) : [], depth + 1); }
          else cols.push({ name: path, type: typeName(items) === 'array' ? 'array' : typeName(items) + '[]', settings });
          continue;
        }
        cols.push({ name: path, type: t, settings });
        if (t === 'object' && isObj(p.properties) && depth < 6) walk(p, path, Array.isArray(p.required) ? (p.required as string[]) : [], depth + 1);
      }
    };
    walk(s, '', Array.isArray(s.required) ? (s.required as string[]) : [], 0);
    return { name: coll, cols, indexes: [], note: typeof s.description === 'string' ? s.description : typeof s.title === 'string' && s.title !== coll ? s.title : undefined };
  });
  if (!tables.some((t) => t.cols.length)) throw new Error('No properties found in the schema.');
  return dbmlOf('MongoDB', tables, guessRefs(tables), enums);
}
function typeName(p: { [k: string]: Loose }): string {
  const bt = Array.isArray(p.bsonType) ? (p.bsonType as Loose[]).find((x) => x !== 'null') : p.bsonType;
  if (typeof bt === 'string') return bt === 'objectId' ? 'objectId' : bt;
  const ty = Array.isArray(p.type) ? (p.type as Loose[]).find((x) => x !== 'null') : p.type;
  if (ty === 'integer') return 'int';
  if (ty === 'number') return 'double';
  if (ty === 'boolean') return 'bool';
  if (ty === 'string') return p.format === 'date-time' || p.format === 'date' ? 'date' : typeof p.pattern === 'string' && /24/.test(p.pattern) && /a-f/i.test(p.pattern) ? 'objectId' : p.format === 'uuid' ? 'uuid' : 'string';
  if (ty === 'array' || isObj(p.items)) return 'array';
  if (ty === 'object' || isObj(p.properties)) return 'object';
  return 'string';
}

/* ------------------------------------------------------------------ Mongoose */

const MONGOOSE_TYPES: Record<string, string> = { String: 'string', Number: 'double', Boolean: 'bool', Date: 'date', Buffer: 'binData', ObjectId: 'objectId', Mixed: 'object', Map: 'object', Decimal128: 'decimal', BigInt: 'long', UUID: 'uuid', Array: 'array', Int32: 'int', Double: 'double', Object: 'object' };

export function mongooseToDbml(text: string): string {
  const schemas = new Map<string, { fields: { [k: string]: Loose }; options: { [k: string]: Loose } }>();
  let anon = 0;
  for (const m of text.matchAll(/(?:(?:const|let|var)\s+([\w$]+)\s*=\s*)?new\s+(?:mongoose\s*\.\s*)?Schema\s*(?:<[^>(]*>)?\s*\(/g)) {
    try {
      const args = readLoose(text, m.index! + m[0].lastIndexOf('new')).value;
      if (!isRef(args) || !args.args?.length || !isObj(args.args[0])) continue;
      schemas.set(m[1] ?? `schema${++anon}`, { fields: args.args[0], options: isObj(args.args[1]) ? args.args[1] : {} });
    } catch { /* skip what does not read */ }
  }
  if (!schemas.size) throw new Error('No Mongoose schema (new Schema({ … })) found.');
  // models: model('User', userSchema[, 'collection'])
  const models: { model: string; schema: string; coll?: string }[] = [];
  for (const m of text.matchAll(/model\s*(?:<[^>(]*>)?\s*\(\s*["'`]([\w$]+)["'`]\s*,\s*([\w$]+)(?:\s*,\s*["'`]([\w.-]+)["'`])?/g)) models.push({ model: m[1], schema: m[2], coll: m[3] });
  const collOf = (model: string) => { const md = models.find((x) => x.model === model); const sc = md ? schemas.get(md.schema) : undefined; return md?.coll ?? (typeof sc?.options.collection === 'string' ? sc.options.collection : plural(model.toLowerCase())); };
  const used = new Set(models.map((m) => m.schema));
  const roots = models.filter((m) => schemas.has(m.schema)).map((m) => ({ name: collOf(m.model), schema: m.schema }));
  // schemas without a model and not embedded anywhere: their own collections
  for (const [k] of schemas) if (!used.has(k) && !new RegExp(`\\b${k}\\b`).test(text.replace(new RegExp(`(?:const|let|var)\\s+${k}\\s*=`), ''))) roots.push({ name: plural(k.replace(/schema$/i, '').toLowerCase() || k), schema: k });
  const enums = new Map<string, string[]>();
  const refs: string[] = [];
  const tables: Tbl[] = roots.map(({ name, schema }) => {
    const sc = schemas.get(schema)!;
    const cols: Col[] = [];
    if (sc.options._id !== false && !('_id' in sc.fields)) cols.push({ name: '_id', type: 'objectId', settings: ['pk'] });
    const typeOf = (v: Loose): string | undefined => (isRef(v) ? MONGOOSE_TYPES[v.$ref.replace(/^.*\./, '')] : typeof v === 'string' ? MONGOOSE_TYPES[v] ?? v.toLowerCase() : undefined);
    const field = (path: string, v: Loose, depth: number): void => {
      if (depth > 6) return;
      // [X] — an array of X
      if (Array.isArray(v)) {
        const inner = v[0];
        if (inner === undefined) { cols.push({ name: path, type: 'array', settings: [] }); return; }
        const sub = embedded(inner);
        if (sub) { cols.push({ name: path, type: 'object[]', settings: [] }); for (const [k, x] of Object.entries(sub)) field(`${path}[].${k}`, x, depth + 1); return; }
        const t = isObj(inner) ? typeOf(inner.type) : typeOf(inner);
        cols.push({ name: path, type: (t ?? 'string') + '[]', settings: [] });
        if (isObj(inner) && typeof inner.ref === 'string') refs.push(`Ref: ${quoteName(name)}.${quoteName(path)} > ${quoteName(collOf(inner.ref))}._id`);
        return;
      }
      const sub = embedded(v);
      if (sub) { cols.push({ name: path, type: 'object', settings: [] }); for (const [k, x] of Object.entries(sub)) field(`${path}.${k}`, x, depth + 1); return; }
      const o = isObj(v) ? v : { type: v };
      if (Array.isArray(o.type)) { field(path, o.type, depth); return; }
      const settings: string[] = [];
      if (path === '_id') settings.push('pk');
      const req = Array.isArray(o.required) ? o.required[0] : o.required;
      if (req === true) settings.push('not null');
      if (o.unique === true) settings.push('unique');
      let type = typeOf(o.type) ?? 'string';
      const en = Array.isArray(o.enum) ? o.enum : isObj(o.enum) && Array.isArray(o.enum.values) ? o.enum.values : undefined;
      if (en && en.every((x) => typeof x === 'string')) { const n = `${name}_${path.replace(/\W+/g, '_')}`; enums.set(n, en as string[]); type = n; }
      if (o.default !== undefined) {
        const d = o.default;
        if (isRef(d) && /now/i.test(d.$ref)) settings.push('default: `now()`');
        else if (typeof d === 'string') settings.push(`default: ${quoteString(d)}`);
        else if (typeof d === 'number' || typeof d === 'boolean') settings.push(`default: ${d}`);
      }
      if (typeof o.ref === 'string') refs.push(`Ref: ${quoteName(name)}.${quoteField(path).includes('"') ? quoteName(path) : quoteName(path)} > ${quoteName(collOf(o.ref))}._id`);
      cols.push({ name: path, type, settings });
    };
    /** a nested document: an object with no `type`, `new Schema({…})`, or another schema's name */
    const embedded = (v: Loose): { [k: string]: Loose } | undefined => {
      if (isRef(v)) { if (v.isNew && v.args && isObj(v.args[0])) return v.args[0]; const s2 = schemas.get(v.$ref); return s2?.fields; }
      if (isObj(v) && !('type' in v && !isObj(v.type))) return Object.keys(v).length ? v : undefined;
      return undefined;
    };
    for (const [k, v] of Object.entries(sc.fields)) field(k, v, 0);
    if (sc.options.timestamps === true || isObj(sc.options.timestamps)) for (const k of ['createdAt', 'updatedAt']) if (!cols.some((c) => c.name === k)) cols.push({ name: k, type: 'date', settings: ['not null'] });
    // schema.index({ a: 1, b: -1 }, { unique: true })
    const indexes: string[] = [];
    for (const m of text.matchAll(new RegExp(`\\b${schema}\\s*\\.\\s*index\\s*\\(`, 'g'))) {
      try {
        const call = readLoose(text, m.index! + m[0].indexOf(schema)).value;
        const args = isRef(call) ? call.args ?? [] : [];
        if (!isObj(args[0])) continue;
        const keys = Object.entries(args[0]).map(([k, d]) => `${quoteField(k)}${d === -1 ? ' [desc]' : ''}`);
        const o = isObj(args[1]) ? args[1] : {};
        const set = [o.unique === true ? 'unique' : '', typeof o.name === 'string' ? `name: ${quoteString(o.name)}` : '', Object.values(args[0]).includes('text') ? 'type: text' : '', typeof o.expires === 'number' ? `expireAfterSeconds: ${o.expires}` : ''].filter(Boolean);
        indexes.push(`(${keys.join(', ')})${set.length ? ` [${set.join(', ')}]` : ''}`);
      } catch { /* skip */ }
    }
    return { name, cols, indexes };
  });
  return dbmlOf('MongoDB', tables, refs, enums);
}

/* ------------------------------------------------------------------ Cassandra / ScyllaDB (CQL) */

/** split on commas outside (), <> and quotes */
function splitCql(s: string): string[] {
  const out: string[] = []; let depth = 0, cur = '', q = '';
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = ''; continue; }
    if (ch === "'" || ch === '"') { q = ch; cur += ch; continue; }
    if (ch === '(' || ch === '<') depth++;
    if (ch === ')' || ch === '>') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
const cqlName = (s: string) => s.trim().replace(/^"(.*)"$/, '$1');
const cqlParts = (s: string) => s.split('.').map(cqlName);

export function cqlToDbml(text: string): string {
  const src = text.replace(/--[^\n]*|\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const statements = src.split(';').map((x) => x.trim()).filter(Boolean);
  let keyspace: string | undefined;
  const udts = new Map<string, [string, string][]>();
  const tables: Tbl[] = [];
  const notes: string[] = [];
  const body = (st: string) => { const a = st.indexOf('('); let depth = 0; for (let i = a; i < st.length; i++) { if (st[i] === '(') depth++; else if (st[i] === ')' && --depth === 0) return { inner: st.slice(a + 1, i), rest: st.slice(i + 1) }; } return { inner: st.slice(a + 1), rest: '' }; };
  for (const st of statements) {
    let m: RegExpExecArray | null;
    if ((m = /^use\s+("?[\w]+"?)$/i.exec(st))) { keyspace = cqlName(m[1]); continue; }
    if ((m = /^create\s+keyspace\s+(?:if\s+not\s+exists\s+)?("?[\w]+"?)/i.exec(st))) { keyspace ??= cqlName(m[1]); continue; }
    if ((m = /^create\s+type\s+(?:if\s+not\s+exists\s+)?([\w."]+)\s*\(/i.exec(st))) {
      udts.set(cqlParts(m[1]).pop()!.toLowerCase(), splitCql(body(st).inner).map((f): [string, string] => { const p = /^("[^"]+"|\w+)\s+(.+)$/.exec(f.trim()); return p ? [cqlName(p[1]), p[2].trim()] : ['', '']; }).filter((x) => x[0]));
      continue;
    }
    if ((m = /^create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)\s*\(/i.exec(st))) {
      const parts = cqlParts(m[1]);
      const name = parts.pop()!, ks = parts.pop() ?? keyspace;
      const { inner, rest } = body(st);
      const t: Tbl = { schema: ks, name, cols: [], indexes: [] };
      let partition: string[] = [], clustering: string[] = [];
      for (const def of splitCql(inner)) {
        const pk = /^primary\s+key\s*\(([\s\S]*)\)$/i.exec(def);
        if (pk) {
          const items = splitCql(pk[1]);
          const first = items.shift() ?? '';
          partition = first.startsWith('(') ? splitCql(first.slice(1, -1)).map(cqlName) : [cqlName(first)];
          clustering = items.map(cqlName);
          continue;
        }
        const c = /^("[^"]+"|\w+)\s+(.+?)(\s+static)?(\s+primary\s+key)?$/i.exec(def.trim());
        if (!c) continue;
        const col: Col = { name: cqlName(c[1]), type: c[2].trim().replace(/\s+/g, ' '), settings: [] };
        if (c[3]) col.settings.push('static');
        if (c[4]) partition = [col.name];
        t.cols.push(col);
        // a user-defined type: its fields as the column's children. A type named the way the export
        // names them (table_path) is just a document: `object` / `object[]`, so the model reads back as written.
        const expand = (owner: Col, path: string, depth: number) => {
          const u = /^(?:frozen<\s*)?([\w."]+)\s*>?$/i.exec(owner.type), l = /^(?:list|set)<\s*(?:frozen<\s*)?([\w."]+)\s*>?\s*>$/i.exec(owner.type);
          const udtName = cqlParts((l ?? u)?.[1] ?? '').pop()?.toLowerCase() ?? '';
          const udt = udts.get(udtName);
          if (!udt || depth > 5) return;
          if (udtName === [name, ...path.split('.').map((x) => x.replace(/\[\]$/, ''))].join('_').toLowerCase().replace(/\W+/g, '_')) owner.type = l ? 'object[]' : 'object';
          for (const [f, ft] of udt) { const child: Col = { name: `${path}${l ? '[]' : ''}.${f}`, type: ft, settings: [] }; t.cols.push(child); expand(child, child.name, depth + 1); }
        };
        expand(col, col.name, 0);
      }
      const order = new Map<string, string>();
      const co = /clustering\s+order\s+by\s*\(([^)]*)\)/i.exec(rest);
      if (co) for (const x of splitCql(co[1])) { const p = /^("[^"]+"|\w+)\s+(asc|desc)$/i.exec(x.trim()); if (p) order.set(cqlName(p[1]), p[2].toLowerCase()); }
      for (const col of t.cols) {
        if (partition.includes(col.name)) col.settings.unshift('partition key');
        else if (clustering.includes(col.name)) col.settings.unshift(order.get(col.name) === 'desc' ? 'clustering key: desc' : 'clustering key');
      }
      const cm = /comment\s*=\s*'((?:[^']|'')*)'/i.exec(rest); if (cm) t.note = cm[1].replace(/''/g, "'");
      tables.push(t);
      continue;
    }
    if ((m = /^create\s+(?:custom\s+)?index\s+(?:if\s+not\s+exists\s+)?(?:("?\w+"?)\s+)?on\s+([\w."]+)\s*\(\s*(?:(?:keys|values|entries|full)\s*\()?\s*("?\w+"?)/i.exec(st))) {
      const t = tables.find((x) => x.name === cqlParts(m![2]).pop()); if (!t) continue;
      t.indexes.push(`(${quoteName(cqlName(m[3]))})${m[1] ? ` [name: ${quoteString(cqlName(m[1]))}]` : ''}`);
      continue;
    }
    if (/^create\s+materialized\s+view/i.test(st)) notes.push(`// materialized view: ${st.replace(/\s+/g, ' ').slice(0, 120)}…`);
  }
  if (!tables.length) throw new Error('No CREATE TABLE statements found.');
  return dbmlOf('Cassandra', tables, notes, undefined, keyspace ?? 'cassandra');
}

/* ------------------------------------------------------------------ DynamoDB */

const DDB_TYPES: Record<string, string> = { S: 'string', N: 'number', B: 'binary', BOOL: 'bool', M: 'object', L: 'array', SS: 'string[]', NS: 'number[]', BS: 'binary[]', NULL: 'null' };
export function dynamoToDbml(text: string): string {
  let root: unknown;
  try { root = JSON.parse(text); } catch { root = parseYaml(text); }
  const defs: { [k: string]: unknown }[] = [];
  const visit = (v: unknown, logical?: string) => {
    if (Array.isArray(v)) { v.forEach((x) => visit(x)); return; }
    if (!v || typeof v !== 'object') return;
    const o = v as { [k: string]: unknown };
    if (o.Table && typeof o.Table === 'object') { visit(o.Table); return; }
    if (Array.isArray(o.DataModel)) { visit(o.DataModel); return; }
    if (o.Resources && typeof o.Resources === 'object') {
      for (const [k, r] of Object.entries(o.Resources as Record<string, { Type?: string; Properties?: Record<string, unknown> }>)) if (r && /^AWS::DynamoDB::(Global)?Table$/.test(String(r.Type)) && r.Properties) visit(r.Properties, k);
      return;
    }
    if (o.KeySchema || o.KeyAttributes) defs.push({ ...o, TableName: o.TableName ?? logical ?? 'table' });
  };
  visit(root);
  if (!defs.length) throw new Error('No DynamoDB table definitions found.');
  const tables: Tbl[] = defs.map((d) => {
    const attrType = new Map<string, string>();
    for (const a of (d.AttributeDefinitions as { AttributeName: string; AttributeType: string }[] | undefined) ?? []) attrType.set(a.AttributeName, DDB_TYPES[a.AttributeType] ?? 'string');
    let hash: string | undefined, range: string | undefined;
    for (const k of (d.KeySchema as { AttributeName: string; KeyType: string }[] | undefined) ?? []) { if (k.KeyType === 'HASH') hash = k.AttributeName; else range = k.AttributeName; }
    // NoSQL Workbench: KeyAttributes / NonKeyAttributes
    const ka = d.KeyAttributes as { PartitionKey?: { AttributeName: string; AttributeType: string }; SortKey?: { AttributeName: string; AttributeType: string } } | undefined;
    if (ka?.PartitionKey) { hash = ka.PartitionKey.AttributeName; attrType.set(hash, DDB_TYPES[ka.PartitionKey.AttributeType] ?? 'string'); }
    if (ka?.SortKey) { range = ka.SortKey.AttributeName; attrType.set(range, DDB_TYPES[ka.SortKey.AttributeType] ?? 'string'); }
    for (const a of (d.NonKeyAttributes as { AttributeName: string; AttributeType: string }[] | undefined) ?? []) if (!attrType.has(a.AttributeName)) attrType.set(a.AttributeName, DDB_TYPES[a.AttributeType] ?? 'string');
    const cols: Col[] = [];
    if (hash) cols.push({ name: hash, type: attrType.get(hash) ?? 'string', settings: ['partition key'] });
    if (range) cols.push({ name: range, type: attrType.get(range) ?? 'string', settings: ['sort key'] });
    for (const [n, ty] of attrType) if (n !== hash && n !== range) cols.push({ name: n, type: ty, settings: [] });
    const indexes: string[] = [];
    const keys = (ix: { KeySchema?: { AttributeName: string; KeyType: string }[]; KeyAttributes?: { PartitionKey?: { AttributeName: string }; SortKey?: { AttributeName: string } } }) =>
      ix.KeySchema ? [...ix.KeySchema].sort((a) => (a.KeyType === 'HASH' ? -1 : 1)).map((k) => k.AttributeName) : [ix.KeyAttributes?.PartitionKey?.AttributeName, ix.KeyAttributes?.SortKey?.AttributeName].filter((x): x is string => !!x);
    const proj = (ix: { Projection?: { ProjectionType?: string; NonKeyAttributes?: string[] } }) => { const p = ix.Projection?.ProjectionType ?? 'ALL'; return p === 'INCLUDE' && ix.Projection?.NonKeyAttributes?.length ? `INCLUDE ${ix.Projection.NonKeyAttributes.join(' ')}` : p; };
    for (const g of (d.GlobalSecondaryIndexes as Record<string, never>[] | undefined) ?? []) indexes.push(`(${keys(g).map(quoteName).join(', ')}) [name: ${quoteString(String((g as { IndexName?: string }).IndexName ?? 'gsi'))}, type: gsi, projection: ${quoteString(proj(g))}]`);
    for (const l of (d.LocalSecondaryIndexes as Record<string, never>[] | undefined) ?? []) { const k = keys(l); indexes.push(`(${quoteName(k[k.length - 1])}) [name: ${quoteString(String((l as { IndexName?: string }).IndexName ?? 'lsi'))}, type: lsi, projection: ${quoteString(proj(l))}]`); }
    const settings: string[] = [];
    const billing = (d.BillingModeSummary as { BillingMode?: string } | undefined)?.BillingMode ?? d.BillingMode;
    if (typeof billing === 'string') settings.push(`billing_mode: ${quoteString(billing)}`);
    if (d.TimeToLiveSpecification && typeof d.TimeToLiveSpecification === 'object') { const ttl = (d.TimeToLiveSpecification as { AttributeName?: string }).AttributeName; if (ttl) settings.push(`ttl_attribute: ${quoteString(ttl)}`); }
    return { name: String(d.TableName), cols, indexes, settings };
  });
  return dbmlOf('DynamoDB', tables);
}

/* ------------------------------------------------------------------ Elasticsearch */

const ES_PARAMS = new Set(['analyzer', 'search_analyzer', 'normalizer', 'format', 'index', 'doc_values', 'store', 'ignore_above', 'null_value', 'copy_to', 'scaling_factor', 'dims', 'similarity', 'coerce', 'enabled', 'dynamic', 'index_options', 'norms']);
export function esToDbml(text: string, name = 'index'): string {
  // Kibana Dev Tools: "PUT /index" lines, each followed by its JSON body
  const requests: [string, unknown][] = [];
  const re = /^\s*(?:PUT|POST)\s+\/?([\w.*-]+)(?:\/_mapping)?\S*\s*$/gim;
  const heads = [...text.matchAll(re)];
  if (heads.length) {
    heads.forEach((h, i) => {
      const start = h.index! + h[0].length, end = heads[i + 1]?.index ?? text.length;
      try { requests.push([h[1], JSON.parse(text.slice(start, end).trim() || '{}')]); } catch { try { requests.push([h[1], readLoose(text.slice(start, end)).value]); } catch { /* skip */ } }
    });
  } else {
    const v = JSON.parse(text) as Record<string, unknown>;
    if (v.mappings || v.properties) requests.push([name, v]);
    else for (const [k, x] of Object.entries(v)) if (x && typeof x === 'object') requests.push([k, x]);
  }
  const tables: Tbl[] = [];
  for (const [index, body] of requests) {
    const b = (body ?? {}) as Record<string, unknown>;
    let mappings = (b.mappings ?? b) as Record<string, unknown>;
    if (!mappings.properties) { const inner = Object.values(mappings).find((x) => x && typeof x === 'object' && (x as Record<string, unknown>).properties); if (inner) mappings = inner as Record<string, unknown>; } // pre-7 types (_doc)
    const props = mappings.properties as Record<string, Record<string, unknown>> | undefined;
    if (!props) continue;
    const cols: Col[] = [];
    const walk = (ps: Record<string, Record<string, unknown>>, prefix: string, depth: number) => {
      for (const [k, p] of Object.entries(ps)) {
        if (!p || typeof p !== 'object') continue;
        const path = prefix ? `${prefix}.${k}` : k;
        const settings: string[] = [];
        for (const [pk, pv] of Object.entries(p)) if (ES_PARAMS.has(pk) && (typeof pv !== 'object' || pv === null)) settings.push(`${pk}: ${typeof pv === 'number' || typeof pv === 'boolean' ? pv : quoteString(String(pv))}`);
        if (p.fields && typeof p.fields === 'object') settings.push(`note: ${quoteString('multi-fields: ' + Object.entries(p.fields as Record<string, { type?: string }>).map(([f, d]) => `${f} (${d.type ?? '?'})`).join(', '))}`);
        if (p.properties && typeof p.properties === 'object') {
          const nested = p.type === 'nested';
          cols.push({ name: path, type: nested ? 'nested' : 'object', settings });
          if (depth < 6) walk(p.properties as Record<string, Record<string, unknown>>, nested ? path + '[]' : path, depth + 1);
          continue;
        }
        cols.push({ name: path, type: String(p.type ?? 'object'), settings });
      }
    };
    walk(props, '', 0);
    const st = (b.settings ?? {}) as Record<string, unknown>;
    const ix = (st.index ?? st) as Record<string, unknown>;
    const tset = ['number_of_shards', 'number_of_replicas', 'refresh_interval'].filter((k) => ix[k] !== undefined).map((k) => `${k}: ${/^\d+$/.test(String(ix[k])) ? ix[k] : quoteString(String(ix[k]))}`);
    tables.push({ name: index, cols, indexes: [], settings: tset });
  }
  if (!tables.length) throw new Error('No Elasticsearch mappings found.');
  return dbmlOf('Elasticsearch', tables);
}

export type NoSqlImport = 'mongo-docs' | 'mongo-schema' | 'mongoose' | 'cql' | 'dynamodb' | 'elasticsearch';
export function nosqlToDbml(text: string, kind: NoSqlImport, name?: string): string {
  switch (kind) {
    case 'mongo-docs': return mongoDocsToDbml(text, name);
    case 'mongo-schema': return mongoSchemaToDbml(text, name);
    case 'mongoose': return mongooseToDbml(text);
    case 'cql': return cqlToDbml(text);
    case 'dynamodb': return dynamoToDbml(text);
    case 'elasticsearch': return esToDbml(text, name);
  }
}
