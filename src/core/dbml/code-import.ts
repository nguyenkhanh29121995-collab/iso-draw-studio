/**
 * Application code → DBML:
 *  - JPA entities (one or many .java files pasted together): @Entity / @Table / @Column / @Id /
 *    @GeneratedValue / @Enumerated / @ManyToOne / @OneToOne / @JoinColumn / @ManyToMany @JoinTable /
 *    @MappedSuperclass fields, Java enums; names as Spring Boot's naming strategy writes them
 *    (camelCase → snake_case) unless the annotations say otherwise;
 *  - Laravel migrations: Schema::create / Schema::table with Blueprint columns, modifiers, keys,
 *    indexes, foreignId()->constrained(), morphs(), timestamps(), softDeletes().
 * Forgiving: what it does not understand is skipped.
 */
import { columnLine, quoteName, quoteString, refLine, tableName, type ColumnSpec, type RefSpec } from './print';
import { plural, snake } from './codegen';

interface Col extends ColumnSpec { ref?: { table: string; column?: string; settings: string[]; oneToOne?: boolean } }
interface Tbl { schema?: string; name: string; cols: Col[]; indexes: string[]; note?: string }

/* ------------------------------------------------------------------ JPA */

/** the text inside the parentheses that start at `open` (nested ones included) */
function inParens(s: string, open: number): { inner: string; end: number } {
  let depth = 0, q: string | null = null;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '(' || c === '{') depth++;
    if (c === ')' || c === '}') { depth--; if (depth === 0) return { inner: s.slice(open + 1, i), end: i + 1 }; }
  }
  return { inner: s.slice(open + 1), end: s.length };
}
/** annotation attributes: name = "x", nullable = false, columnNames = {"a", "b"} → map (value() too) */
function attrs(inner: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!inner.trim()) return out;
  if (/^\s*"/.test(inner) && !/^\s*"[^"]*"\s*=/.test(inner)) { out.value = /^\s*"((?:[^"\\]|\\.)*)"/.exec(inner)?.[1] ?? ''; return out; }
  let i = 0;
  while (i < inner.length) {
    const m = /\s*(\w+)\s*=\s*/y; m.lastIndex = i;
    const k = m.exec(inner);
    if (!k) break;
    i = m.lastIndex;
    let v = '';
    if (inner[i] === '"') { const e = /"((?:[^"\\]|\\.)*)"/y; e.lastIndex = i; const r = e.exec(inner); v = r?.[1] ?? ''; i = e.lastIndex; }
    else if (inner[i] === '{' || inner[i] === '@') { const start = i; if (inner[i] === '@') { while (i < inner.length && inner[i] !== '(' && inner[i] !== ',') i++; if (inner[i] === '(') i = inParens(inner, i).end; } else i = inParens(inner, i).end; v = inner.slice(start, i); }
    else { const e = /[^,]*/y; e.lastIndex = i; v = (e.exec(inner)?.[0] ?? '').trim(); i = e.lastIndex; }
    out[k[1]] = v;
    const c = /\s*,?/y; c.lastIndex = i; c.exec(inner); i = c.lastIndex;
  }
  return out;
}
const strings = (v: string) => [...v.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
/** Spring Boot's default physical naming: camelCase → snake_case */
const springName = (n: string) => n.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase();

interface JField { anns: Map<string, Record<string, string>>; type: string; generic?: string; name: string; init?: string }
interface JClass { name: string; anns: Map<string, Record<string, string>>; fields: JField[]; parent?: string; kind: 'class' | 'enum'; values: string[] }

function readJava(src: string): JClass[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('/**') ? m : '')).replace(/\/\/[^\n]*/g, '');
  const out: JClass[] = [];
  const re = /((?:@\w+(?:\.\w+)*(?:\s*\([^)]*(?:\([^)]*\)[^)]*)*\))?\s*)*)(?:public\s+|protected\s+|abstract\s+|final\s+|static\s+)*(class|enum|record)\s+(\w+)(?:\s*<[^>{]*>)?(?:\s+extends\s+(\w+)(?:<[^>{]*>)?)?(?:\s+implements\s+[^{]+)?\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const bodyStart = m.index + m[0].length - 1;
    const body = inParens(code, bodyStart).inner;
    const anns = readAnns(m[1]);
    if (m[2] === 'enum') {
      const head = body.split(/;/)[0];
      out.push({ name: m[3], anns, fields: [], kind: 'enum', values: head.split(',').map((v) => /^\s*(\w+)/.exec(v)?.[1] ?? '').filter(Boolean) });
      continue;
    }
    out.push({ name: m[3], anns, fields: readFields(body), parent: m[4], kind: 'class', values: [] });
  }
  return out;
}
function readAnns(text: string): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  const re = /@(\w+(?:\.\w+)*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const name = m[1].split('.').pop()!;
    let i = re.lastIndex;
    while (/\s/.test(text[i] ?? '')) i++;
    if (text[i] === '(') { const p = inParens(text, i); out.set(name, attrs(p.inner)); re.lastIndex = p.end; }
    else out.set(name, {});
  }
  return out;
}
/** the fields at the top level of a class body (methods and nested classes skipped) */
function readFields(body: string): JField[] {
  const out: JField[] = [];
  let i = 0, pending = '';
  while (i < body.length) {
    const ch = body[i];
    if (ch === '@') { // an annotation, with its arguments
      const m = /@\w+(?:\.\w+)*/y; m.lastIndex = i; m.exec(body); let e = m.lastIndex;
      let k = e; while (/\s/.test(body[k] ?? '')) k++;
      if (body[k] === '(') e = inParens(body, k).end;
      pending += body.slice(i, e) + ' '; i = e; continue;
    }
    if (ch === '{') { i = inParens(body, i).end; pending = ''; continue; } // a method or initializer block
    if (ch === ';') {
      // a declaration ends here: [modifiers] Type<Generic> name [= init]
      const decl = body.slice(Math.max(body.lastIndexOf('}', i) + 1, body.lastIndexOf(';', i - 1) + 1), i).replace(/@\w+(?:\.\w+)*(\s*\((?:[^()]|\([^()]*\))*\))?/g, ' ');
      const d = /(?:^|\s)((?:private|protected|public|static|final|transient|volatile)\s+)*([\w.]+(?:\s*<[^;=]*>)?(?:\[\])?)\s+(\w+)\s*(?:=\s*([\s\S]*))?$/.exec(decl.trim());
      if (d && !/\bstatic\b/.test(decl) && !/\(/.test(d[2]) && !/^(return|import|package)$/.test(d[2])) {
        const type = d[2].replace(/\s+/g, '');
        const g = /^([\w.]+)<(.*)>$/.exec(type);
        out.push({ anns: readAnns(pending), type: g ? g[1] : type, generic: g?.[2], name: d[3], init: d[4]?.trim() });
      }
      pending = ''; i++; continue;
    }
    if (ch === '"') { const e = /"(?:[^"\\]|\\.)*"/y; e.lastIndex = i; e.exec(body); i = Math.max(i + 1, e.lastIndex); continue; }
    i++;
  }
  return out;
}

const JAVA_TYPES: Record<string, string> = {
  long: 'bigint', Long: 'bigint', int: 'int', Integer: 'int', short: 'smallint', Short: 'smallint', byte: 'tinyint', Byte: 'tinyint',
  boolean: 'boolean', Boolean: 'boolean', double: 'double', Double: 'double', float: 'float', Float: 'float', BigDecimal: 'decimal', BigInteger: 'numeric',
  String: 'varchar', char: 'char(1)', Character: 'char(1)', LocalDate: 'date', LocalDateTime: 'timestamp', LocalTime: 'time', Instant: 'timestamp',
  Date: 'timestamp', Timestamp: 'timestamp', OffsetDateTime: 'timestamptz', ZonedDateTime: 'timestamptz', UUID: 'uuid', 'byte[]': 'blob', 'Byte[]': 'blob', Duration: 'interval'
};

export function jpaToDbml(src: string): string {
  const classes = readJava(src);
  const enums = new Map(classes.filter((c) => c.kind === 'enum').map((c) => [c.name, c.values]));
  const byName = new Map(classes.map((c) => [c.name, c]));
  const entities = classes.filter((c) => c.anns.has('Entity'));
  if (!entities.length) throw new Error('No @Entity class found — paste the entity classes (and their enums)');
  const tableOf = (c: JClass) => c.anns.get('Table')?.name || springName(c.name);
  const schemaOf = (c: JClass) => c.anns.get('Table')?.schema || undefined;
  /** the fields of a class and the @MappedSuperclass classes it extends */
  const fieldsOf = (c: JClass, seen = new Set<string>()): JField[] => {
    const p = c.parent ? byName.get(c.parent) : undefined;
    const up = p && !seen.has(p.name) && (p.anns.has('MappedSuperclass') || p.anns.has('Entity')) ? fieldsOf(p, new Set([...seen, c.name])) : [];
    return [...up, ...c.fields];
  };
  const idOf = (c: JClass) => { const f = fieldsOf(c).find((x) => x.anns.has('Id') || x.anns.has('EmbeddedId')); return f ? { col: f.anns.get('Column')?.name || springName(f.name), type: typeOfField(f) } : { col: 'id', type: 'bigint' }; };
  const usedEnums = new Map<string, string[]>();
  function typeOfField(f: JField): string {
    const col = f.anns.get('Column') ?? {};
    if (col.columnDefinition) return col.columnDefinition.split(/\s+/)[0].toLowerCase();
    if (enums.has(f.type) || f.anns.has('Enumerated')) {
      const ord = /ORDINAL/.test(f.anns.get('Enumerated')?.value ?? '');
      if (ord) return 'int';
      if (enums.has(f.type)) { const en = springName(f.type); usedEnums.set(en, enums.get(f.type)!); return en; }
      return 'varchar';
    }
    if (f.anns.has('JdbcTypeCode') && /JSON/.test(f.anns.get('JdbcTypeCode')?.value ?? '')) return 'jsonb';
    if (f.anns.has('Lob')) return f.type === 'String' ? 'text' : 'blob';
    const base = JAVA_TYPES[f.type] ?? 'varchar';
    if (base === 'varchar') return `varchar(${col.length ?? 255})`;
    if (base === 'decimal') return col.precision ? `decimal(${col.precision},${col.scale ?? 0})` : 'decimal(19,2)';
    return base;
  }
  const tables: Tbl[] = [];
  const refs: RefSpec[] = [];
  const joinTables: Tbl[] = [];
  for (const c of entities) {
    const t: Tbl = { schema: schemaOf(c), name: tableOf(c), cols: [], indexes: [] };
    const doc = /\/\*\*\s*([\s\S]*?)\*\//.exec(src.slice(Math.max(0, src.indexOf(`class ${c.name}`) - 300), src.indexOf(`class ${c.name}`)))?.[1]?.replace(/\s*\*\s*/g, ' ').trim();
    if (doc) t.note = doc;
    const ids = fieldsOf(c).filter((f) => f.anns.has('Id'));
    for (const f of fieldsOf(c)) {
      const a = f.anns;
      if (a.has('Transient') || /^(java\.util\.)?(List|Set|Collection|Map)$/.test(f.type) && !a.has('ElementCollection') && !a.has('ManyToMany')) {
        if (!a.has('ManyToMany')) continue;
      }
      if (a.has('OneToMany') || (a.has('OneToOne') && a.get('OneToOne')!.mappedBy) || (a.has('ManyToMany') && a.get('ManyToMany')!.mappedBy)) continue;
      if (a.has('ManyToMany')) {
        const target = byName.get((f.generic ?? '').trim());
        if (!target) continue;
        const jt = a.get('JoinTable') ?? {};
        const name = jt.name || `${t.name}_${tableOf(target)}`;
        const jc = strings(/name\s*=\s*"[^"]*"/.exec(jt.joinColumns ?? '')?.[0] ?? '')[0] ?? `${springName(c.name)}_id`;
        const ic = strings(/name\s*=\s*"[^"]*"/.exec(jt.inverseJoinColumns ?? '')?.[0] ?? '')[0] ?? `${springName(target.name)}_id`;
        const mine = idOf(c), theirs = idOf(target);
        joinTables.push({ name, cols: [{ name: jc, type: mine.type, notNull: true, ref: { table: t.name, column: mine.col, settings: [] } }, { name: ic, type: theirs.type, notNull: true, ref: { table: tableOf(target), column: theirs.col, settings: [] } }], indexes: [`(${quoteName(jc)}, ${quoteName(ic)}) [pk]`] });
        continue;
      }
      if (a.has('ManyToOne') || a.has('OneToOne')) {
        const target = byName.get(f.type);
        const jc = a.get('JoinColumn') ?? {};
        const name = jc.name || `${springName(f.name)}_${target ? idOf(target).col : 'id'}`;
        const parentId = target ? idOf(target) : { col: 'id', type: 'bigint' };
        const optional = (a.get('ManyToOne') ?? a.get('OneToOne'))!.optional;
        t.cols.push({ name, type: parentId.type.replace(/^serial$/, 'int'), notNull: jc.nullable === 'false' || optional === 'false' || undefined, unique: jc.unique === 'true' || undefined,
          ref: { table: target ? tableOf(target) : springName(f.type), column: jc.referencedColumnName || parentId.col, settings: [], oneToOne: a.has('OneToOne') } });
        continue;
      }
      if (a.has('Embedded') || a.has('EmbeddedId')) continue;
      const colA = a.get('Column') ?? {};
      const col: Col = { name: colA.name || springName(f.name), type: typeOfField(f) };
      if (a.has('Id')) { col.pk = ids.length === 1; col.notNull = true; }
      const gen = a.get('GeneratedValue');
      if (gen && /IDENTITY|AUTO|SEQUENCE/.test(gen.strategy ?? 'AUTO') && !/UUID/.test(gen.strategy ?? '')) col.increment = true;
      if (colA.nullable === 'false' || (f.type !== f.type.toLowerCase() ? false : /^(int|long|short|byte|boolean|double|float|char)$/.test(f.type))) col.notNull = true;
      if (colA.unique === 'true') col.unique = true;
      if (a.has('CreationTimestamp') || a.has('UpdateTimestamp')) col.default = '`now()`';
      if (f.init && !col.default) {
        const v = f.init.replace(/;$/, '').trim();
        if (/^-?\d+(\.\d+)?[LlDdFf]?$/.test(v)) col.default = v.replace(/[LlDdFf]$/, '');
        else if (/^(true|false)$/.test(v)) col.default = v;
        else if (/^"((?:[^"\\]|\\.)*)"$/.test(v)) col.default = quoteString(JSON.parse(v) as string);
        else if (/^\w+\.(\w+)$/.test(v) && enums.has(v.split('.')[0])) col.default = quoteString(v.split('.')[1]);
        else if (/^new BigDecimal\("([\d.]+)"\)$/.test(v)) col.default = /"([\d.]+)"/.exec(v)![1];
      }
      t.cols.push(col);
    }
    if (ids.length > 1) t.indexes.push(`(${ids.map((f) => quoteName(f.anns.get('Column')?.name || springName(f.name))).join(', ')}) [pk]`);
    const tbl = c.anns.get('Table') ?? {};
    for (const ix of (tbl.indexes ?? '').matchAll(/@Index\s*\(([^)]*)\)/g)) {
      const at = attrs(ix[1]);
      const cols = (at.columnList ?? '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const [n, o] = x.split(/\s+/); return quoteName(n) + (/desc/i.test(o ?? '') ? ' desc' : ''); });
      if (cols.length) t.indexes.push(`(${cols.join(', ')}) [${at.unique === 'true' ? 'unique, ' : ''}name: ${quoteString(at.name ?? `${t.name}_idx_${t.indexes.length}`)}]`.replace(' [name', ' [name').replace(/\[, /, '['));
    }
    for (const uq of (tbl.uniqueConstraints ?? '').matchAll(/@UniqueConstraint\s*\(([^)]*\{[^}]*\}[^)]*|[^)]*)\)/g)) {
      const at = attrs(uq[1]);
      const cols = strings(at.columnNames ?? '');
      if (cols.length) t.indexes.push(`(${cols.map(quoteName).join(', ')}) [unique${at.name ? `, name: ${quoteString(at.name)}` : ''}]`);
    }
    tables.push(t);
  }
  return write('JPA entities', tables.concat(joinTables), usedEnums, refs);
}

/* ------------------------------------------------------------------ Laravel migrations */

/** PHP literal → JS value: 'x', "x", 12, true, null, ['a', 'b'] */
function phpValue(s: string): unknown {
  const v = s.trim();
  if (/^'((?:[^'\\]|\\.)*)'$/s.test(v)) return v.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  if (/^"((?:[^"\\]|\\.)*)"$/s.test(v)) return v.slice(1, -1).replace(/\\"/g, '"');
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (/^(true|false)$/i.test(v)) return /^true$/i.test(v);
  if (/^null$/i.test(v)) return null;
  if (/^\[.*\]$/s.test(v) || /^array\(.*\)$/s.test(v)) return splitArgs(v.replace(/^array\(|\)$/g, '').replace(/^\[|\]$/g, '')).map(phpValue);
  return { raw: v };
}
function splitArgs(s: string): string[] {
  const out: string[] = []; let depth = 0, cur = '', q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === '\\') { cur += s[++i] ?? ''; continue; } if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
/** $table->a(args)->b(args)… → [{ name: 'a', args }, …] */
function chain(stmt: string): { name: string; args: unknown[] }[] {
  const out: { name: string; args: unknown[] }[] = [];
  const re = /->\s*(\w+)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stmt))) {
    const p = inParens(stmt, re.lastIndex - 1);
    out.push({ name: m[1], args: splitArgs(p.inner).map(phpValue) });
    re.lastIndex = p.end;
  }
  return out;
}

export function laravelToDbml(src: string): string {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1').replace(/#[^\n[]*$/gm, '');
  const tables = new Map<string, Tbl>();
  const enums = new Map<string, string[]>();
  const re = /Schema::(create|table)\s*\(\s*(['"])([^'"]+)\2\s*,\s*function\s*\([^)]*\)\s*(?:use\s*\([^)]*\)\s*)?(?::\s*\w+\s*)?\{/g;
  let m: RegExpExecArray | null;
  let found = 0;
  while ((m = re.exec(code))) {
    found++;
    const full = m[3];
    const parts = full.split('.');
    const name = parts.pop()!, schema = parts.pop();
    const key = full;
    const t = tables.get(key) ?? tables.set(key, { schema, name, cols: [], indexes: [] }).get(key)!;
    const body = inParens(code, re.lastIndex - 1).inner;
    for (const raw of body.split(/;\s*(?=\$|\n|$)/)) {
      const stmt = raw.trim();
      if (!stmt.startsWith('$')) continue;
      const calls = chain(stmt);
      if (!calls.length) continue;
      const [first, ...mods] = calls;
      const arg = (i: number) => first.args[i];
      const has = (n: string) => mods.some((x) => x.name === n);
      const mod = (n: string) => mods.find((x) => x.name === n);
      const col = (type: string, n = String(arg(0))): Col => {
        const c: Col = { name: n, type };
        if (!has('nullable') || mod('nullable')?.args[0] === false) c.notNull = true;
        if (has('unique')) c.unique = true;
        if (has('primary')) c.pk = true;
        const d = mod('default');
        if (d) { const v = d.args[0]; c.default = typeof v === 'string' ? quoteString(v) : typeof v === 'number' || typeof v === 'boolean' ? String(v) : v === null ? undefined : '`' + String((v as { raw: string }).raw).replace(/^DB::raw\(['"]?|['"]?\)$/g, '') + '`'; }
        if (has('useCurrent')) c.default = '`now()`';
        const cm = mod('comment'); if (cm) c.note = String(cm.args[0]);
        if (has('unsigned') && !/unsigned/.test(type)) c.type += ' unsigned';
        if (has('autoIncrement')) c.increment = true;
        if (has('index')) t.indexes.push(`(${quoteName(c.name)})`);
        // ->constrained() / ->references()->on()
        const con = mod('constrained'), on = mod('on'), refs = mod('references');
        const del = has('cascadeOnDelete') ? 'cascade' : has('nullOnDelete') ? 'set null' : has('restrictOnDelete') ? 'restrict' : mod('onDelete') ? String(mod('onDelete')!.args[0]).toLowerCase() : undefined;
        const upd = has('cascadeOnUpdate') ? 'cascade' : mod('onUpdate') ? String(mod('onUpdate')!.args[0]).toLowerCase() : undefined;
        const settings = [...(del ? [`delete: ${del}`] : []), ...(upd ? [`update: ${upd}`] : [])];
        if (con) c.ref = { table: typeof con.args[0] === 'string' ? con.args[0] : plural(c.name.replace(/_id$/, '')), column: typeof con.args[1] === 'string' ? con.args[1] : 'id', settings };
        else if (on && refs) c.ref = { table: String(on.args[0]), column: String(refs.args[0]), settings };
        return c;
      };
      const add = (c: Col) => { const i = t.cols.findIndex((x) => x.name === c.name); if (i >= 0) t.cols[i] = c; else t.cols.push(c); };
      const num = (i: number, d: number) => (typeof arg(i) === 'number' ? (arg(i) as number) : d);
      const n = first.name;
      const simple: Record<string, string> = {
        bigInteger: 'bigint', integer: 'int', mediumInteger: 'mediumint', smallInteger: 'smallint', tinyInteger: 'tinyint',
        unsignedBigInteger: 'bigint unsigned', unsignedInteger: 'int unsigned', unsignedMediumInteger: 'mediumint unsigned', unsignedSmallInteger: 'smallint unsigned', unsignedTinyInteger: 'tinyint unsigned',
        boolean: 'boolean', text: 'text', mediumText: 'mediumtext', longText: 'longtext', tinyText: 'tinytext', date: 'date', dateTime: 'datetime', dateTimeTz: 'datetime',
        timestamp: 'timestamp', timestampTz: 'timestamptz', time: 'time', timeTz: 'timetz', json: 'json', jsonb: 'jsonb', uuid: 'uuid', ulid: 'char(26)', binary: 'blob',
        float: 'float', double: 'double', year: 'year', ipAddress: 'varchar(45)', macAddress: 'varchar(17)', geometry: 'geometry', point: 'point'
      };
      if (n === 'id' || n === 'bigIncrements') add({ ...col('bigint unsigned', String(arg(0) ?? 'id')), pk: true, increment: true, notNull: true });
      else if (n === 'increments' || n === 'smallIncrements' || n === 'tinyIncrements' || n === 'mediumIncrements') add({ ...col({ increments: 'int', smallIncrements: 'smallint', tinyIncrements: 'tinyint', mediumIncrements: 'mediumint' }[n]! + ' unsigned'), pk: true, increment: true });
      else if (n === 'foreignId' || n === 'foreignUuid' || n === 'foreignUlid') add(col(n === 'foreignId' ? 'bigint unsigned' : n === 'foreignUuid' ? 'uuid' : 'char(26)'));
      else if (n === 'foreignIdFor') add(col('bigint unsigned', snake(String((arg(0) as { raw?: string })?.raw ?? 'model').replace(/::class$/, '').split('\\').pop()!) + '_id'));
      else if (n === 'string' || n === 'char') add(col(`${n === 'char' ? 'char' : 'varchar'}(${num(1, 255)})`));
      else if (n === 'decimal' || n === 'unsignedDecimal') add(col(`decimal(${num(1, 8)},${num(2, 2)})${n === 'unsignedDecimal' ? ' unsigned' : ''}`));
      else if (n === 'enum') {
        const values = (arg(1) as unknown[] | undefined)?.map(String) ?? [];
        const en = `${t.name}_${arg(0)}`;
        enums.set(en, values); add(col(en));
      } else if (n === 'set') add(col('varchar(255)'));
      else if (simple[n]) add(col(simple[n]));
      else if (n === 'timestamps' || n === 'nullableTimestamps' || n === 'timestampsTz') { add({ name: 'created_at', type: n === 'timestampsTz' ? 'timestamptz' : 'timestamp' }); add({ name: 'updated_at', type: n === 'timestampsTz' ? 'timestamptz' : 'timestamp' }); }
      else if (n === 'softDeletes' || n === 'softDeletesTz') add({ name: String(arg(0) ?? 'deleted_at'), type: n === 'softDeletesTz' ? 'timestamptz' : 'timestamp' });
      else if (n === 'rememberToken') add({ name: 'remember_token', type: 'varchar(100)' });
      else if (n === 'morphs' || n === 'nullableMorphs' || n === 'uuidMorphs' || n === 'nullableUuidMorphs') {
        const base = String(arg(0));
        const nn = !n.startsWith('nullable');
        add({ name: `${base}_type`, type: 'varchar(255)', notNull: nn || undefined });
        add({ name: `${base}_id`, type: n.includes('Uuid') ? 'uuid' : 'bigint unsigned', notNull: nn || undefined });
        t.indexes.push(`(${quoteName(base + '_type')}, ${quoteName(base + '_id')})`);
      }
      else if (n === 'primary') t.indexes.push(`(${(Array.isArray(arg(0)) ? (arg(0) as unknown[]) : [arg(0)]).map((x) => quoteName(String(x))).join(', ')}) [pk]`);
      else if (n === 'index' || n === 'unique') {
        const cs = (Array.isArray(arg(0)) ? (arg(0) as unknown[]) : [arg(0)]).map((x) => quoteName(String(x)));
        if (n === 'unique' && cs.length === 1) { const c = t.cols.find((x) => quoteName(x.name) === cs[0]); if (c) { c.unique = true; continue; } }
        t.indexes.push(`(${cs.join(', ')})${n === 'unique' || typeof arg(1) === 'string' ? ` [${[n === 'unique' ? 'unique' : '', typeof arg(1) === 'string' ? `name: ${quoteString(String(arg(1)))}` : ''].filter(Boolean).join(', ')}]` : ''}`);
      }
      else if (n === 'foreign') {
        const cs = (Array.isArray(arg(0)) ? (arg(0) as unknown[]) : [arg(0)]).map(String);
        const c = t.cols.find((x) => x.name === cs[0]);
        const r = col('', cs[0]).ref;
        if (c && r && cs.length === 1) c.ref = r;
      }
      else if (n === 'comment' && first.args.length === 1 && stmt.trim().startsWith('$table->comment')) t.note = String(arg(0));
      else if (n === 'dropColumn') for (const x of (Array.isArray(arg(0)) ? (arg(0) as unknown[]) : first.args)) t.cols = t.cols.filter((c) => c.name !== String(x));
      else if (n === 'renameColumn') { const c = t.cols.find((x) => x.name === String(arg(0))); if (c) c.name = String(arg(1)); }
      else if (n === 'dropTimestamps') t.cols = t.cols.filter((c) => c.name !== 'created_at' && c.name !== 'updated_at');
      else if (n === 'dropSoftDeletes') t.cols = t.cols.filter((c) => c.name !== 'deleted_at');
    }
  }
  // Schema::rename / Schema::drop after the creates
  for (const r of code.matchAll(/Schema::rename\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)/g)) { const t = tables.get(r[1]); if (t) { tables.delete(r[1]); t.name = r[2]; tables.set(r[2], t); } }
  for (const d of code.matchAll(/Schema::drop(?:IfExists)?\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) if (!/function\s+down/.test(code.slice(0, d.index))) tables.delete(d[1]);
  if (!found) throw new Error('No Schema::create(…) found — paste Laravel migration files');
  return write('Laravel migrations', [...tables.values()].filter((t) => t.cols.length), new Map([...enums].map(([k, v]) => [k, v])), []);
}

/* ------------------------------------------------------------------ shared */

function write(what: string, tables: Tbl[], enums: Map<string, string[]>, extraRefs: RefSpec[]): string {
  const out = [`// Imported from ${what}`, ''];
  for (const [name, values] of enums) out.push(`Enum ${quoteName(name)} {`, ...values.map((v) => `  ${/^[\p{L}_][\p{L}\p{N}_]*$/u.test(v) ? v : JSON.stringify(v)}`), '}', '');
  const refs: RefSpec[] = [...extraRefs];
  for (const t of tables) {
    out.push(`Table ${tableName(t.schema, t.name)}${t.note ? ` [note: ${quoteString(t.note)}]` : ''} {`);
    for (const c of t.cols) {
      out.push('  ' + columnLine(c));
      if (c.ref) refs.push({ from: { schema: t.schema, table: t.name, columns: [c.name] }, to: { table: c.ref.table, columns: [c.ref.column ?? 'id'] }, op: c.ref.oneToOne ? '-' : '>', settings: c.ref.settings });
    }
    if (t.indexes.length) out.push('', '  indexes {', ...t.indexes.map((x) => '    ' + x), '  }');
    out.push('}', '');
  }
  // relationships to tables that are not in the paste are left out; the target's schema is its own
  for (const r of refs) {
    const target = tables.find((t) => t.name === r.to.table);
    if (target) out.push(refLine({ ...r, to: { ...r.to, schema: target.schema } }));
  }
  return out.join('\n').trimEnd() + '\n';
}
