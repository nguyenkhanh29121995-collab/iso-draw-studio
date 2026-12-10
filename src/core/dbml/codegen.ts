/**
 * Application code from the schema:
 *  - JPA entities (Spring Boot 3 / Hibernate 6, jakarta.persistence): one class per table, enums,
 *    @ManyToOne / @OneToMany / @OneToOne / @ManyToMany from the relationships, Lombok or plain
 *    getters and setters;
 *  - Laravel: one migration creating every table (keys, indexes, foreign keys, enums, comments),
 *    and Eloquent models with $fillable, $casts and their relations (morphTo / morphMany for
 *    polymorphic keys).
 * Files come back as { path, text } for the caller to zip or show. Pure.
 */
import { enumFor, findTable, polymorphicOf, refShape, type ColumnAst, type DbmlAst, type EnumAst, type RefAst, type TableAst } from './parse';

export interface CodeFile { path: string; text: string }

/* ------------------------------------------------------------------ names */

const words = (n: string) => n.replace(/([a-z0-9])([A-Z])/g, '$1_$2').split(/[^A-Za-z0-9]+/).filter(Boolean);
export const pascal = (n: string) => words(n).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('') || 'X';
export const camel = (n: string) => { const p = pascal(n); return p[0].toLowerCase() + p.slice(1); };
export const snake = (n: string) => words(n).map((w) => w.toLowerCase()).join('_');
export function singular(w: string): string {
  if (/(ss|us|is)$/i.test(w)) return w;
  if (/ies$/i.test(w)) return w.slice(0, -3) + 'y';
  if (/(sses|shes|ches|xes|zes)$/i.test(w)) return w.slice(0, -2);
  if (/s$/i.test(w)) return w.slice(0, -1);
  return w;
}
export function plural(w: string): string {
  if (/(s|x|z|ch|sh)$/i.test(w)) return w + 'es';
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + 'ies';
  return w + 's';
}
/** the class for a table: order_items → OrderItem */
export const entityName = (t: TableAst) => { const parts = words(t.name); parts[parts.length - 1] = singular(parts[parts.length - 1]); return pascal(parts.join('_')); };
const JAVA_KEYWORDS = new Set(['abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void', 'volatile', 'while', 'record', 'var']);
const javaField = (n: string) => { const c = camel(n); return JAVA_KEYWORDS.has(c) ? c + '_' : /^\d/.test(c) ? '_' + c : c; };
const own = (t: TableAst) => t.columns.filter((c) => !c.name.startsWith('~') && !c.name.includes('.') && !c.name.includes('['));
const pkOf = (t: TableAst) => { const ix = t.indexes.find((x) => x.pk); return ix ? ix.columns.map((c) => c.name ?? '') : own(t).filter((c) => c.pk).map((c) => c.name); };
const jstr = (s: string) => JSON.stringify(s);
const phpStr = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const literal = (raw: string) => { const v = raw.trim(); return v.startsWith('`') ? { expr: v.slice(1, -1) } : /^'''[\s\S]*'''$/.test(v) ? { str: v.slice(3, -3) } : /^'.*'$/s.test(v) ? { str: v.slice(1, -1).replace(/\\'/g, "'") } : /^(true|false)$/i.test(v) ? { bool: /^true$/i.test(v) } : /^-?\d+(\.\d+)?$/.test(v) ? { num: v } : { expr: v }; };

/** what one relationship means for the table on each side */
interface Rel { ref: RefAst; child: TableAst; parent: TableAst; cols: string[]; parentCols: string[]; oneToOne: boolean; manyToMany: boolean; poly?: { typeColumn: string; value: string } }
function relations(ast: DbmlAst): Rel[] {
  const out: Rel[] = [];
  for (const r of ast.refs) {
    if (r.settings.some((s) => s.key === 'inactive')) continue;
    const [a, b] = r.ends.map((e) => findTable(ast, e.table));
    if (!a || !b) continue;
    const sh = refShape(r);
    const [child, ce, parent, pe] = sh.fk === 'right' ? [b, r.ends[1], a, r.ends[0]] : [a, r.ends[0], b, r.ends[1]];
    out.push({ ref: r, child, parent, cols: ce.columns, parentCols: pe.columns, oneToOne: r.op === '-', manyToMany: sh.fk === 'both', poly: polymorphicOf(r) });
  }
  return out;
}

/* ------------------------------------------------------------------ JPA */

export interface JpaOptions { pkg?: string; lombok?: boolean }

/** a Java type for a DBML column type (enums by their class) */
function javaType(c: ColumnAst, ast: DbmlAst, imports: Set<string>): { type: string; extra: string[] } {
  const en = enumFor(ast, c.type);
  if (en) return { type: pascal(en.name), extra: ['@Enumerated(EnumType.STRING)'] };
  const t = c.type.toLowerCase().replace(/\s+(unsigned|signed|zerofill)\b/g, '').trim();
  const use = (i: string) => imports.add(i);
  if (/^(bigint|int8|bigserial|long)$/.test(t)) return { type: 'Long', extra: [] };
  if (/^(int|integer|int4|serial|mediumint)$/.test(t) || /^number\((\d+)\)$/.test(t) && +/\d+/.exec(t)![0] <= 9) return { type: 'Integer', extra: [] };
  if (/^number\((\d+)\)$/.test(t)) return { type: 'Long', extra: [] };
  if (/^(smallint|int2|smallserial)$/.test(t)) return { type: 'Short', extra: [] };
  if (/^tinyint\(1\)$|^(bool|boolean|bit)$/.test(t)) return { type: 'Boolean', extra: [] };
  if (/^tinyint/.test(t)) return { type: 'Byte', extra: [] };
  if (/^(decimal|numeric|money|number)/.test(t)) { use('java.math.BigDecimal'); return { type: 'BigDecimal', extra: [] }; }
  if (/^(float|real|float4|binary_float)$/.test(t)) return { type: 'Float', extra: [] };
  if (/^(double|double precision|float8|binary_double)$/.test(t)) return { type: 'Double', extra: [] };
  if (/^date$/.test(t)) { use('java.time.LocalDate'); return { type: 'LocalDate', extra: [] }; }
  if (/^time(\(\d+\))?( without time zone)?$/.test(t)) { use('java.time.LocalTime'); return { type: 'LocalTime', extra: [] }; }
  if (/^(timestamptz|timestamp with (local )?time zone|datetimeoffset)$/.test(t)) { use('java.time.OffsetDateTime'); return { type: 'OffsetDateTime', extra: [] }; }
  if (/^(timestamp|datetime|datetime2|smalldatetime)/.test(t)) { use('java.time.LocalDateTime'); return { type: 'LocalDateTime', extra: [] }; }
  if (/^(uuid|uniqueidentifier)$/.test(t)) { use('java.util.UUID'); return { type: 'UUID', extra: [] }; }
  if (/^(json|jsonb)$/.test(t)) { use('org.hibernate.annotations.JdbcTypeCode'); use('org.hibernate.type.SqlTypes'); return { type: 'String', extra: ['@JdbcTypeCode(SqlTypes.JSON)'] }; }
  if (/^(bytea|blob|binary|varbinary|longblob|raw)/.test(t)) return { type: 'byte[]', extra: ['@Lob'] };
  return { type: 'String', extra: [] };
}

export function toJpa(ast: DbmlAst, o: JpaOptions = {}): CodeFile[] {
  const pkg = (o.pkg ?? 'com.example.app.entity').replace(/[^\w.]/g, '') || 'com.example.app.entity';
  const lombok = o.lombok ?? true;
  const dir = pkg.replace(/\./g, '/');
  const files: CodeFile[] = [];
  const rels = relations(ast);
  const names = new Map(ast.tables.map((t) => [t, entityName(t)]));
  // two tables with one class name: the schema goes in front
  for (const t of ast.tables) if ([...names.values()].filter((n) => n === names.get(t)).length > 1 && t.schema !== 'public') names.set(t, pascal(t.schema) + names.get(t));
  const usedEnums = new Set<EnumAst>();
  for (const t of ast.tables) {
    const imports = new Set<string>(['jakarta.persistence.*']);
    const cls = names.get(t)!;
    const cols = own(t);
    const pk = pkOf(t);
    const lines: string[] = [];
    const fields: { name: string; type: string }[] = [];
    const field = (anns: string[], type: string, name: string, init = '', doc?: string) => {
      if (doc) lines.push(`    /** ${doc.replace(/\*\//g, '* /').replace(/\n/g, ' ')} */`);
      lines.push(...anns.map((a) => '    ' + a), `    private ${type} ${name}${init};`, '');
      fields.push({ name, type });
    };
    // keys this table holds (one column, not polymorphic): a relation field instead of the column
    const fkByCol = new Map<string, Rel>();
    for (const r of rels) if (r.child === t && !r.manyToMany && !r.poly && r.cols.length === 1) fkByCol.set(r.cols[0], r);
    const taken = new Set<string>();
    for (const c of cols) {
      const rel = fkByCol.get(c.name);
      if (rel && !pk.includes(c.name)) {
        let fname = javaField(c.name.replace(/_?id$/i, '') || names.get(rel.parent)!);
        if (taken.has(fname) || cols.some((x) => javaField(x.name) === fname)) fname = javaField(c.name.replace(/_?id$/i, '') + '_' + rel.parent.name);
        taken.add(fname);
        const target = names.get(rel.parent)!;
        const opt = c.notNull ? ', optional = false' : '';
        const refCol = rel.parentCols[0] && rel.parentCols[0] !== (pkOf(rel.parent)[0] ?? 'id') ? `, referencedColumnName = ${jstr(rel.parentCols[0])}` : '';
        field([`@${rel.oneToOne ? 'OneToOne' : 'ManyToOne'}(fetch = FetchType.LAZY${opt})`, `@JoinColumn(name = ${jstr(c.name)}${refCol}${c.notNull ? ', nullable = false' : ''}${c.unique && !rel.oneToOne ? ', unique = true' : ''})`], target, fname, '', c.note);
        continue;
      }
      const jt = javaType(c, ast, imports);
      const en = enumFor(ast, c.type); if (en) usedEnums.add(en);
      const anns: string[] = [];
      const fname = javaField(c.name);
      taken.add(fname);
      if (pk.length === 1 && pk[0] === c.name) {
        anns.push('@Id');
        if (c.increment) anns.push('@GeneratedValue(strategy = GenerationType.IDENTITY)');
        else if (jt.type === 'UUID') anns.push('@GeneratedValue(strategy = GenerationType.UUID)');
      } else if (pk.length > 1 && pk.includes(c.name)) anns.push('@Id');
      anns.push(...jt.extra);
      const len = /^(?:n?varchar|char|character varying|varchar2)\((\d+)\)$/i.exec(c.type)?.[1];
      const ps = /^(?:decimal|numeric|number)\((\d+)\s*,\s*(\d+)\)$/i.exec(c.type);
      const attrs = [`name = ${jstr(c.name)}`];
      if (c.notNull && !c.pk) attrs.push('nullable = false');
      if (c.unique && !c.pk) attrs.push('unique = true');
      if (len) attrs.push(`length = ${len}`);
      if (ps) attrs.push(`precision = ${ps[1]}`, `scale = ${ps[2]}`);
      if (/^text$/i.test(c.type)) attrs.push('columnDefinition = "text"');
      let init = '';
      if (c.default !== undefined) {
        const d = literal(c.default);
        if (d.expr && /^now\(\)|current_timestamp/i.test(d.expr) && /LocalDateTime|OffsetDateTime/.test(jt.type)) {
          if (/updated|modified/i.test(c.name)) { imports.add('org.hibernate.annotations.UpdateTimestamp'); anns.push('@UpdateTimestamp'); }
          else { imports.add('org.hibernate.annotations.CreationTimestamp'); anns.push('@CreationTimestamp'); attrs.push('updatable = false'); }
        } else if (d.bool !== undefined && jt.type === 'Boolean') init = ` = ${d.bool}`;
        else if (d.num !== undefined && /Integer|Short|Byte/.test(jt.type)) init = ` = ${d.num}`;
        else if (d.num !== undefined && jt.type === 'Long') init = ` = ${d.num}L`;
        else if (d.num !== undefined && jt.type === 'BigDecimal') init = ` = new BigDecimal(${jstr(d.num)})`;
        else if (d.num !== undefined && jt.type === 'Double') init = ` = ${d.num}d`;
        else if (d.str !== undefined && jt.type === 'String') init = ` = ${jstr(d.str)}`;
        else if (d.str !== undefined && en && en.values.some((v) => v.name === d.str)) init = ` = ${pascal(en.name)}.${d.str}`;
      }
      anns.push(`@Column(${attrs.join(', ')})`);
      field(anns, jt.type, fname, init, c.note);
    }
    // the other side: collections of the rows pointing here
    for (const r of rels) {
      if (r.parent !== t || r.child === t) continue;
      const other = names.get(r.child)!;
      if (r.manyToMany) {
        imports.add('java.util.HashSet'); imports.add('java.util.Set');
        const fname = javaField(plural(camel(entityName(r.child))));
        if (taken.has(fname)) continue; taken.add(fname);
        field([`@ManyToMany(mappedBy = ${jstr(javaField(plural(camel(entityName(r.parent)))))})`], `Set<${other}>`, fname, ' = new HashSet<>()');
        continue;
      }
      // only keys mapped as a relation field on the other side (a key in the primary key stays a column)
      if (r.poly || r.cols.length !== 1 || r.oneToOne || pkOf(r.child).includes(r.cols[0])) continue;
      const mapped = (() => { const c = r.cols[0]; const base = javaField(c.replace(/_?id$/i, '') || names.get(t)!); return own(r.child).some((x) => javaField(x.name) === base && x.name !== c) ? javaField(c.replace(/_?id$/i, '') + '_' + t.name) : base; })();
      let fname = javaField(plural(camel(entityName(r.child))));
      if (taken.has(fname)) fname = javaField(plural(camel(entityName(r.child))) + '_by_' + r.cols[0].replace(/_?id$/i, ''));
      taken.add(fname);
      imports.add('java.util.ArrayList'); imports.add('java.util.List');
      field([`@OneToMany(mappedBy = ${jstr(mapped)})`, ...(lombok ? ['@ToString.Exclude'] : [])], `List<${other}>`, fname, ' = new ArrayList<>()');
    }
    // many-to-many owned here: the join table the SQL export makes
    for (const r of rels) {
      if (!r.manyToMany || r.child !== t || r.parent === t) continue;
      imports.add('java.util.HashSet'); imports.add('java.util.Set');
      const other = names.get(r.parent)!;
      const fname = javaField(plural(camel(entityName(r.parent))));
      if (taken.has(fname)) continue; taken.add(fname);
      const jt = `${t.name}_${r.parent.name}`;
      field([`@ManyToMany`, `@JoinTable(name = ${jstr(jt)},`, `    joinColumns = @JoinColumn(name = ${jstr(`${t.name}_${r.cols[0]}`)}),`, `    inverseJoinColumns = @JoinColumn(name = ${jstr(`${r.parent.name}_${r.parentCols[0]}`)}))`], `Set<${other}>`, fname, ' = new HashSet<>()');
    }
    for (const r of rels) if (r.child === t && r.poly) lines.push(`    // ${r.cols.join(', ')} → ${names.get(r.parent)} when ${r.poly.typeColumn} = ${jstr(r.poly.value)} (polymorphic: JPA has no mapping for it)`, '');
    // composite key: an @IdClass
    let idClass = '';
    if (pk.length > 1) {
      imports.add('java.io.Serializable');
      const types = pk.map((n) => { const c = cols.find((x) => x.name === n); return c ? javaType(c, ast, imports).type : 'Long'; });
      idClass = [`    /** the composite primary key (${pk.join(', ')}) */`, ...(lombok ? ['    @Getter @Setter @NoArgsConstructor @EqualsAndHashCode'] : []), '    public static class Id implements Serializable {',
        ...pk.map((n, i) => `        private ${types[i]} ${javaField(n)};`),
        ...(lombok ? [] : ['', '        @Override public boolean equals(Object o) {', '            if (this == o) return true;', '            if (!(o instanceof Id other)) return false;', `            return ${pk.map((n) => `java.util.Objects.equals(${javaField(n)}, other.${javaField(n)})`).join(' && ')};`, '        }', `        @Override public int hashCode() { return java.util.Objects.hash(${pk.map(javaField).join(', ')}); }`]),
        '    }', ''].join('\n');
    }
    const tableAttrs = [`name = ${jstr(t.name)}`];
    if (t.schema !== 'public') tableAttrs.push(`schema = ${jstr(t.schema)}`);
    const ix = t.indexes.filter((x) => !x.pk && x.columns.every((c) => c.name));
    const idxs = ix.filter((x) => !x.unique).map((x, i) => `@Index(name = ${jstr(x.name ?? `${t.name}_idx_${i}`)}, columnList = ${jstr(x.columns.map((c) => c.name + (c.order === 'desc' ? ' DESC' : '')).join(', '))})`);
    const uqs = ix.filter((x) => x.unique).map((x) => `@UniqueConstraint(${x.name ? `name = ${jstr(x.name)}, ` : ''}columnNames = {${x.columns.map((c) => jstr(c.name!)).join(', ')}})`);
    if (idxs.length) tableAttrs.push(`indexes = {\n        ${idxs.join(',\n        ')}\n    }`);
    if (uqs.length) tableAttrs.push(`uniqueConstraints = {\n        ${uqs.join(',\n        ')}\n    }`);
    if (lombok) { imports.add('lombok.Getter'); imports.add('lombok.Setter'); imports.add('lombok.NoArgsConstructor'); if (lines.some((l) => l.includes('@ToString.Exclude'))) imports.add('lombok.ToString'); if (idClass) imports.add('lombok.EqualsAndHashCode'); }
    const accessors = lombok ? [] : fields.flatMap((f) => {
      const cap = f.name[0].toUpperCase() + f.name.slice(1);
      return [`    public ${f.type} get${cap}() { return ${f.name}; }`, `    public void set${cap}(${f.type} ${f.name}) { this.${f.name} = ${f.name}; }`, ''];
    });
    const sorted = [...imports].sort((a, b) => (a.startsWith('jakarta') ? -1 : b.startsWith('jakarta') ? 1 : a.localeCompare(b)));
    const text = [`package ${pkg};`, '', ...sorted.map((i) => `import ${i};`), '',
      ...(t.note ? [`/** ${t.note.replace(/\*\//g, '* /').replace(/\n/g, ' ')} */`] : []),
      '@Entity', `@Table(${tableAttrs.join(', ')})`, ...(idClass ? [`@IdClass(${cls}.Id.class)`] : []), ...(lombok ? ['@Getter', '@Setter', '@NoArgsConstructor'] : []),
      `public class ${cls} {`, '', ...(idClass ? [idClass] : []), ...lines, ...accessors].join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n\n}$/, '\n}');
    files.push({ path: `${dir}/${cls}.java`, text: text.trimEnd() + '\n}\n' });
  }
  for (const e of usedEnums) {
    const values = e.values.map((v) => (/^[A-Za-z_$][\w$]*$/.test(v.name) && !JAVA_KEYWORDS.has(v.name) ? v.name : `${v.name.replace(/\W/g, '_').toUpperCase()} /* "${v.name}" — @Enumerated stores the constant name */`));
    files.push({ path: `${dir}/${pascal(e.name)}.java`, text: `package ${pkg};\n\npublic enum ${pascal(e.name)} {\n    ${values.join(',\n    ')}\n}\n` });
  }
  return files;
}

/* ------------------------------------------------------------------ Laravel */

/** tables ordered parents first (a table its foreign keys point at comes before it) */
export function parentsFirst(ast: DbmlAst): TableAst[] {
  const rels = relations(ast).filter((r) => !r.manyToMany && !r.poly);
  const out: TableAst[] = [];
  const visit = (t: TableAst, stack: Set<TableAst>) => {
    if (out.includes(t) || stack.has(t)) return;
    stack.add(t);
    for (const r of rels) if (r.child === t && r.parent !== t) visit(r.parent, stack);
    out.push(t);
  };
  for (const t of ast.tables) visit(t, new Set());
  return out;
}

/** one column as a Blueprint call: $table->string('email', 120)->unique() */
export function laravelColumn(c: ColumnAst, ast: DbmlAst, t: TableAst, pkSingle: boolean): string | undefined {
  const type = c.type.toLowerCase().trim();
  const unsigned = /\bunsigned\b/.test(type);
  const base = type.replace(/\s+(unsigned|signed|zerofill)\b/g, '');
  const n = phpStr(c.name);
  const en = enumFor(ast, c.type);
  let call: string;
  let m: RegExpExecArray | null;
  if (c.increment && pkSingle && c.pk) {
    if (c.name === 'id' && /^(bigint|int8|bigserial)$/.test(base)) return '$table->id();';
    call = /^(bigint|int8|bigserial)$/.test(base) ? `bigIncrements(${n})` : /^(smallint|int2)$/.test(base) ? `smallIncrements(${n})` : /^tinyint/.test(base) ? `tinyIncrements(${n})` : `increments(${n})`;
    return `$table->${call}${c.note ? `->comment(${phpStr(c.note)})` : ''};`;
  }
  if (en) call = `enum(${n}, [${en.values.map((v) => phpStr(v.name)).join(', ')}])`;
  else if (/^(bigint|int8|bigserial|long)$/.test(base)) call = `${unsigned ? 'unsignedBigInteger' : 'bigInteger'}(${n})`;
  else if (/^(int|integer|int4|serial)$/.test(base)) call = `${unsigned ? 'unsignedInteger' : 'integer'}(${n})`;
  else if (/^mediumint$/.test(base)) call = `${unsigned ? 'unsignedMediumInteger' : 'mediumInteger'}(${n})`;
  else if (/^(smallint|int2)$/.test(base)) call = `${unsigned ? 'unsignedSmallInteger' : 'smallInteger'}(${n})`;
  else if (/^tinyint\(1\)$|^(bool|boolean|bit)$/.test(base)) call = `boolean(${n})`;
  else if (/^tinyint/.test(base)) call = `${unsigned ? 'unsignedTinyInteger' : 'tinyInteger'}(${n})`;
  else if ((m = /^(?:n?varchar|character varying|varchar2)\((\d+)\)$/.exec(base))) call = `string(${n}, ${m[1]})`;
  else if (/^(n?varchar|string|character varying|varchar2)$/.test(base)) call = `string(${n})`;
  else if ((m = /^n?char(?:acter)?\((\d+)\)$/.exec(base))) call = `char(${n}, ${m[1]})`;
  else if (/^(text|clob|ntext)$/.test(base)) call = `text(${n})`;
  else if (/^mediumtext$/.test(base)) call = `mediumText(${n})`;
  else if (/^longtext$/.test(base)) call = `longText(${n})`;
  else if ((m = /^(?:decimal|numeric|number)\((\d+)\s*,\s*(\d+)\)$/.exec(base))) call = `decimal(${n}, ${m[1]}, ${m[2]})`;
  else if ((m = /^(?:decimal|numeric|number)\((\d+)\)$/.exec(base))) call = `decimal(${n}, ${m[1]}, 0)`;
  else if (/^(decimal|numeric|money|number)$/.test(base)) call = `decimal(${n})`;
  else if (/^(float|real|float4)$/.test(base)) call = `float(${n})`;
  else if (/^(double|double precision|float8)$/.test(base)) call = `double(${n})`;
  else if (/^date$/.test(base)) call = `date(${n})`;
  else if (/^(time|time without time zone)$/.test(base)) call = `time(${n})`;
  else if (/^(timestamptz|timestamp with time zone)$/.test(base)) call = `timestampTz(${n})`;
  else if (/^(datetime|datetime2)$/.test(base)) call = `dateTime(${n})`;
  else if (/^timestamp/.test(base)) call = `timestamp(${n})`;
  else if (/^json$/.test(base)) call = `json(${n})`;
  else if (/^jsonb$/.test(base)) call = `jsonb(${n})`;
  else if (/^(uuid|uniqueidentifier)$/.test(base)) call = `uuid(${n})`;
  else if (/^(bytea|blob|binary|varbinary|longblob)/.test(base)) call = `binary(${n})`;
  else if (/^(inet|ipaddress)$/.test(base)) call = `ipAddress(${n})`;
  else if (/^year$/.test(base)) call = `year(${n})`;
  else call = `addColumn(${phpStr(c.type)}, ${n})`;
  const mods: string[] = [];
  if (c.pk && pkSingle) mods.push('primary()');
  if (!c.notNull && !c.pk) mods.push('nullable()');
  if (c.unique && !c.pk) mods.push('unique()');
  if (c.default !== undefined) {
    const d = literal(c.default);
    if (d.expr && /^(now\(\)|current_timestamp)$/i.test(d.expr)) mods.push('useCurrent()');
    else if (d.expr) mods.push(`default(DB::raw(${phpStr(d.expr)}))`);
    else mods.push(`default(${d.str !== undefined ? phpStr(d.str) : d.bool !== undefined ? String(d.bool) : d.num})`);
  }
  if (c.note) mods.push(`comment(${phpStr(c.note)})`);
  void t;
  return `$table->${call}${mods.map((x) => '->' + x).join('')};`;
}

/** the Blueprint lines of one table (without the foreign keys; `foreignIds`: key columns written as
 *  foreignId(…)->constrained(…) instead, with what follows constrained) */
export function laravelTableBody(t: TableAst, ast: DbmlAst, foreignIds = new Map<string, string>()): string[] {
  const cols = own(t);
  const pk = pkOf(t);
  const has = (n: string) => cols.some((c) => c.name === n && /^(timestamp|datetime)/i.test(c.type));
  const stamps = has('created_at') && has('updated_at');
  const soft = cols.some((c) => c.name === 'deleted_at' && /^(timestamp|datetime)/i.test(c.type) && !c.notNull);
  const lines: string[] = [];
  for (const c of cols) {
    if (stamps && (c.name === 'created_at' || c.name === 'updated_at')) { if (c.name === 'created_at') lines.push('$table->timestamps();'); continue; }
    if (soft && c.name === 'deleted_at') { lines.push('$table->softDeletes();'); continue; }
    const fid = foreignIds.get(c.name);
    if (fid !== undefined) { lines.push(`$table->foreignId(${phpStr(c.name)})${!c.notNull ? '->nullable()' : ''}${c.note ? `->comment(${phpStr(c.note)})` : ''}${fid};`); continue; }
    const l = laravelColumn(c, ast, t, pk.length === 1);
    if (l) lines.push(l);
  }
  if (stamps && !lines.includes('$table->timestamps();')) lines.push('$table->timestamps();');
  if (pk.length > 1) lines.push(`$table->primary([${pk.map(phpStr).join(', ')}]);`);
  for (const ix of t.indexes.filter((x) => !x.pk && x.columns.every((c) => c.name))) {
    lines.push(`$table->${ix.unique ? 'unique' : 'index'}([${ix.columns.map((c) => phpStr(c.name!)).join(', ')}]${ix.name ? ', ' + phpStr(ix.name) : ''});`);
  }
  if (t.note) lines.push(`$table->comment(${phpStr(t.note)});`);
  return lines;
}

/** ->cascadeOnDelete() and the like, for a relationship's delete / update settings */
function laravelActions(r: Rel) {
  const act = (k: string) => r.ref.settings.find((s) => s.key === k)?.value.toLowerCase();
  const del = act('delete'), upd = act('update');
  let l = '';
  if (del) l += del === 'cascade' ? '->cascadeOnDelete()' : del === 'set null' ? '->nullOnDelete()' : del === 'restrict' ? '->restrictOnDelete()' : `->onDelete(${phpStr(del)})`;
  if (upd) l += upd === 'cascade' ? '->cascadeOnUpdate()' : `->onUpdate(${phpStr(upd)})`;
  return l;
}
/** key columns that read as foreignId('user_id')->constrained('users'): bigint, one column, to an id */
export function laravelForeignIds(t: TableAst, ast: DbmlAst, made: Set<TableAst>): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of relations(ast)) {
    if (r.child !== t || r.manyToMany || r.poly || r.cols.length !== 1 || r.parentCols[0] !== 'id' || !(made.has(r.parent) || r.parent === t)) continue;
    const c = t.columns.find((x) => x.name === r.cols[0]);
    if (!c || c.pk || !/^(bigint|int8)( unsigned)?$/i.test(c.type) || out.has(c.name)) continue;
    const on = (r.parent.schema !== 'public' ? r.parent.schema + '.' : '') + r.parent.name;
    out.set(c.name, `->constrained(${phpStr(on)})${laravelActions(r)}`);
  }
  return out;
}

/** foreign-key lines for the relationships a table holds (but the columns in `skip`) */
export function laravelForeignKeys(t: TableAst, ast: DbmlAst, skip = new Set<string>()): string[] {
  const out: string[] = [];
  for (const r of relations(ast)) {
    if (r.child !== t || r.manyToMany || r.poly || (r.cols.length === 1 && skip.has(r.cols[0]))) continue;
    const on = (r.parent.schema !== 'public' ? r.parent.schema + '.' : '') + r.parent.name;
    let l = `$table->foreign([${r.cols.map(phpStr).join(', ')}])->references([${r.parentCols.map(phpStr).join(', ')}])->on(${phpStr(on)})`;
    if (r.cols.length === 1) l = `$table->foreign(${phpStr(r.cols[0])})->references(${phpStr(r.parentCols[0])})->on(${phpStr(on)})`;
    out.push(l + laravelActions(r) + ';');
  }
  return out;
}

const tname = (t: TableAst) => (t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name);
const indent = (lines: string[], n: number) => lines.map((l) => ' '.repeat(n) + l);

/** One migration that creates the whole schema (Laravel 10+ anonymous class). */
export function toLaravelMigration(ast: DbmlAst): string {
  const order = parentsFirst(ast);
  const made = new Set<TableAst>();
  const later: [TableAst, string[]][] = [];
  const up: string[] = [];
  for (const t of order) {
    const ids = laravelForeignIds(t, ast, made);
    const body = laravelTableBody(t, ast, ids);
    const fks = laravelForeignKeys(t, ast, new Set(ids.keys()));
    // keys to tables made already go inline; the rest after every table exists
    const rels = relations(ast).filter((r) => r.child === t && !r.manyToMany && !r.poly);
    const ready = rels.every((r) => made.has(r.parent) || r.parent === t);
    up.push(`Schema::create(${phpStr(tname(t))}, function (Blueprint $table) {`, ...indent([...body, ...(ready ? fks : [])], 4), '});', '');
    if (!ready && fks.length) later.push([t, fks]);
    made.add(t);
  }
  for (const [t, fks] of later) up.push(`Schema::table(${phpStr(tname(t))}, function (Blueprint $table) {`, ...indent(fks, 4), '});', '');
  // many-to-many: the join table
  for (const r of relations(ast).filter((x) => x.manyToMany)) {
    const jt = `${r.child.name}_${r.parent.name}`;
    const a = `${r.child.name}_${r.cols[0]}`, b = `${r.parent.name}_${r.parentCols[0]}`;
    up.push(`Schema::create(${phpStr(jt)}, function (Blueprint $table) {`, ...indent([`$table->foreignId(${phpStr(a)})->constrained(${phpStr(tname(r.child))}, ${phpStr(r.cols[0])})->cascadeOnDelete();`, `$table->foreignId(${phpStr(b)})->constrained(${phpStr(tname(r.parent))}, ${phpStr(r.parentCols[0])})->cascadeOnDelete();`, `$table->primary([${phpStr(a)}, ${phpStr(b)}]);`], 4), '});', '');
  }
  const down = [...relations(ast).filter((x) => x.manyToMany).map((r) => `Schema::dropIfExists(${phpStr(`${r.child.name}_${r.parent.name}`)});`), ...[...order].reverse().map((t) => `Schema::dropIfExists(${phpStr(tname(t))});`)];
  return phpMigration(up, down, 'create the schema');
}

export function phpMigration(up: string[], down: string[], what: string): string {
  const uses = ['Illuminate\\Database\\Migrations\\Migration', 'Illuminate\\Database\\Schema\\Blueprint', 'Illuminate\\Support\\Facades\\Schema'];
  if ([...up, ...down].some((l) => l.includes('DB::'))) uses.push('Illuminate\\Support\\Facades\\DB');
  return ['<?php', '', ...uses.sort().map((u) => `use ${u};`), '', `// Generated by Iso Draw Studio: ${what}`, 'return new class extends Migration', '{',
    '    public function up(): void', '    {', ...indent(trimEnd(up), 8), '    }', '', '    public function down(): void', '    {', ...indent(trimEnd(down), 8), '    }', '};', ''].join('\n').replace(/[ \t]+\n/g, '\n');
}
const trimEnd = (lines: string[]) => { const l = [...lines]; while (l.length && !l[l.length - 1].trim()) l.pop(); return l; };

/** Eloquent models: one per table, with $table, keys, $fillable, $casts and relations. */
export function toEloquent(ast: DbmlAst, namespace = 'App\\Models'): CodeFile[] {
  const rels = relations(ast);
  const names = new Map(ast.tables.map((t) => [t, entityName(t)]));
  const files: CodeFile[] = [];
  const polyNames = new Map<string, string>(); // child.id column → morph name
  for (const r of rels) if (r.poly) polyNames.set(`${tname(r.child)}.${r.cols[0]}`, r.cols[0].replace(/_id$/i, ''));
  for (const t of ast.tables) {
    const cls = names.get(t)!;
    const cols = own(t);
    const pk = pkOf(t);
    const uses = new Set<string>(['Illuminate\\Database\\Eloquent\\Model']);
    const body: string[] = [];
    const defaultTable = snake(plural(cls));
    if (tname(t) !== defaultTable) body.push(`protected $table = ${phpStr(tname(t))};`);
    if (pk.length === 1 && pk[0] !== 'id') body.push(`protected $primaryKey = ${phpStr(pk[0])};`);
    const pkCol = cols.find((c) => c.name === pk[0]);
    if (pk.length === 1 && pkCol && !pkCol.increment) {
      body.push('public $incrementing = false;');
      if (!/int|serial|number/i.test(pkCol.type)) body.push("protected $keyType = 'string';");
    }
    if (pk.length > 1) body.push(`// composite primary key (${pk.join(', ')}): Eloquent works with one key — use a package or query by the columns`, 'public $incrementing = false;');
    if (!(cols.some((c) => c.name === 'created_at') && cols.some((c) => c.name === 'updated_at'))) body.push('public $timestamps = false;');
    if (cols.some((c) => c.name === 'deleted_at')) { uses.add('Illuminate\\Database\\Eloquent\\SoftDeletes'); body.unshift('use SoftDeletes;', ''); }
    const fill = cols.filter((c) => !c.increment && !['created_at', 'updated_at', 'deleted_at'].includes(c.name) && !/password|remember_token/i.test(c.name) || /password/i.test(c.name) && !c.increment);
    body.push(`protected $fillable = [${fill.map((c) => phpStr(c.name)).join(', ')}];`);
    const hidden = cols.filter((c) => /password|remember_token|secret|token$/i.test(c.name));
    if (hidden.length) body.push(`protected $hidden = [${hidden.map((c) => phpStr(c.name)).join(', ')}];`);
    const casts: string[] = [];
    for (const c of cols) {
      const ty = c.type.toLowerCase();
      const en = enumFor(ast, c.type);
      const cast = en ? undefined : /^tinyint\(1\)$|^(bool|boolean|bit)$/.test(ty) ? 'boolean' : /^(json|jsonb)$/.test(ty) ? 'array'
        : /^(decimal|numeric)\(\d+\s*,\s*(\d+)\)$/.test(ty) ? `decimal:${/,\s*(\d+)\)/.exec(ty)![1]}` : /^date$/.test(ty) ? 'date'
          : /^(timestamp|timestamptz|datetime)/.test(ty) && !['created_at', 'updated_at', 'deleted_at'].includes(c.name) ? 'datetime' : /password/i.test(c.name) ? 'hashed' : undefined;
      if (cast) casts.push(`${phpStr(c.name)} => ${phpStr(cast)}`);
    }
    if (casts.length) body.push('', 'protected function casts(): array', '{', `    return [${casts.length > 2 ? '\n        ' + casts.join(',\n        ') + ',\n    ' : casts.join(', ')}];`, '}');
    // relations
    const taken = new Set<string>();
    const method = (name: string, ret: string, line: string) => {
      if (taken.has(name)) return; taken.add(name);
      uses.add(`Illuminate\\Database\\Eloquent\\Relations\\${ret}`);
      body.push('', `public function ${name}(): ${ret}`, '{', `    return ${line};`, '}');
    };
    for (const r of rels) {
      const parentCls = names.get(r.parent)!, childCls = names.get(r.child)!;
      if (r.poly) {
        const morph = polyNames.get(`${tname(r.child)}.${r.cols[0]}`)!;
        if (r.child === t) method(camel(morph), 'MorphTo', '$this->morphTo()');
        if (r.parent === t) method(camel(plural(entityName(r.child))), 'MorphMany', `$this->morphMany(${childCls}::class, ${phpStr(morph)})`);
        continue;
      }
      if (r.manyToMany) {
        const jt = `${r.child.name}_${r.parent.name}`;
        if (r.child === t) method(camel(plural(parentCls)), 'BelongsToMany', `$this->belongsToMany(${parentCls}::class, ${phpStr(jt)}, ${phpStr(`${r.child.name}_${r.cols[0]}`)}, ${phpStr(`${r.parent.name}_${r.parentCols[0]}`)})`);
        if (r.parent === t) method(camel(plural(childCls)), 'BelongsToMany', `$this->belongsToMany(${childCls}::class, ${phpStr(jt)}, ${phpStr(`${r.parent.name}_${r.parentCols[0]}`)}, ${phpStr(`${r.child.name}_${r.cols[0]}`)})`);
        continue;
      }
      if (r.cols.length !== 1) continue;
      const fk = r.cols[0], owner = r.parentCols[0];
      const ownerArg = owner && owner !== 'id' ? `, ${phpStr(owner)}` : '';
      if (r.child === t) method(camel(fk.replace(/_id$/i, '') || parentCls), 'BelongsTo', `$this->belongsTo(${parentCls}::class, ${phpStr(fk)}${ownerArg})`);
      if (r.parent === t && r.child !== t) {
        const name = r.oneToOne ? camel(childCls) : camel(plural(childCls));
        const alt = `${name}By${pascal(fk.replace(/_id$/i, ''))}`;
        method(taken.has(name) ? alt : name, r.oneToOne ? 'HasOne' : 'HasMany', `$this->${r.oneToOne ? 'hasOne' : 'hasMany'}(${childCls}::class, ${phpStr(fk)}${ownerArg})`);
      }
    }
    const usesLine = [...uses].sort().map((u) => `use ${u};`);
    const text = ['<?php', '', `namespace ${namespace};`, '', ...usesLine, '', ...(t.note ? [`/** ${t.note.replace(/\*\//g, '* /').replace(/\n/g, ' ')} */`] : []), `class ${cls} extends Model`, '{', ...indent(body, 4), '}', ''].join('\n').replace(/[ \t]+\n/g, '\n');
    files.push({ path: `app/Models/${cls}.php`, text });
  }
  return files;
}
