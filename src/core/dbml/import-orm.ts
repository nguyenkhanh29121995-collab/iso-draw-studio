/**
 * Schemas from application code → DBML: a Prisma schema (schema.prisma) or a Rails schema.rb.
 * Tables, columns (types, null, defaults, keys, unique, @map / comments), indexes, enums and the
 * relationships the ORM declares. Best effort: what DBML cannot say is left out.
 */
import { quoteName, quoteString, quoteType } from './print';

const line = (name: string, type: string, settings: string[]) => `  ${quoteName(name)} ${quoteType(type)}${settings.length ? ` [${settings.join(', ')}]` : ''}`;

/* ------------------------------------------------------------------ Prisma */

const PRISMA_TYPES: Record<string, string> = { Int: 'integer', BigInt: 'bigint', String: 'varchar', Boolean: 'boolean', DateTime: 'timestamp', Float: 'float', Decimal: 'decimal', Json: 'json', Bytes: 'bytea' };

/** the argument list of an attribute: @relation(fields: [a], references: [b], onDelete: Cascade) */
function attrArgs(s: string): string { let depth = 0, i = 0; for (; i < s.length; i++) { if (s[i] === '(') depth++; else if (s[i] === ')' && --depth === 0) break; } return s.slice(1, i); }
function attrs(rest: string): { name: string; args: string }[] {
  const out: { name: string; args: string }[] = [];
  const re = /@@?([\w.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest))) {
    const after = rest.slice(m.index + m[0].length);
    const args = after.startsWith('(') ? attrArgs(after) : '';
    out.push({ name: m[1], args });
    re.lastIndex = m.index + m[0].length + (args ? args.length + 2 : 0);
  }
  return out;
}
const listArg = (args: string, key: string) => { const m = new RegExp(`${key}\\s*:\\s*\\[([^\\]]*)\\]`).exec(args); return m ? m[1].split(',').map((x) => x.trim()).filter(Boolean) : undefined; };
const firstList = (args: string) => { const m = /^\s*\[([^\]]*)\]/.exec(args) ?? /fields\s*:\s*\[([^\]]*)\]/.exec(args); return m ? m[1].split(',').map((x) => x.trim().replace(/\(.*$/, '')).filter(Boolean) : []; };
const strArg = (args: string) => /"((?:[^"\\]|\\.)*)"/.exec(args)?.[1];

export const isPrisma = (src: string) => /^\s*(model|datasource|generator)\s+\w+\s*\{/m.test(src) && /^\s*model\s+\w+\s*\{/m.test(src);

export function prismaToDbml(src: string): string {
  const text = src.replace(/\r\n/g, '\n');
  const blocks = [...text.matchAll(/^\s*(model|enum|view|type)\s+(\w+)\s*\{([\s\S]*?)^\s*\}/gm)];
  const enums = new Set(blocks.filter((b) => b[1] === 'enum').map((b) => b[2]));
  const models = blocks.filter((b) => b[1] === 'model');
  const provider = /datasource\s+\w+\s*\{[\s\S]*?provider\s*=\s*"(\w+)"/.exec(text)?.[1];
  // model → table name, field → column name (@@map / @map)
  const tableOf = new Map<string, string>(), colOf = new Map<string, Map<string, string>>();
  for (const [, , name, body] of models) {
    tableOf.set(name, strArg(/@@map\(([^)]*)\)/.exec(body)?.[1] ?? '') ?? name);
    const cols = new Map<string, string>();
    for (const l of body.split('\n')) { const m = /^\s*(\w+)\s+\w+/.exec(l); if (m && !l.trim().startsWith('@@') && !l.trim().startsWith('//')) cols.set(m[1], strArg(/@map\(([^)]*)\)/.exec(l)?.[1] ?? '') ?? m[1]); }
    colOf.set(name, cols);
  }
  const out: string[] = ['// Imported from a Prisma schema'];
  if (provider) out.push(`Project prisma {\n  database_type: '${provider === 'postgresql' ? 'PostgreSQL' : provider === 'mysql' ? 'MySQL' : provider === 'sqlserver' ? 'SQL Server' : provider}'\n}`);
  for (const [, kind, name, body] of blocks) if (kind === 'enum') {
    const values = body.split('\n').map((l) => l.replace(/\/\/.*$/, '').trim()).filter((l) => l && !l.startsWith('@@')).map((l) => l.split(/\s+/)[0]);
    out.push(`Enum ${quoteName(name)} {\n${values.map((v) => '  ' + quoteName(v)).join('\n')}\n}`);
  }
  const refs: string[] = [];
  const manyToMany = new Map<string, string[]>(); // implicit m-n: model pair seen from both sides
  for (const block of models) {
    const [, , model, body] = block;
    const table = tableOf.get(model)!, cols = colOf.get(model)!;
    const lines: string[] = [], indexes: string[] = [];
    let doc: string[] = [];
    // /// comments right above "model X {" are the table's note
    const above = text.slice(0, block.index! + block[0].indexOf('model')).split('\n').reverse().slice(1);
    const tableDoc: string[] = [];
    for (const l of above) { const m = /^\s*\/\/\/\s?(.*)$/.exec(l); if (!m) break; tableDoc.unshift(m[1]); }
    const uniqueFields = new Set(body.split('\n').filter((l) => /@unique\b/.test(l) && !l.trim().startsWith('@@')).map((l) => /^\s*(\w+)/.exec(l)?.[1]).filter(Boolean));
    for (const raw of body.split('\n')) {
      const l = raw.trim();
      if (l.startsWith('///')) { doc.push(l.slice(3).trim()); continue; }
      if (!l || l.startsWith('//')) { if (!l) doc = []; continue; }
      if (l.startsWith('@@')) {
        for (const a of attrs(l)) {
          const fields = firstList(a.args).map((f) => cols.get(f) ?? f);
          const name = /name\s*:\s*"([^"]+)"/.exec(a.args)?.[1] ?? /map\s*:\s*"([^"]+)"/.exec(a.args)?.[1];
          if (a.name === 'id' && fields.length) indexes.push(`    (${fields.map(quoteName).join(', ')}) [pk]`);
          if (a.name === 'unique' && fields.length) indexes.push(`    (${fields.map(quoteName).join(', ')}) [unique${name ? `, name: ${quoteString(name)}` : ''}]`);
          if (a.name === 'index' && fields.length) indexes.push(`    (${fields.map(quoteName).join(', ')})${name ? ` [name: ${quoteString(name)}]` : ''}`);
        }
        continue;
      }
      const m = /^(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$/.exec(l.replace(/\s*\/\/(?!\/).*$/, ''));
      if (!m) continue;
      const [, field, type, list, optional, rest] = m;
      const as = attrs(rest);
      const note = doc.join(' '); doc = [];
      if (tableOf.has(type)) {
        // a relation field: the foreign key is on the side that names "fields"
        const rel = as.find((a) => a.name === 'relation');
        const fields = rel ? listArg(rel.args, 'fields') : undefined, references = rel ? listArg(rel.args, 'references') : undefined;
        if (fields?.length && references?.length) {
          const del = /onDelete\s*:\s*(\w+)/.exec(rel!.args)?.[1], upd = /onUpdate\s*:\s*(\w+)/.exec(rel!.args)?.[1];
          const act = (v?: string) => v && ({ Cascade: 'cascade', Restrict: 'restrict', SetNull: 'set null', SetDefault: 'set default', NoAction: 'no action' } as Record<string, string>)[v];
          const settings = [act(del) ? `delete: ${act(del)}` : '', act(upd) ? `update: ${act(upd)}` : ''].filter(Boolean);
          const tcols = colOf.get(type)!;
          const end = (t: string, cs: string[]) => `${quoteName(t)}.${cs.length > 1 ? `(${cs.map(quoteName).join(', ')})` : quoteName(cs[0])}`;
          // one-to-one when the foreign key itself is unique
          const unique = fields.length === 1 && uniqueFields.has(fields[0]);
          refs.push(`Ref: ${end(table, fields.map((f) => cols.get(f) ?? f))} ${unique ? '-' : '>'} ${end(tableOf.get(type)!, references.map((f) => tcols.get(f) ?? f))}${settings.length ? ` [${settings.join(', ')}]` : ''}`);
        } else if (list && !rel?.args.includes('fields')) {
          const pair = [model, type].sort().join('|');
          (manyToMany.get(pair) ?? manyToMany.set(pair, []).get(pair)!).push(model);
        }
        continue;
      }
      const settings: string[] = [];
      let dbType = as.find((a) => a.name.startsWith('db.'));
      let colType = enums.has(type) ? type : PRISMA_TYPES[type] ?? type.toLowerCase();
      if (dbType) { const t = dbType.name.slice(3).toLowerCase(); colType = t + (dbType.args ? `(${dbType.args})` : ''); dbType = undefined; }
      if (list) colType += '[]';
      if (as.some((a) => a.name === 'id')) settings.push('pk');
      if (as.some((a) => a.name === 'unique')) settings.push('unique');
      const def = as.find((a) => a.name === 'default');
      if (def) {
        const v = def.args.trim();
        if (/^autoincrement\(\)$/.test(v)) settings.push('increment');
        else if (/^now\(\)$/.test(v)) settings.push('default: `now()`');
        else if (/^(uuid|cuid|nanoid|ulid)\(.*\)$/.test(v)) settings.push(`note: ${quoteString(`default ${v} (by Prisma)`)}`);
        else if (/^dbgenerated\(/.test(v)) settings.push(`default: \`${strArg(v) ?? v}\``);
        else if (/^".*"$/.test(v)) settings.push(`default: ${quoteString(v.slice(1, -1))}`);
        else if (/^-?\d+(\.\d+)?$|^(true|false)$/.test(v)) settings.push(`default: ${v}`);
        else settings.push(`default: ${quoteString(v)}`); // an enum value
      }
      if (!optional && !as.some((a) => a.name === 'id')) settings.push('not null');
      if (note) settings.push(`note: ${quoteString(note)}`);
      lines.push(line(cols.get(field) ?? field, colType, settings));
    }
    out.push(`Table ${quoteName(table)}${tableDoc.length ? ` [note: ${quoteString(tableDoc.join('\n'))}]` : ''} {\n${lines.join('\n')}${indexes.length ? `\n\n  indexes {\n${indexes.join('\n')}\n  }` : ''}\n}`);
  }
  // implicit many-to-many (a list on both sides, no foreign key fields)
  for (const [pair, sides] of manyToMany) {
    if (sides.length < 2) continue;
    const [a, b] = pair.split('|');
    const idOf = (mdl: string) => { const body = models.find((x) => x[2] === mdl)?.[3] ?? ''; const f = /^\s*(\w+)\s+\w+[^\n]*@id/m.exec(body)?.[1] ?? 'id'; return colOf.get(mdl)?.get(f) ?? f; };
    refs.push(`Ref: ${quoteName(tableOf.get(a)!)}.${quoteName(idOf(a))} <> ${quoteName(tableOf.get(b)!)}.${quoteName(idOf(b))}`);
  }
  return out.concat(refs.length ? [refs.join('\n')] : []).join('\n\n') + '\n';
}

/* ------------------------------------------------------------------ Rails */

const RAILS_TYPES: Record<string, string> = { string: 'varchar', text: 'text', integer: 'integer', bigint: 'bigint', float: 'float', decimal: 'decimal', boolean: 'boolean', date: 'date', datetime: 'timestamp', timestamp: 'timestamp', time: 'time', binary: 'bytea', json: 'json', jsonb: 'jsonb', uuid: 'uuid', inet: 'inet', citext: 'citext', hstore: 'hstore', money: 'money', bigserial: 'bigserial', serial: 'serial' };

export const isRailsSchema = (src: string) => /ActiveRecord::Schema/.test(src) || /^\s*create_table\s+["']\w+["']/m.test(src);

/** "users" → "user", "categories" → "category", "statuses" → "status" */
const singular = (s: string) => (/ies$/.test(s) ? s.slice(0, -3) + 'y' : /(ss|us|x|ch|sh)es$/.test(s) ? s.slice(0, -2) : /s$/.test(s) && !/ss$/.test(s) ? s.slice(0, -1) : s);
const rubyValue = (v: string) => {
  v = v.trim();
  if (/^"(.*)"$/.test(v) || /^'(.*)'$/.test(v)) return quoteString(v.slice(1, -1));
  if (/^-?\d+(\.\d+)?$/.test(v) || /^(true|false)$/.test(v)) return v;
  if (/^nil$/.test(v)) return 'null';
  if (/^->\s*\{\s*"(.*)"\s*\}$/.test(v)) return '`' + /"(.*)"/.exec(v)![1] + '`';
  return '`' + v + '`';
};
/** key: value options of a Ruby call (strings, symbols, numbers, lambdas, arrays) */
function rubyOpts(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(\w+):\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|->\s*\{[^}]*\}|\[[^\]]*\]|:\w+|[^,\s]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out[m[1]] = m[2];
  return out;
}
const unquote = (s: string | undefined) => s?.replace(/^["':]|["']$/g, '');

export function railsToDbml(src: string): string {
  const out: string[] = ['// Imported from a Rails schema.rb'];
  const refs: string[] = [];
  const pkOf = new Map<string, string>();
  const text = src.replace(/\r\n/g, '\n');
  for (const m of text.matchAll(/create_table\s+["']([\w.]+)["']([^\n]*?)\s+do\s+\|(\w+)\|([\s\S]*?)\n\s*end\b/g)) {
    const [, name, optsText, t, body] = m;
    const opts = rubyOpts(optsText);
    const lines: string[] = [], indexes: string[] = [];
    const pkName = unquote(opts.primary_key) ?? 'id';
    if (opts.id !== 'false') {
      const idType = opts.id ? RAILS_TYPES[unquote(opts.id)!] ?? unquote(opts.id)! : 'bigint';
      lines.push(line(pkName, idType, idType === 'uuid' ? ['pk', 'default: `gen_random_uuid()`'] : ['pk', 'increment']));
      pkOf.set(name, pkName);
    }
    if (opts.comment) out.push(`// ${unquote(opts.comment)}`);
    for (const raw of body.split('\n')) {
      const l = raw.trim();
      const col = new RegExp(`^${t}\\.(\\w+)\\s+["'](\\w+)["']\\s*,?\\s*(.*)$`).exec(l);
      if (l === `${t}.timestamps` || new RegExp(`^${t}\\.timestamps\\b`).test(l)) {
        const o = rubyOpts(l);
        for (const c of ['created_at', 'updated_at']) lines.push(line(c, 'timestamp', o.null === 'true' ? [] : ['not null']));
        continue;
      }
      const ix = new RegExp(`^${t}\\.index\\s+(\\[[^\\]]*\\]|["'][^"']+["'])\\s*,?\\s*(.*)$`).exec(l);
      if (ix) {
        const cols = ix[1].startsWith('[') ? ix[1].slice(1, -1).split(',').map((x) => unquote(x.trim())!).filter(Boolean) : [unquote(ix[1])!];
        const o = rubyOpts(ix[2]);
        const set = [o.unique === 'true' ? 'unique' : '', o.name ? `name: ${quoteString(unquote(o.name)!)}` : '', o.using ? `type: ${unquote(o.using)}` : ''].filter(Boolean);
        indexes.push(`    (${cols.map(quoteName).join(', ')})${set.length ? ` [${set.join(', ')}]` : ''}`);
        continue;
      }
      if (!col) continue;
      const [, kind, cname, rest] = col;
      const o = rubyOpts(rest);
      if (kind === 'references' || kind === 'belongs_to') {
        const fk = `${cname}_id`;
        lines.push(line(fk, o.type ? RAILS_TYPES[unquote(o.type)!] ?? 'bigint' : 'bigint', o.null === 'false' ? ['not null'] : []));
        if (o.foreign_key && o.foreign_key !== 'false') refs.push(`Ref: ${quoteName(name)}.${quoteName(fk)} > ${quoteName(cname + 's')}.id`);
        if (o.index !== 'false') indexes.push(`    (${quoteName(fk)})`);
        continue;
      }
      let type = RAILS_TYPES[kind] ?? kind;
      if (kind === 'decimal' && o.precision) type = `decimal(${o.precision}${o.scale ? ',' + o.scale : ''})`;
      else if (kind === 'string' && o.limit) type = `varchar(${o.limit})`;
      else if (kind === 'integer' && o.limit) type = o.limit === '8' ? 'bigint' : o.limit === '2' ? 'smallint' : 'integer';
      if (o.array === 'true') type += '[]';
      const settings: string[] = [];
      if (o.null === 'false') settings.push('not null');
      if (o.default !== undefined) settings.push(`default: ${rubyValue(o.default)}`);
      if (o.comment) settings.push(`note: ${quoteString(unquote(o.comment)!)}`);
      lines.push(line(cname, type, settings));
    }
    out.push(`Table ${name.split('.').map(quoteName).join('.')} {\n${lines.join('\n')}${indexes.length ? `\n\n  indexes {\n${indexes.join('\n')}\n  }` : ''}\n}`);
  }
  for (const m of text.matchAll(/add_foreign_key\s+["']([\w.]+)["']\s*,\s*["']([\w.]+)["']([^\n]*)/g)) {
    const [, from, to, rest] = m;
    const o = rubyOpts(rest);
    const column = unquote(o.column) ?? `${singular(to)}_id`;
    const pk = unquote(o.primary_key) ?? pkOf.get(to) ?? 'id';
    const act = (v?: string) => v && ({ cascade: 'cascade', nullify: 'set null', restrict: 'restrict' } as Record<string, string>)[unquote(v)!];
    const settings = [act(o.on_delete) ? `delete: ${act(o.on_delete)}` : '', act(o.on_update) ? `update: ${act(o.on_update)}` : ''].filter(Boolean);
    refs.push(`Ref${o.name ? ' ' + quoteName(unquote(o.name)!) : ''}: ${quoteName(from)}.${quoteName(column)} > ${quoteName(to)}.${quoteName(pk)}${settings.length ? ` [${settings.join(', ')}]` : ''}`);
  }
  return out.concat(refs.length ? [refs.join('\n')] : []).join('\n\n') + '\n';
}
