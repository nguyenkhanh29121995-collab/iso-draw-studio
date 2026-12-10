/**
 * Helpers that read the schema to write something for the user:
 *  - selectQuery: a SELECT over chosen tables, joined along their relationships (the shortest path
 *    through the other tables when they are not related directly), in the chosen SQL dialect;
 *  - sampleRecords: plausible sample rows for tables (names, emails, dates, money, enum values,
 *    keys that match their parent rows), written into the code as `records` blocks.
 * Pure.
 */
import { enumFor, findTable, polymorphicOf, refShape, type ColumnAst, type DbmlAst, type RefAst, type TableAst } from './parse';
import { quoteName, quoteString } from './print';
import type { Edit } from './refactor';
import type { Dialect } from './sql';

/* ------------------------------------------------------------------ SELECT … JOIN */

interface Link { to: TableAst; on: [string, string][]; ref: RefAst; /** we move from the key side to the referenced side */ toParent: boolean; nullable: boolean }

function graph(ast: DbmlAst) {
  const links = new Map<TableAst, Link[]>();
  const add = (a: TableAst, l: Link) => (links.get(a) ?? links.set(a, []).get(a)!).push(l);
  for (const r of ast.refs) {
    const [a, b] = r.ends.map((e) => findTable(ast, e.table));
    if (!a || !b || a === b) continue;
    const sh = refShape(r);
    const pairs = r.ends[0].columns.map((c, i): [string, string] => [c, r.ends[1].columns[i] ?? c]);
    const childIsA = sh.fk !== 'right';
    const fkCols = (childIsA ? r.ends[0] : r.ends[1]).columns, child = childIsA ? a : b;
    const nullable = fkCols.some((c) => !child.columns.find((x) => x.name === c)?.notNull);
    add(a, { to: b, on: pairs, ref: r, toParent: childIsA, nullable });
    add(b, { to: a, on: pairs.map(([x, y]) => [y, x]), ref: r, toParent: !childIsA, nullable });
  }
  return links;
}

/** the shortest path of links from any table of `from` to `target` */
function path(links: Map<TableAst, Link[]>, from: Set<TableAst>, target: TableAst): { at: TableAst; steps: Link[] } | undefined {
  const prev = new Map<TableAst, { at: TableAst; link: Link }>();
  const queue = [...from];
  const seen = new Set(from);
  while (queue.length) {
    const t = queue.shift()!;
    if (t === target) break;
    for (const l of links.get(t) ?? []) if (!seen.has(l.to)) { seen.add(l.to); prev.set(l.to, { at: t, link: l }); queue.push(l.to); }
  }
  if (!seen.has(target)) return undefined;
  const steps: Link[] = [];
  let cur = target;
  while (!from.has(cur)) { const p = prev.get(cur)!; steps.unshift(p.link); cur = p.at; }
  return { at: cur, steps };
}

export function selectQuery(ast: DbmlAst, chosen: TableAst[], dialect: Dialect, limit = 100): { sql: string; unreachable: string[] } {
  if (!chosen.length) return { sql: '', unreachable: [] };
  const q = (n: string) => (/^[a-z_][a-z0-9_]*$/.test(n) && !/^(user|order|group|table|select|from|where|key|index|level|comment|date|number|size)$/.test(n) ? n
    : dialect === 'mysql' ? '`' + n + '`' : dialect === 'mssql' ? `[${n}]` : `"${n}"`);
  const name = (t: TableAst) => (t.schema !== 'public' ? q(t.schema) + '.' : '') + q(t.name);
  // aliases: initials of the table name, made unique
  const used = new Set<string>(), alias = new Map<TableAst, string>();
  const aliasOf = (t: TableAst) => {
    let a = alias.get(t); if (a) return a;
    const base = t.name.split(/[_\s]+/).filter(Boolean).map((w) => w[0]).join('').toLowerCase().replace(/[^a-z]/g, '') || 't';
    a = base; let i = 2;
    while (used.has(a) || /^(as|on|or|in|is|by|to|do|if)$/.test(a)) a = base + i++;
    used.add(a); alias.set(t, a); return a;
  };
  const links = graph(ast);
  const first = chosen[0];
  const inQuery = new Set<TableAst>([first]);
  aliasOf(first);
  const joins: string[] = [];
  const unreachable: string[] = [];
  for (const target of chosen.slice(1)) {
    if (inQuery.has(target)) continue;
    const p = path(links, inQuery, target);
    if (!p) { unreachable.push(target.name); continue; }
    let at = p.at;
    for (const l of p.steps) {
      const a = aliasOf(at), b = aliasOf(l.to);
      const cond = l.on.map(([x, y]) => `${b}.${q(y)} = ${a}.${q(x)}`);
      const poly = polymorphicOf(l.ref);
      if (poly) {
        // the type column is on the key side
        const keySide = l.toParent ? a : b;
        cond.push(`${keySide}.${q(poly.typeColumn)} = '${poly.value.replace(/'/g, "''")}'`);
      }
      // to the referenced row through a required key: every row has one; otherwise keep rows without
      const kind = l.toParent && !l.nullable ? 'JOIN' : 'LEFT JOIN';
      joins.push(`${kind} ${name(l.to)} ${b} ON ${cond.join(' AND ')}`);
      inQuery.add(l.to); at = l.to;
    }
  }
  const cols = chosen.filter((t) => inQuery.has(t)).flatMap((t) => t.columns.filter((c) => !c.name.startsWith('~') && !c.name.includes('.') && !c.name.includes('[')).map((c) => `${aliasOf(t)}.${q(c.name)}`));
  const lines = [`SELECT${dialect === 'mssql' ? ` TOP ${limit}` : ''}`, '  ' + (cols.length ? cols.join(',\n  ') : '*'), `FROM ${name(first)} ${aliasOf(first)}`, ...joins];
  if (dialect === 'postgres' || dialect === 'mysql') lines.push(`LIMIT ${limit}`);
  if (dialect === 'oracle') lines.push(`FETCH FIRST ${limit} ROWS ONLY`);
  // Oracle 11g has no FETCH FIRST: ROWNUM over the query
  const body = dialect === 'oracle11' ? `SELECT * FROM (\n${lines.map((l) => '  ' + l).join('\n')}\n) WHERE ROWNUM <= ${limit}` : lines.join('\n');
  const sql = body + ';' + (unreachable.length ? `\n-- no relationship path to: ${unreachable.join(', ')}` : '');
  return { sql, unreachable };
}

/* ------------------------------------------------------------------ sample data */

const VI = {
  last: ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng', 'Bùi', 'Đỗ'],
  middle: ['Văn', 'Thị', 'Minh', 'Ngọc', 'Hữu', 'Thanh', 'Quốc', 'Gia'],
  first: ['An', 'Bình', 'Chi', 'Dũng', 'Hà', 'Hải', 'Hương', 'Khoa', 'Lan', 'Linh', 'Mai', 'Nam', 'Phúc', 'Quân', 'Thảo', 'Trang', 'Tuấn', 'Vy'],
  city: ['Hà Nội', 'TP. Hồ Chí Minh', 'Đà Nẵng', 'Hải Phòng', 'Cần Thơ', 'Huế', 'Nha Trang', 'Biên Hòa'],
  street: ['Lê Lợi', 'Nguyễn Huệ', 'Trần Hưng Đạo', 'Hai Bà Trưng', 'Lý Thường Kiệt', 'Điện Biên Phủ'],
  country: ['Việt Nam'], word: ['dịch vụ', 'sản phẩm', 'khách hàng', 'đơn hàng', 'thanh toán', 'giao hàng', 'ưu đãi', 'bảo hành'],
  company: ['Công ty An Phát', 'Công ty Minh Long', 'Công ty Sao Việt', 'Công ty Hòa Bình']
};
const EN = {
  last: ['Smith', 'Johnson', 'Brown', 'Taylor', 'Lee', 'Walker', 'Hall', 'Young', 'King', 'Wright'],
  middle: [], first: ['Alice', 'Ben', 'Chloe', 'Daniel', 'Emma', 'Finn', 'Grace', 'Henry', 'Isla', 'Jack', 'Lily', 'Noah'],
  city: ['London', 'New York', 'Sydney', 'Toronto', 'Berlin', 'Singapore', 'Dublin', 'Austin'],
  street: ['Main St', 'Oak Ave', 'Park Rd', 'High St', 'Maple Dr', 'Elm St'],
  country: ['United Kingdom', 'United States', 'Australia', 'Canada'], word: ['service', 'product', 'customer', 'order', 'payment', 'delivery', 'offer', 'warranty'],
  company: ['Acme Ltd', 'Globex', 'Initech', 'Umbrella Co']
};

/** a small deterministic random number source */
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }
const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

export interface SampleOptions { rows: number; /** "schema.name" of the tables to fill (all when left out) */ tables?: string[]; lang?: 'vi' | 'en'; seed?: number }

/** Edits that put sample rows into the tables' `records` blocks (replacing the ones there). */
export function sampleRecords(src: string, ast: DbmlAst, o: SampleOptions): Edit[] {
  const L = o.lang === 'vi' ? VI : EN;
  const rand = rng(o.seed ?? 20261203);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
  const wanted = new Set(o.tables ?? ast.tables.map((t) => `${t.schema}.${t.name}`));
  // parents first, so keys have rows to point at
  const parentsOf = new Map<TableAst, { cols: string[]; parent: TableAst; parentCols: string[] }[]>();
  /** polymorphic keys: the id column, its type column, and the tables it may point at */
  const polyOf = new Map<TableAst, Map<string, { typeColumn: string; options: { value: string; parent: TableAst; col: string }[] }>>();
  for (const r of ast.refs) {
    const [a, b] = r.ends.map((e) => findTable(ast, e.table));
    const sh = refShape(r);
    if (!a || !b || sh.fk === 'both' || a === b) continue;
    const [child, ce, parent, pe] = sh.fk === 'left' ? [a, r.ends[0], b, r.ends[1]] : [b, r.ends[1], a, r.ends[0]];
    const poly = polymorphicOf(r);
    if (poly) {
      const m = polyOf.get(child) ?? polyOf.set(child, new Map()).get(child)!;
      const e = m.get(ce.columns[0]) ?? m.set(ce.columns[0], { typeColumn: poly.typeColumn, options: [] }).get(ce.columns[0])!;
      e.options.push({ value: poly.value, parent, col: pe.columns[0] });
    }
    (parentsOf.get(child) ?? parentsOf.set(child, []).get(child)!).push({ cols: poly ? [] : ce.columns, parent, parentCols: poly ? [] : pe.columns });
  }
  const order: TableAst[] = [];
  const visit = (t: TableAst, stack = new Set<TableAst>()) => {
    if (order.includes(t) || stack.has(t)) return;
    stack.add(t);
    for (const p of parentsOf.get(t) ?? []) visit(p.parent, stack);
    order.push(t);
  };
  for (const t of ast.tables) visit(t);
  const values = new Map<TableAst, Map<string, string[]>>();
  const edits: Edit[] = [];
  const n = Math.max(1, Math.min(200, o.rows));
  for (const t of order) {
    const cols = t.columns.filter((c) => !c.name.startsWith('~') && !c.name.includes('.') && !c.name.includes('['));
    const made = new Map<string, string[]>();
    values.set(t, made);
    const fkOf = new Map<string, { parent: TableAst; col: string }>();
    for (const p of parentsOf.get(t) ?? []) p.cols.forEach((c, i) => fkOf.set(c, { parent: p.parent, col: p.parentCols[i] }));
    const person = Array.from({ length: n }, () => ({ first: pick(L.first), middle: L.middle.length ? pick(L.middle) : '', last: pick(L.last) }));
    // a polymorphic key: each row picks a table, its type column says which
    const polyRows = new Map<string, string>();
    for (const [idCol, p] of polyOf.get(t) ?? []) {
      const choice = Array.from({ length: n }, () => pick(p.options));
      made.set(p.typeColumn, choice.map((x) => quoteString(x.value)));
      made.set(idCol, choice.map((x) => pick(values.get(x.parent)?.get(x.col) ?? ['1'])));
      polyRows.set(idCol, p.typeColumn); polyRows.set(p.typeColumn, idCol);
    }
    for (const c of cols) {
      if (polyRows.has(c.name)) continue;
      const out: string[] = [];
      for (let i = 0; i < n; i++) out.push(valueFor(c, i, person[i], t, fkOf.get(c.name)));
      made.set(c.name, out);
    }
    if (!wanted.has(`${t.schema}.${t.name}`)) continue;
    const head = `records (${cols.map((c) => quoteName(c.name)).join(', ')}) {`;
    const ind = (() => { const c = cols[0]; if (!c) return '  '; const ls = src.lastIndexOf('\n', c.range.start) + 1; return /^[ \t]*/.exec(src.slice(ls))![0] || '  '; })();
    const body = Array.from({ length: n }, (_, i) => `${ind}${ind}${cols.map((c) => made.get(c.name)![i]).join(', ')}`).join('\n');
    const block = `${ind}${head}\n${body}\n${ind}}`;
    if (t.records && !t.records.target) {
      const ls = src.lastIndexOf('\n', t.records.range.start) + 1;
      edits.push({ start: ls, end: t.records.range.end, text: block });
    } else {
      // after the last line of the table; a closing brace on a line with code gets its own line
      const nl = src.lastIndexOf('\n', t.bodyClose - 1);
      if (nl > t.bodyOpen && /^[ \t]*$/.test(src.slice(nl + 1, t.bodyClose))) edits.push({ start: nl, end: nl, text: `\n${block}` });
      else edits.push({ start: t.bodyClose, end: t.bodyClose, text: `\n${block}\n` });
    }
  }
  return edits;

  function valueFor(c: ColumnAst, i: number, p: { first: string; middle: string; last: string }, t: TableAst, fk?: { parent: TableAst; col: string }): string {
    const name = c.name.toLowerCase(), type = c.type.toLowerCase().replace(/\s+(unsigned|signed|zerofill)\b/g, '');
    const s = (v: string) => quoteString(v);
    if (fk) {
      const pv = values.get(fk.parent)?.get(fk.col);
      if (pv?.length) return c.unique ? pv[i % pv.length] : pick(pv);
    }
    if (!c.notNull && !c.pk && !fk && rand() < .08 && !/^(id|name|email|title)$/.test(name)) return 'null';
    const en = enumFor(ast, c.type);
    if (en) return s(pick(en.values).name);
    if (/uuid|uniqueidentifier|raw\(16\)/.test(type) || (c.pk && /char|text|string/.test(type) && /id$/.test(name))) {
      const h = () => Math.floor(rand() * 65536).toString(16).padStart(4, '0');
      return s(`${h()}${h()}-${h()}-4${h().slice(1)}-a${h().slice(1)}-${h()}${h()}${h()}`);
    }
    if (/^(int|integer|int4|int8|bigint|smallint|serial|bigserial|number|long|mediumint|tinyint)\b/.test(type) && !/tinyint\(1\)/.test(type)) {
      if (c.pk || c.increment) return String(i + 1);
      if (/(^|_)(qty|quantity|count|stock)$/.test(name)) return String(int(0, 50));
      if (/(^|_)(age)$/.test(name)) return String(int(18, 70));
      if (/(^|_)(year)$/.test(name)) return String(int(2018, 2026));
      if (/(price|amount|total|cost|fee|balance|salary)/.test(name)) return String(int(1, 500) * (o.lang === 'vi' ? 10000 : 1));
      return String(c.unique ? i + 1 : int(1, 100));
    }
    if (/^(decimal|numeric|money|float|double|real|number\(|binary_)/.test(type)) {
      const v = /(price|amount|total|cost|fee|balance|salary|paid|due|tax|discount)/.test(name) ? int(1, 500) * (o.lang === 'vi' ? 1000 : 1) + int(0, 99) / 100 : Math.round(rand() * 10000) / 100;
      return (Math.round(v * 100) / 100).toFixed(2);
    }
    if (/^(bool|boolean|bit|tinyint\(1\))$/.test(type)) return rand() < .7 ? 'true' : 'false';
    const day = () => new Date(Date.UTC(2024, 0, 1) + Math.floor(rand() * 900) * 86400000);
    if (/^date$/.test(type) || /(birth|dob)/.test(name)) { const d = /(birth|dob)/.test(name) ? new Date(Date.UTC(int(1965, 2004), int(0, 11), int(1, 28))) : day(); return s(d.toISOString().slice(0, 10)); }
    if (/^(timestamp|timestamptz|datetime|datetime2|time)/.test(type) || /(_at|_on|_time)$/.test(name)) {
      if (/^time$/.test(type)) return s(`${String(int(7, 21)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}:00`);
      const d = new Date(day().getTime() + int(0, 86399) * 1000);
      return s(d.toISOString().replace('T', ' ').slice(0, 19));
    }
    if (/^(json|jsonb)$/.test(type)) return s(`{"n": ${i + 1}}`);
    // text: by what the column is called
    const full = [p.last, p.middle, p.first].filter(Boolean).join(' ');
    const fullEn = o.lang === 'vi' ? full : `${p.first} ${p.last}`;
    const mail = `${ascii(p.first).toLowerCase()}.${ascii(p.last).toLowerCase()}${i + 1}@example.com`;
    let v: string;
    if (/e_?mail/.test(name)) v = mail;
    else if (/(^|_)(first_?name|given_?name)$/.test(name)) v = p.first;
    else if (/(^|_)(last_?name|surname|family_?name)$/.test(name)) v = p.last;
    else if (/(full_?name|^name$|customer_?name|user_?name$|display_?name|contact)/.test(name) && !/(product|company|item|category|brand)/.test(t.name.toLowerCase())) v = /user_?name$|login/.test(name) ? ascii(p.first).toLowerCase() + (i + 1) : fullEn;
    else if (/(phone|mobile|tel)/.test(name)) v = o.lang === 'vi' ? `09${String(int(10000000, 99999999))}` : `+1 555 ${String(int(1000000, 9999999))}`;
    else if (/(address|street)/.test(name)) v = `${int(1, 300)} ${pick(L.street)}`;
    else if (/city|province/.test(name)) v = pick(L.city);
    else if (/country/.test(name)) v = pick(L.country);
    else if (/(company|org)/.test(name)) v = pick(L.company);
    else if (/(sku|code)$/.test(name)) v = `${(t.name.replace(/[^a-z]/gi, '').slice(0, 3) || 'X').toUpperCase()}-${String(i + 1).padStart(4, '0')}`;
    else if (/status|state/.test(name)) v = pick(['active', 'pending', 'done']);
    else if (/(url|link|website)/.test(name)) v = `https://example.com/${t.name}/${i + 1}`;
    else if (/(password|hash|token|secret)/.test(name)) v = '********';
    else if (/(title|^name$|label|subject)/.test(name)) v = `${pick(L.word)} ${i + 1}`;
    else if (/(desc|note|comment|content|body|text|message)/.test(name)) v = `${pick(L.word)} ${pick(L.word)} ${pick(L.word)}`;
    else v = `${c.name} ${i + 1}`;
    // a unique column: values that are already different stay; others get the row number
    if ((c.unique || c.pk) && !v.includes(String(i + 1))) v = `${v} ${i + 1}`;
    const max = /\((\d+)\)/.exec(type)?.[1];
    if (max && v.length > +max) v = v.slice(Math.max(0, v.length - +max));
    return s(v);
  }
}
