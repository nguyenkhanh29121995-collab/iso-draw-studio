/** SQL DDL (PostgreSQL, MySQL, SQL Server, Oracle, SQLite) → DBML: tables, column types and constraints,
 *  composite keys, foreign keys (inline, table-level, ALTER TABLE), indexes, enums, comments. */
import { columnLine, quoteName, quoteString, refLine, tableName, type ColumnSpec, type RefSpec } from './print';

interface Table { schema?: string; name: string; note?: string; columns: (ColumnSpec & { enum?: string })[]; indexes: string[]; /** table settings: tablespace, partition_by, synonym */ props?: string[] }

const unq = (s: string) => s.trim().replace(/^[`"[]|[`"\]]$/g, '');
const nameParts = (s: string) => (s.match(/"[^"]*"|`[^`]*`|\[[^\]]*\]|[^.\s]+/g) ?? []).map(unq);
/** split on commas that are not inside parentheses or quotes */
function splitTop(s: string): string[] {
  const out: string[] = []; let depth = 0, cur = '', quote = '';
  for (const ch of s) {
    if (quote) { cur += ch; if (ch === quote) quote = ''; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; cur += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
const list = (s: string) => splitTop(s).map(unq);
const sqlString = (s: string) => s.replace(/^'|'$/g, '').replace(/''/g, "'");

/** text from the first "(" to its matching ")" (exclusive), and where it ended */
function parens(src: string, from: number): { inner: string; end: number } | null {
  const open = src.indexOf('(', from);
  if (open < 0) return null;
  let depth = 0, quote = '';
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') { depth--; if (depth === 0) return { inner: src.slice(open + 1, i), end: i + 1 }; }
  }
  return null;
}

const STOP = /^(not|null|default|primary|unique|references|auto_increment|autoincrement|identity|generated|check|comment|constraint|collate|character|charset|on|key|enable|disable|visible|invisible)$/i;

/** Oracle's types as the DBML everybody reads (VARCHAR2 → varchar, NUMBER(p,s) → integer / bigint / decimal…) */
export function normalizeType(ty: string, rest = ''): string {
  const x = ty.replace(/\s+(byte|char)\s*\)/gi, ')').replace(/\s+/g, ' ').trim();
  const l = x.toLowerCase();
  let m: RegExpExecArray | null;
  if ((m = /^n?varchar2\s*\((\d+)\)$/.exec(l))) return `varchar(${m[1]})`;
  if (/^n?varchar2$/.test(l)) return 'varchar';
  if ((m = /^number\s*\((\d+)(?:\s*,\s*(-?\d+))?\)$/.exec(l))) {
    const p = +m[1], sc = m[2] ? +m[2] : 0;
    if (sc > 0) return `decimal(${p},${sc})`;
    if (p === 1 && /check\s*\([^)]*\bin\s*\(\s*0\s*,\s*1\s*\)/i.test(rest)) return 'boolean';
    return p <= 5 ? 'smallint' : p <= 10 ? 'integer' : p <= 19 ? 'bigint' : `decimal(${p})`;
  }
  if (l === 'number') return 'numeric';
  if (/^n?clob$|^long$/.test(l)) return 'text';
  if (l === 'binary_double') return 'double';
  if (l === 'binary_float') return 'float';
  if (/^timestamp\s*(\(\d+\))?\s+with\s+(local\s+)?time\s+zone$/.test(l)) return 'timestamptz';
  if (/^timestamp\s*\(\d+\)$/.test(l)) return 'timestamp';
  if (l === 'raw(16)') return 'uuid';
  if (/^raw\(\d+\)$|^long raw$/.test(l)) return 'blob';
  if (/^interval day( \(\d+\))? to second( \(\d+\))?$/.test(l)) return 'interval';
  if (l === 'xmltype') return 'xml';
  return x === x.toUpperCase() ? l : x; // INT, TIMESTAMP… as DBML writes them
}

export function sqlToDbml(source: string): string {
  const src = source.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*GO\s*$/gim, ';');
  const tables = new Map<string, Table>();
  const enums = new Map<string, string[]>();
  const refs: RefSpec[] = [];
  const key = (parts: string[]) => parts.join('.').toLowerCase();
  const tableFor = (parts: string[]) => tables.get(key(parts)) ?? tables.get(key(parts.slice(-1))) ?? [...tables.values()].find((t) => t.name.toLowerCase() === parts[parts.length - 1].toLowerCase());
  const ends = (parts: string[]) => ({ schema: parts.length > 1 && !/^(public|dbo)$/i.test(parts[parts.length - 2]) ? parts[parts.length - 2] : undefined, table: parts[parts.length - 1] });
  const fkAction = (s: string) => {
    const out: string[] = [];
    const d = /on\s+delete\s+(cascade|restrict|set\s+null|set\s+default|no\s+action)/i.exec(s); if (d) out.push(`delete: ${d[1].toLowerCase().replace(/\s+/g, ' ')}`);
    const u = /on\s+update\s+(cascade|restrict|set\s+null|set\s+default|no\s+action)/i.exec(s); if (u) out.push(`update: ${u[1].toLowerCase().replace(/\s+/g, ' ')}`);
    return out;
  };

  // CREATE TYPE x AS ENUM (…)
  for (const m of src.matchAll(/create\s+type\s+([\w."`[\]]+)\s+as\s+enum\s*\(([^)]*)\)/gi)) enums.set(nameParts(m[1]).pop()!, list(m[2]).map(sqlString));

  // CREATE TABLE
  const createRe = /create\s+(?:or\s+replace\s+)?(?:temporary\s+|temp\s+)?table\s+(?:if\s+not\s+exists\s+)?((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[\w$]+)(?:\s*\.\s*(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[\w$]+))*)\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = createRe.exec(src))) {
    const parts = nameParts(m[1]);
    const body = parens(src, m.index + m[0].length - 1);
    if (!body) break;
    const tail = /^[^;]*/.exec(src.slice(body.end))?.[0] ?? '';
    const t: Table = { ...ends(parts), name: parts[parts.length - 1], columns: [], indexes: [] };
    const tc = /comment\s*=?\s*'((?:[^']|'')*)'/i.exec(tail); if (tc) t.note = sqlString(tc[1]);
    // Oracle / PostgreSQL storage: TABLESPACE x, PARTITION BY …
    const props: string[] = [];
    const ts = /\btablespace\s+("?[\w$#]+"?)/i.exec(tail); if (ts) props.push(`tablespace: ${quoteString(unq(ts[1]))}`);
    const pb = /\bpartition\s+by\s+([\s\S]*?)\s*(?:\btablespace\b[\s\S]*)?$/i.exec(tail); if (pb && pb[1].trim()) props.push(`partition_by: ${quoteString(pb[1].trim().replace(/\s+/g, ' '))}`);
    if (props.length) t.props = props;
    tables.set(key(parts), t);
    for (const def of splitTop(body.inner)) {
      let mm: RegExpExecArray | null;
      if ((mm = /^(?:constraint\s+\S+\s+)?primary\s+key\s*(?:clustered\s*|nonclustered\s*)?\(([^)]*)\)/i.exec(def))) {
        const cols = list(mm[1].replace(/\s+(asc|desc)\b/gi, ''));
        if (cols.length === 1) { const c = t.columns.find((x) => x.name === cols[0]); if (c) c.pk = true; }
        else t.indexes.push(`(${cols.map(quoteName).join(', ')}) [pk]`);
        continue;
      }
      if ((mm = /^(?:constraint\s+(\S+)\s+)?foreign\s+key\s*\(([^)]*)\)\s*references\s+([^\s(]+(?:\s*\.\s*[^\s(]+)*)\s*\(([^)]*)\)(.*)$/is.exec(def))) {
        refs.push({ from: { ...ends(parts), table: t.name, columns: list(mm[2]) }, to: { ...ends(nameParts(mm[3])), columns: list(mm[4]) }, op: '>', name: mm[1] ? unq(mm[1]) : undefined, settings: fkAction(mm[5]) });
        continue;
      }
      if ((mm = /^(?:constraint\s+(\S+)\s+)?unique(?:\s+(?:key|index))?\s*(\S+)?\s*\(([^)]*)\)/i.exec(def))) {
        const cols = list(mm[3]);
        const nm = mm[1] ?? (mm[2] && !mm[2].startsWith('(') ? mm[2] : undefined);
        if (cols.length === 1 && !nm) { const c = t.columns.find((x) => x.name === cols[0]); if (c) { c.unique = true; continue; } }
        t.indexes.push(`(${cols.map(quoteName).join(', ')}) [unique${nm ? `, name: ${quoteString(unq(nm))}` : ''}]`);
        continue;
      }
      if ((mm = /^(?:fulltext\s+|spatial\s+)?(?:key|index)\s+(\S+)\s*\(([^)]*)\)/i.exec(def))) { t.indexes.push(`(${list(mm[2].replace(/\(\d+\)/g, '')).map(quoteName).join(', ')}) [name: ${quoteString(unq(mm[1]))}]`); continue; }
      if (/^(constraint|check|exclude|period)\b/i.test(def)) continue;
      // a column: name, type words, then constraints
      const words = def.match(/'(?:[^']|'')*'|"[^"]*"|`[^`]*`|\[[^\]]*\]|\([^()]*(?:\([^()]*\)[^()]*)*\)|[^\s(]+/g) ?? [];
      if (words.length < 2) continue;
      const col: ColumnSpec & { enum?: string } = { name: unq(words[0]!), type: '' };
      let i = 1; const type: string[] = [];
      while (i < words.length && !(STOP.test(words[i]) && !(/^character$/i.test(words[i]) && !/^set$/i.test(words[i + 1] ?? '')))) { type.push(words[i]); i++; }
      let ty = type.join(' ').replace(/\s+\(/g, '(');
      const enumM = /^enum\s*\((.*)\)$/i.exec(ty);
      if (enumM) { const en = `${t.name}_${col.name}`; enums.set(en, list(enumM[1]).map(sqlString)); ty = en; }
      const serial = /^(small|big)?serial$/i.exec(ty);
      if (serial) { col.increment = true; ty = serial[1] ? serial[1].toLowerCase() + 'int' : 'int'; }
      const rest = words.slice(i).join(' ');
      // MySQL's unsigned / zerofill stay part of the type (DBML reads "int unsigned")
      const mods = (/\b(unsigned|zerofill)\b/gi.test(ty) ? ty.match(/\b(unsigned|zerofill)\b/gi)!.map((m) => m.toLowerCase()) : []);
      col.type = (normalizeType(unq(ty.replace(/\b(unsigned|zerofill)\b/gi, '').trim()), rest) || 'varchar') + mods.map((m) => ' ' + m).join('');
      // CHECK (col IN ('a', 'b')): an enum (how Oracle and SQL Server write one)
      const inList = new RegExp(`check\\s*\\(\\s*["\\[\`]?${col.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["\\]\`]?\\s+in\\s*\\(([^)]*)\\)\\s*\\)`, 'i').exec(rest);
      if (inList && /^\s*'/.test(inList[1]) && !enumM) { const en = `${t.name}_${col.name}`; enums.set(en, list(inList[1]).map(sqlString)); col.type = en; }
      if (/\bprimary\s+key\b/i.test(rest)) col.pk = true;
      if (/\bnot\s+null\b/i.test(rest)) col.notNull = true;
      if (/\bunique\b/i.test(rest)) col.unique = true;
      if (/\b(auto_increment|autoincrement|identity|generated\s+(always|by\s+default(\s+on\s+null)?)\s+as\s+identity)\b/i.test(rest)) col.increment = true;
      // Oracle 12c: DEFAULT a_seq.NEXTVAL is a counter too
      if (/\bdefault\s+[\w$."]+\.nextval\b/i.test(rest)) col.increment = true;
      const def2 = /(?<!\bby\s+)\bdefault\s+(?!on\s+null\b|as\s+identity\b)('(?:[^']|'')*'|\([^()]*(?:\([^()]*\)[^()]*)*\)|[^\s,]+(?:\(\))?)/i.exec(rest);
      if (def2 && !/\.nextval$/i.test(def2[1])) {
        const v = def2[1];
        col.default = v.startsWith("'") ? quoteString(sqlString(v)) : /^-?\d+(\.\d+)?$/.test(v) || /^(true|false|null)$/i.test(v) ? v.toLowerCase()
          // "now" in every dialect's words (Oracle SYSDATE / SYSTIMESTAMP, SQL Server GETDATE()…)
          : /^\(?\s*(sysdate|systimestamp|current_timestamp|getdate\(\)|sysdatetime\(\)|now\(\))\s*\)?$/i.test(v) ? '`now()`'
            : '`' + v.replace(/^\((.*)\)$/, '$1') + '`';
        if (col.type === 'boolean' && /^[01]$/.test(col.default)) col.default = col.default === '1' ? 'true' : 'false';
      }
      const cm = /\bcomment\s+'((?:[^']|'')*)'/i.exec(rest); if (cm) col.note = sqlString(cm[1]);
      const ref = /\breferences\s+([^\s(]+(?:\s*\.\s*[^\s(]+)*)\s*(?:\(([^)]*)\))?(.*)$/i.exec(rest);
      if (ref) refs.push({ from: { ...ends(parts), table: t.name, columns: [col.name] }, to: { ...ends(nameParts(ref[1])), columns: ref[2] ? list(ref[2]) : ['id'] }, op: '>', settings: fkAction(ref[3]) });
      t.columns.push(col);
    }
  }
  if (!tables.size) throw new Error('No CREATE TABLE statements found.');

  // ALTER TABLE … ADD … FOREIGN KEY / PRIMARY KEY
  for (const a of src.matchAll(/alter\s+table\s+(?:only\s+)?([^\s]+(?:\s*\.\s*[^\s]+)*)\s+(?:with\s+(?:no)?check\s+)?add\s+(?:constraint\s+(\S+)\s+)?(foreign\s+key|primary\s+key)\s*\(([^)]*)\)([^;]*)/gi)) {
    const parts = nameParts(a[1]), t = tableFor(parts);
    if (!t) continue;
    if (/^primary/i.test(a[3])) { const cols = list(a[4]); if (cols.length === 1) { const c = t.columns.find((x) => x.name === cols[0]); if (c) c.pk = true; } else t.indexes.push(`(${cols.map(quoteName).join(', ')}) [pk]`); continue; }
    const r = /references\s+([^\s(]+(?:\s*\.\s*[^\s(]+)*)\s*\(([^)]*)\)(.*)/is.exec(a[5]);
    if (r) refs.push({ from: { schema: t.schema, table: t.name, columns: list(a[4]) }, to: { ...ends(nameParts(r[1])), columns: list(r[2]) }, op: '>', name: a[2] ? unq(a[2]) : undefined, settings: fkAction(r[3]) });
  }
  // CREATE INDEX
  for (const ix of src.matchAll(/create\s+(unique\s+)?(?:clustered\s+|nonclustered\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(\S+)\s+on\s+(?:only\s+)?([^\s(]+(?:\s*\.\s*[^\s(]+)*)\s*(?:using\s+(\w+)\s*)?\(([^;]*?)\)\s*(?:using\s+(\w+))?\s*(?:;|$)/gim)) {
    const t = tableFor(nameParts(ix[3])); if (!t) continue;
    const cols = splitTop(ix[5]).map((c) => { const mm = /^([`"[]?[\w$]+[`"\]]?)(?:\s+(asc|desc))?$/i.exec(c.trim()); return mm ? quoteName(unq(mm[1])) + (mm[2] ? ` [${mm[2].toLowerCase()}]` : '') : '`' + c.trim() + '`'; });
    const settings = [ix[1] ? 'unique' : '', `name: ${quoteString(unq(ix[2]))}`, ix[4] || ix[6] ? `type: ${(ix[4] || ix[6]).toLowerCase()}` : ''].filter(Boolean);
    t.indexes.push(`(${cols.join(', ')}) [${settings.join(', ')}]`);
  }
  // Oracle 11g counters: a BEFORE INSERT trigger that puts a sequence's NEXTVAL into a column
  for (const tr of source.matchAll(/create\s+(?:or\s+replace\s+)?trigger\s+\S+\s+before\s+insert\s+on\s+(\S+)[\s\S]*?(?:select\s+[\w$."]+\.nextval\s+into\s+:new\.("?[\w$#]+"?)|:new\.("?[\w$#]+"?)\s*:=\s*[\w$."]+\.nextval)/gi)) {
    const t = tableFor(nameParts(tr[1]));
    const col = t?.columns.find((c) => c.name.toLowerCase() === unq(tr[2] ?? tr[3]).toLowerCase());
    if (col) col.increment = true;
  }
  // CREATE [PUBLIC] SYNONYM s FOR t
  for (const sy of src.matchAll(/create\s+(?:or\s+replace\s+)?(public\s+)?synonym\s+(\S+)\s+for\s+([^\s;]+)/gi)) {
    const t = tableFor(nameParts(sy[3]));
    if (t) (t.props ??= []).push(`synonym: ${quoteString(sy[1] ? 'public' : unq(nameParts(sy[2]).pop()!))}`);
  }
  // COMMENT ON TABLE / COLUMN
  for (const c of src.matchAll(/comment\s+on\s+(table|column)\s+([^\s]+(?:\s*\.\s*[^\s]+)*)\s+is\s+'((?:[^']|'')*)'/gi)) {
    const parts = nameParts(c[2]);
    if (c[1].toLowerCase() === 'table') { const t = tableFor(parts); if (t) t.note = sqlString(c[3]); }
    else { const t = tableFor(parts.slice(0, -1)); const col = t?.columns.find((x) => x.name === parts[parts.length - 1]); if (col) col.note = sqlString(c[3]); }
  }

  const out: string[] = [];
  for (const [name, values] of enums) out.push(`Enum ${quoteName(name)} {\n${values.map((v) => '  ' + (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(v) ? v : `"${v.replace(/"/g, '\\"')}"`)).join('\n')}\n}\n`);
  for (const t of tables.values()) {
    const list = [...(t.note ? [`note: ${quoteString(t.note)}`] : []), ...(t.props ?? [])];
    const settings = list.length ? ` [${list.join(', ')}]` : '';
    const body = t.columns.map((c) => '  ' + columnLine(c));
    if (t.indexes.length) body.push('', '  indexes {', ...t.indexes.map((x) => '    ' + x), '  }');
    out.push(`Table ${tableName(t.schema, t.name)}${settings} {\n${body.join('\n')}\n}\n`);
  }
  for (const r of refs) {
    // point at real tables (the referenced name may be written with another case or schema)
    const to = tableFor([...(r.to.schema ? [r.to.schema] : []), r.to.table]);
    if (to) { r.to.table = to.name; r.to.schema = to.schema; }
    out.push(refLine(r));
  }
  return out.join('\n').trimEnd() + '\n';
}
