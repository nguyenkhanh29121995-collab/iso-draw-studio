/**
 * DBML (dbdiagram.io's Database Markup Language) parser.
 *
 * Reads the whole language that matters for a diagram and for SQL: Project, Table (schema, alias,
 * settings, columns with settings, inline refs, indexes, checks, notes, records, TablePartial
 * injection), Ref (short / long / inline, composite, optional `?` sides, settings), Enum,
 * TableGroup, sticky Note, top-level Records, DiagramView, Dep (data lineage: short, block and inline
 * forms), Metadata blocks and custom properties, comments (// and /* *\/), '''multi-line''' strings.
 * Front matter and statements the diagram does not use are skipped, not rejected.
 *
 * Every element keeps the source ranges of its parts, so edits made on the canvas can be written
 * back into the text precisely (patch.ts) without reformatting the rest of the user's code.
 * Pure: no DOM, no Yjs.
 */

export interface Range { start: number; end: number }
export interface Diag { message: string; line: number; col: number; start: number; end: number }

export interface Setting { key: string; /** raw source text after "key:" ('' when none) */ raw: string; /** unquoted string / plain value */ value: string; range: Range }
/** a custom property: any setting DBML does not define itself (`[owner: "data-team"]`), or a Metadata field */
export interface Prop { key: string; value: string }

export interface EndpointRef {
  /** table name as written: 1 part (name or alias) or 2 parts (schema.name) */
  table: string[]; tableRange: Range;
  columns: string[]; columnRanges: Range[];
}
export type RefOp = '<' | '>' | '-' | '<>';
export interface RefAst {
  name?: string; range: Range; ends: [EndpointRef, EndpointRef]; op: RefOp;
  leftOptional: boolean; rightOptional: boolean;
  settings: Setting[]; settingsRange?: Range;
  /** written inline on a column: `[ref: > users.id]` (range = the whole `ref: …` setting) */
  inline?: { table: TableAst; column: ColumnAst };
  note?: string; props: Prop[];
}
export interface ColumnAst {
  name: string; nameRange: Range; type: string; typeRaw: string; typeRange: Range;
  settings: Setting[]; settingsRange?: Range; range: Range;
  pk: boolean; notNull: boolean; unique: boolean; increment: boolean;
  default?: string; note?: string;
  /** column-level `check: \`expr\`` constraints */
  checks: string[];
  props: Prop[];
  /** NoSQL keys: Cassandra / DynamoDB partition key, Cassandra clustering key (with its order),
   *  DynamoDB sort key, Cassandra static column */
  partitionKey?: boolean; clusteringKey?: 'asc' | 'desc'; sortKey?: boolean; isStatic?: boolean;
  /** injected from a TablePartial (has no source range of its own in this table) */
  fromPartial?: string;
}
export interface IndexColumn { name?: string; expr?: string; order?: 'asc' | 'desc'; range: Range }
export interface IndexAst { columns: IndexColumn[]; settings: Setting[]; pk: boolean; unique: boolean; name?: string; type?: string; note?: string; range: Range; /** other settings: DynamoDB projection, MongoDB sparse / expireAfterSeconds… */ props: Prop[] }
export interface RecordValue { kind: 'str' | 'num' | 'bool' | 'null' | 'expr' | 'id'; text: string }
export interface RecordsAst { columns: string[]; /** explicit column list only */ columnRanges?: Range[]; rows: RecordValue[][]; example: boolean; range: Range; /** records written outside their table: `records users(…)` */ target?: { parts: string[]; range: Range } }
export interface TableAst {
  schema: string; name: string; nameRange: Range; alias?: string;
  settings: Setting[]; settingsRange?: Range; headerColor?: string; note?: string; noteRange?: Range;
  columns: ColumnAst[]; indexes: IndexAst[]; checks: string[]; records?: RecordsAst; partials: string[];
  range: Range; bodyOpen: number; bodyClose: number;
  props: Prop[];
}
export interface EnumAst { schema: string; name: string; nameRange: Range; alias?: string; values: { name: string; note?: string }[]; range: Range }
export interface GroupAst { name: string; nameRange: Range; members: { table: string[]; range: Range }[]; color?: string; note?: string; settings: Setting[]; settingsRange?: Range; range: Range; bodyClose: number; props: Prop[] }
export interface NoteAst { name: string; nameRange: Range; text: string; textRange: Range; color?: string; settings: Setting[]; settingsRange?: Range; range: Range; props: Prop[] }
/** one end of a data dependency: a table, or one of its columns (resolved after parsing) */
export interface DepEnd { parts: string[]; range: Range; table?: TableAst; column?: string; /** a column the table does not have */ missing?: string }
export interface DepEdge { from: DepEnd; to: DepEnd; range: Range }
/**
 * Data lineage: `Dep: raw_orders -> stg_orders`, `Dep name [settings] { a.x -> b.y … }`, or inline
 * `[dep: <- raw.amount]` on a column / table. `->` and `<-` both point from upstream to downstream.
 */
export interface DepAst {
  name?: string; range: Range; edges: DepEdge[]; note?: string; color?: string; props: Prop[];
  settings: Setting[]; settingsRange?: Range; form: 'short' | 'block' | 'inline';
  /** inline form: where it is written (range = the `dep: …` setting) */
  inline?: { table: TableAst; column?: ColumnAst };
}
export type ViewPart = 'tables' | 'tablegroups' | 'notes' | 'schemas';
/** `DiagramView name { Tables { a b } TableGroups { g } Notes { * } Schemas { core } }` */
export interface ViewAst {
  name: string; nameRange: Range; range: Range; bodyClose: number;
  parts: { kind: ViewPart; items: { parts: string[]; range: Range }[]; wildcard: boolean; range: Range; bodyClose: number }[];
}
export type MetaKind = 'table' | 'column' | 'tablegroup' | 'note' | 'ref' | 'dep';
export interface MetadataAst { kind: MetaKind; target: string[]; targetRange: Range; props: Prop[]; range: Range }
export interface ProjectAst { name?: string; databaseType?: string; note?: string; range: Range }

export interface DbmlAst {
  project?: ProjectAst;
  tables: TableAst[]; refs: RefAst[]; enums: EnumAst[]; groups: GroupAst[]; notes: NoteAst[];
  partials: TableAst[]; deps: DepAst[]; views: ViewAst[]; metadata: MetadataAst[];
  /** blocking syntax or duplicate table errors (the diagram keeps its last good state) */
  errors: Diag[];
  /** non-blocking semantic warnings: unknown tables / columns in refs, duplicate columns */
  warnings: Diag[];
}

/* ------------------------------------------------------------------ tokens */

type Kind = 'id' | 'str' | 'qid' | 'expr' | 'num' | 'color' | 'p' | 'op';
interface Tok { k: Kind; v: string; s: number; e: number; line: number }

class DbmlSyntaxError extends Error { constructor(message: string, readonly at: number) { super(message); } }

function unescape(s: string) { return s.replace(/\\(.)/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c)); }
/** ''' strings: drop the first line break and the common indentation (as dbdiagram does). */
function dedent(s: string) {
  const lines = s.replace(/^\r?\n/, '').replace(/\r?\n[ \t]*$/, '').split(/\r?\n/);
  const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length), Infinity);
  return lines.map((l) => (Number.isFinite(pad) ? l.slice(pad) : l)).join('\n').replace(/\\'/g, "'");
}

export function tokenize(src: string, problems?: { message: string; at: number }[]): Tok[] {
  const out: Tok[] = [];
  try { scan(src, out); }
  catch (e) { if (!(e instanceof DbmlSyntaxError) || !problems) throw e; problems.push({ message: e.message, at: e.at }); }
  return out;
}
function scan(src: string, out: Tok[]) {
  let i = 0, line = 1;
  const n = src.length;
  // front matter: --- … --- before anything else
  const fm = /^\s*---\r?\n[\s\S]*?\r?\n---[^\n]*\n?/.exec(src);
  if (fm) { for (const ch of fm[0]) if (ch === '\n') line++; i = fm[0].length; }
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '﻿') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? n : end + 2;
      for (let j = i; j < stop; j++) if (src[j] === '\n') line++;
      i = stop; continue;
    }
    const start = i, l0 = line;
    if (src.startsWith("'''", i)) {
      let j = i + 3;
      while (j < n && !(src.startsWith("'''", j) && src[j - 1] !== '\\')) j++;
      if (j >= n) throw new DbmlSyntaxError("Unterminated ''' string", start);
      const body = src.slice(i + 3, j);
      for (const ch of body) if (ch === '\n') line++;
      i = j + 3; out.push({ k: 'str', v: dedent(body), s: start, e: i, line: l0 }); continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < n && src[j] !== c) { if (src[j] === '\\') j++; if (src[j] === '\n' && c !== '`') break; j++; }
      if (j >= n || src[j] !== c) throw new DbmlSyntaxError(c === '`' ? 'Unterminated `expression`' : 'Unterminated string', start);
      const body = src.slice(i + 1, j);
      if (c === '`') for (const ch of body) if (ch === '\n') line++;
      i = j + 1; out.push({ k: c === "'" ? 'str' : c === '"' ? 'qid' : 'expr', v: c === '`' ? body : unescape(body), s: start, e: i, line: l0 }); continue;
    }
    if (c === '#') {
      const m = /^#[0-9a-fA-F]{3,8}\b/.exec(src.slice(i, i + 10));
      if (m) { i += m[0].length; out.push({ k: 'color', v: m[0], s: start, e: i, line: l0 }); continue; }
    }
    if (/[0-9]/.test(c) || ((c === '-' || c === '+') && /[0-9]/.test(src[i + 1] ?? '') && /(^|[:,([{\n])[ \t]*$/.test(src.slice(Math.max(0, i - 12), i)))) {
      const m = /^[-+]?\d+(\.\d+)?([eE][-+]?\d+)?/.exec(src.slice(i));
      if (m) { i += m[0].length; out.push({ k: 'num', v: m[0], s: start, e: i, line: l0 }); continue; }
    }
    if (c === '<' && src[i + 1] === '>') { i += 2; out.push({ k: 'op', v: '<>', s: start, e: i, line: l0 }); continue; }
    // data lineage arrows (Dep)
    if ((c === '-' && src[i + 1] === '>') || (c === '<' && src[i + 1] === '-')) { i += 2; out.push({ k: 'op', v: c === '-' ? '->' : '<-', s: start, e: i, line: l0 }); continue; }
    if (c === '<' || c === '>' || c === '-') { i++; out.push({ k: 'op', v: c, s: start, e: i, line: l0 }); continue; }
    if ('{}[](),:.~?'.includes(c)) { i++; out.push({ k: 'p', v: c, s: start, e: i, line: l0 }); continue; }
    const m = /^[\p{L}_$][\p{L}\p{N}_$]*/u.exec(src.slice(i, i + 200));
    if (m) { i += m[0].length; out.push({ k: 'id', v: m[0], s: start, e: i, line: l0 }); continue; }
    // anything else (*, @…) is a token of its own: DiagramView uses *, the others report it where it stands
    i++; out.push({ k: 'p', v: c, s: start, e: i, line: l0 });
  }
}

/* ------------------------------------------------------------------ parser */

/** settings DBML defines itself, per element; any other key is a custom property */
export const KNOWN = {
  column: ['pk', 'primary key', 'not null', 'null', 'unique', 'increment', 'default', 'note', 'ref', 'check', 'dep', 'partition key', 'clustering key', 'sort key', 'static'],
  table: ['headercolor', 'note', 'dep'],
  ref: ['delete', 'update', 'color', 'inactive', 'note', 'polymorphic'],
  group: ['color', 'note'],
  note: ['color'],
  dep: ['note', 'color']
};
const propsOf = (list: Setting[], known: string[]): Prop[] => list.filter((s) => !known.includes(s.key) && s.raw !== '').map((s) => ({ key: s.key, value: s.value }));

const TOP = new Set(['project', 'table', 'ref', 'enum', 'tablegroup', 'note', 'tablepartial', 'records', 'diagramview', 'metadata', 'dep']);

export function lineCol(src: string, at: number) {
  let line = 1, last = -1;
  for (let i = 0; i < at && i < src.length; i++) if (src[i] === '\n') { line++; last = i; }
  return { line, col: at - last };
}

export function parseDbml(src: string): DbmlAst {
  const ast: DbmlAst = { tables: [], refs: [], enums: [], groups: [], notes: [], partials: [], deps: [], views: [], metadata: [], errors: [], warnings: [] };
  const diag = (message: string, start: number, end = start + 1): Diag => ({ message, ...lineCol(src, start), start, end });
  const lexical: { message: string; at: number }[] = [];
  let toks: Tok[] = tokenize(src, lexical);
  for (const l of lexical) ast.errors.push(diag(l.message, l.at));
  let p = 0;
  const peek = (o = 0): Tok | undefined => toks[p + o];
  const fail = (message: string, t = peek()): never => { throw new DbmlSyntaxError(message, t ? t.s : src.length); };
  const next = (): Tok => { const t = toks[p++]; if (!t) fail('Unexpected end of text'); return t; };
  const isP = (t: Tok | undefined, v: string) => !!t && t.k === 'p' && t.v === v;
  const isKw = (t: Tok | undefined, v: string) => !!t && t.k === 'id' && t.v.toLowerCase() === v;
  const expectP = (v: string) => { const t = next(); if (t.k !== 'p' || t.v !== v) fail(`Expected "${v}"`, t); return t; };
  const isName = (t: Tok | undefined) => !!t && (t.k === 'id' || t.k === 'qid');

  /** a.b.c — returns the parts and their ranges */
  const dotted = () => {
    const parts: string[] = [], ranges: Range[] = [];
    const first = next(); if (!isName(first)) fail('Expected a name', first);
    parts.push(first.v); ranges.push({ start: first.s, end: first.e });
    while (isP(peek(), '.') && isName(peek(1))) { next(); const t = next(); parts.push(t.v); ranges.push({ start: t.s, end: t.e }); }
    return { parts, ranges };
  };

  /** a name token continued as a document field path: address.city, items[].sku (no spaces) */
  const fieldPath = (first: Tok): { name: string; end: number } => {
    let name = first.v, end = first.e;
    for (;;) {
      if (isP(peek(), '.') && peek()!.s === end && isName(peek(1)) && peek(1)!.s === end + 1) { next(); const t = next(); name += '.' + t.v; end = t.e; continue; }
      if (isP(peek(), '[') && peek()!.s === end && isP(peek(1), ']') && peek(1)!.s === end + 1) { next(); end = next().e; name += '[]'; continue; }
      return { name, end };
    }
  };
  /** [a, b: c, d: 'e'] — the opening bracket is the current token */
  const settingsBlock = (): { list: Setting[]; range: Range } => {
    const open = expectP('[');
    const list: Setting[] = [];
    let part: Tok[] = [], depth = 0;
    const flush = () => {
      if (!part.length) return;
      const colon = part.findIndex((t, i) => isP(t, ':') && i > 0);
      const keyToks = colon >= 0 ? part.slice(0, colon) : part;
      const valToks = colon >= 0 ? part.slice(colon + 1) : [];
      const key = keyToks.map((t) => t.v).join(' ').toLowerCase();
      const raw = valToks.length ? src.slice(valToks[0].s, valToks[valToks.length - 1].e) : '';
      const value = valToks.length === 1 && (valToks[0].k === 'str' || valToks[0].k === 'qid' || valToks[0].k === 'expr') ? valToks[0].v : valToks.map((t) => t.v).join(' ');
      list.push({ key, raw, value, range: { start: part[0].s, end: part[part.length - 1].e } });
      part = [];
    };
    for (;;) {
      // a brace or the end of the text before "]": the bracket was never closed
      const t = peek() ?? fail('Missing "]" — settings are written [like, this]', open);
      if (depth === 0 && (isP(t, '{') || isP(t, '}'))) fail('Missing "]" — settings are written [like, this]', open);
      next();
      if (depth === 0 && isP(t, ']')) { flush(); return { list, range: { start: open.s, end: t.e } }; }
      if (isP(t, '(') || isP(t, '[')) depth++;
      if (isP(t, ')') || isP(t, ']')) depth--;
      if (depth === 0 && isP(t, ',')) { flush(); continue; }
      part.push(t);
    }
  };
  const settingOf = (list: Setting[], ...keys: string[]) => list.find((s) => keys.includes(s.key));

  /** Note: '…'  |  Note { '…' }  — the "note" keyword is the current token */
  const noteValue = (): { text: string; range: Range } => {
    next();
    if (isP(peek(), ':')) { next(); const t = next(); if (t.k !== 'str') fail('Expected a string', t); return { text: t.v, range: { start: t.s, end: t.e } }; }
    expectP('{'); const t = next(); if (t.k !== 'str') fail('Expected a string', t); expectP('}');
    return { text: t.v, range: { start: t.s, end: t.e } };
  };

  /** column type: name, schema.name, varchar(255), decimal(1,2), "double precision", int[] */
  const columnType = () => {
    const first = next(); if (!isName(first)) fail('Expected a column type', first);
    let end = first.e;
    while (isP(peek(), '.') && isName(peek(1)) && peek()!.s === end) { next(); end = next().e; }
    /** words that belong to the type: int unsigned, double precision, character varying(…), timestamp with time zone */
    const words = () => {
      for (;;) {
        const w = peek();
        if (!w || w.k !== 'id' || w.line !== first.line) return;
        const v = w.v.toLowerCase();
        if (TYPE_WORDS.has(v)) { next(); end = w.e; continue; }
        const zone = (v === 'with' || v === 'without') && [1, 2, 3].map((k) => peek(k)?.v.toLowerCase());
        if (zone && zone[0] === 'time' && zone[1] === 'zone') { next(); next(); end = next().e; continue; }
        if (zone && zone[0] === 'local' && zone[1] === 'time' && zone[2] === 'zone') { next(); next(); next(); end = next().e; continue; }
        return;
      }
    };
    words();
    // generic collection types (Cassandra and others): list<text>, map<text, int>, frozen<address>
    if (peek()?.k === 'op' && peek()!.v === '<' && peek()!.s === end) {
      let depth = 0;
      for (;;) {
        const t = peek() ?? fail('Missing ">" in the type', first);
        if (t.line !== first.line) fail('Missing ">" in the type', first);
        next(); end = t.e;
        if (t.k === 'op' && t.v === '<') depth++;
        else if (t.k === 'op' && t.v === '>') { depth--; if (depth === 0) break; }
        else if (t.k === 'op' && t.v === '<>') break;
      }
    }
    if (isP(peek(), '(') && peek()!.s === end) {
      let depth = 0;
      for (;;) { const t = next(); if (isP(t, '(')) depth++; if (isP(t, ')')) depth--; end = t.e; if (depth === 0) break; }
    }
    words();
    while (isP(peek(), '[') && isP(peek(1), ']') && peek()!.s === end) { next(); end = next().e; }
    const raw = src.slice(first.s, end).replace(/\s+/g, ' ');
    return { type: first.k === 'qid' ? raw.replace(/^"((?:[^"\\]|\\.)*)"/, (_m, q: string) => unescape(q)) : raw, raw, range: { start: first.s, end } };
  };

  /** endpoint of a ref: [schema.]table.column  |  [schema.]table.(a, b) */
  const endpoint = (): EndpointRef => {
    const parts: string[] = [], ranges: Range[] = [];
    const first = next(); if (!isName(first)) fail('Expected table.column', first);
    parts.push(first.v); ranges.push({ start: first.s, end: first.e });
    for (;;) {
      if (!isP(peek(), '.')) break;
      if (isP(peek(1), '(')) {
        next(); next();
        const columns: string[] = [], columnRanges: Range[] = [];
        for (;;) { const t = next(); if (!isName(t)) fail('Expected a column name', t); columns.push(t.v); columnRanges.push({ start: t.s, end: t.e }); const sep = next(); if (isP(sep, ')')) break; if (!isP(sep, ',')) fail('Expected "," or ")"', sep); }
        return { table: parts, tableRange: { start: ranges[0].start, end: ranges[ranges.length - 1].end }, columns, columnRanges };
      }
      if (!isName(peek(1))) break;
      next(); const t = next(); parts.push(t.v); ranges.push({ start: t.s, end: t.e });
    }
    if (parts.length < 2) fail('A relationship end needs table.column', first);
    const column = parts.pop()!, columnRange = ranges.pop()!;
    return { table: parts, tableRange: { start: ranges[0].start, end: ranges[ranges.length - 1].end }, columns: [column], columnRanges: [columnRange] };
  };
  const relation = () => {
    let leftOptional = false, rightOptional = false;
    if (isP(peek(), '?')) { next(); leftOptional = true; }
    const op = next(); if (op.k !== 'op' || op.v === '->' || op.v === '<-') fail('Expected a relationship: <, >, - or <>', op);
    if (isP(peek(), '?')) { next(); rightOptional = true; }
    return { op: op.v as RefOp, leftOptional, rightOptional };
  };

  /** Table / TablePartial body after "{" */
  const tableBody = (t: TableAst) => {
    for (;;) {
      const tok = peek() ?? fail('Missing "}" at the end of the table', toks[p - 1]);
      if (isP(tok, '}')) { t.bodyClose = tok.s; next(); t.range.end = tok.e; return; }
      if (isKw(tok, 'note') && (isP(peek(1), ':') || isP(peek(1), '{'))) { const n = noteValue(); t.note = n.text; t.noteRange = n.range; continue; }
      if (isKw(tok, 'indexes') && isP(peek(1), '{')) { next(); next(); indexes(t); continue; }
      if (isKw(tok, 'checks') && isP(peek(1), '{')) {
        next(); next();
        while (!isP(peek(), '}')) { const c = next(); if (c.k === 'expr') t.checks.push(c.v); if (isP(peek(), '[')) settingsBlock(); }
        next(); continue;
      }
      if (isKw(tok, 'records') && (isP(peek(1), '(') || isP(peek(1), '{') || isP(peek(1), '['))) { next(); t.records = records(t.columns.map((c) => c.name), tok.s); continue; }
      if (isP(tok, '~')) { next(); const n = next(); if (!isName(n)) fail('Expected a partial name', n); t.partials.push(n.v); t.columns.push({ name: '~' + n.v, nameRange: { start: n.s, end: n.e }, type: '', typeRaw: '', typeRange: { start: n.e, end: n.e }, settings: [], range: { start: tok.s, end: n.e }, pk: false, notNull: false, unique: false, increment: false, checks: [], props: [], fromPartial: n.v }); continue; }
      // column
      const nameTok = next(); if (!isName(nameTok)) fail('Expected a column name', nameTok);
      // a document field path (MongoDB, Elasticsearch…): address.city, items[].sku — written without quotes
      const { name: fieldName, end: nameEnd } = fieldPath(nameTok);
      if (!isName(peek()) || peek()!.line !== nameTok.line) fail(`Column "${fieldName}" needs a type`, nameTok);
      const ty = columnType();
      const col: ColumnAst = { name: fieldName, nameRange: { start: nameTok.s, end: nameEnd }, type: ty.type, typeRaw: ty.raw, typeRange: ty.range, settings: [], range: { start: nameTok.s, end: ty.range.end }, pk: false, notNull: false, unique: false, increment: false, checks: [], props: [] };
      if (isP(peek(), '[') && peek()!.line === nameTok.line) {
        const st = settingsBlock(); col.settings = st.list; col.settingsRange = st.range; col.range.end = st.range.end;
        for (const s of st.list) {
          if (s.key === 'pk' || s.key === 'primary key') col.pk = true;
          else if (s.key === 'not null') col.notNull = true;
          else if (s.key === 'null') col.notNull = false;
          else if (s.key === 'unique') col.unique = true;
          else if (s.key === 'increment') col.increment = true;
          else if (s.key === 'default') col.default = s.raw;
          else if (s.key === 'note') col.note = s.value;
          else if (s.key === 'ref') inlineRef(t, col, s);
          else if (s.key === 'check') col.checks.push(s.value);
          else if (s.key === 'dep') inlineDep(t, col, s);
          else if (s.key === 'partition key') col.partitionKey = true;
          else if (s.key === 'clustering key') col.clusteringKey = /^desc$/i.test(s.value) ? 'desc' : 'asc';
          else if (s.key === 'sort key') col.sortKey = true;
          else if (s.key === 'static') col.isStatic = true;
        }
        col.props = propsOf(st.list, KNOWN.column);
      }
      t.columns.push(col);
    }
  };
  /** `ref: > users.id` inside a column's settings — re-tokenised from its own text */
  const inlineRef = (t: TableAst, col: ColumnAst, s: Setting) => {
    const save = p, saved = toks;
    try {
      // the setting's own text, tokenised again (positions shifted back to the whole source)
      toks = tokenize(src.slice(s.range.start, s.range.end)).map((x) => ({ ...x, s: x.s + s.range.start, e: x.e + s.range.start }));
      p = 0;
      next(); expectP(':'); // "ref" ":"
      const rel = relation();
      const other = endpoint();
      const self: EndpointRef = { table: t.schema === 'public' ? [t.name] : [t.schema, t.name], tableRange: { start: -1, end: -1 }, columns: [col.name], columnRanges: [{ start: -1, end: -1 }] };
      ast.refs.push({ range: s.range, ends: [self, other], op: rel.op, leftOptional: rel.leftOptional, rightOptional: rel.rightOptional, settings: [], props: [], inline: { table: t, column: col } });
    } finally { toks = saved; p = save; }
  };
  /** `dep: <- raw.amount` on a column, `[dep: <- stg_orders]` on a table */
  const inlineDep = (t: TableAst, col: ColumnAst | undefined, s: Setting) => {
    const save = p, saved = toks;
    try {
      toks = tokenize(src.slice(s.range.start, s.range.end)).map((x) => ({ ...x, s: x.s + s.range.start, e: x.e + s.range.start }));
      p = 0;
      next(); expectP(':');
      const op = next(); if (op.k !== 'op' || (op.v !== '->' && op.v !== '<-')) fail('Expected -> or <- (data flows from upstream to downstream)', op);
      const other = depEnd();
      const self: DepEnd = { parts: [...(t.schema === 'public' ? [t.name] : [t.schema, t.name]), ...(col ? [col.name] : [])], range: { start: -1, end: -1 } };
      ast.deps.push({ range: s.range, edges: [op.v === '<-' ? { from: other, to: self, range: s.range } : { from: self, to: other, range: s.range }], props: [], settings: [], form: 'inline', inline: { table: t, column: col } });
    } finally { toks = saved; p = save; }
  };
  const depEnd = (): DepEnd => { const d = dotted(); return { parts: d.parts, range: { start: d.ranges[0].start, end: d.ranges[d.ranges.length - 1].end } }; };
  /** a -> b  |  b <- a */
  const depEdge = (): DepEdge => {
    const a = depEnd();
    const op = next(); if (op.k !== 'op' || (op.v !== '->' && op.v !== '<-')) fail('Expected -> or <- (data flows from upstream to downstream)', op);
    const b = depEnd();
    const range = { start: a.range.start, end: b.range.end };
    return op.v === '->' ? { from: a, to: b, range } : { from: b, to: a, range };
  };
  const indexes = (t: TableAst) => {
    while (!isP(peek(), '}')) {
      const start = peek()!; const cols: IndexColumn[] = [];
      if (isP(start, '(')) {
        next();
        for (;;) {
          const c = next();
          const col: IndexColumn = c.k === 'expr' ? { expr: c.v, range: { start: c.s, end: c.e } } : isName(c) ? (() => { const f = fieldPath(c); return { name: f.name, range: { start: c.s, end: f.end } }; })() : fail('Expected a column or `expression`', c);
          if (isP(peek(), '[')) { const st = settingsBlock(); if (st.list.some((x) => x.key === 'desc')) col.order = 'desc'; else if (st.list.some((x) => x.key === 'asc')) col.order = 'asc'; }
          cols.push(col);
          const sep = next(); if (isP(sep, ')')) break; if (!isP(sep, ',')) fail('Expected "," or ")"', sep);
        }
      } else { const c = next(); if (c.k === 'expr') cols.push({ expr: c.v, range: { start: c.s, end: c.e } }); else if (isName(c)) { const f = fieldPath(c); cols.push({ name: f.name, range: { start: c.s, end: f.end } }); } else fail('Expected an index column', c); }
      const ix: IndexAst = { columns: cols, settings: [], pk: false, unique: false, range: { start: start.s, end: toks[p - 1].e }, props: [] };
      if (isP(peek(), '[') && peek()!.line === toks[p - 1].line) {
        const st = settingsBlock(); ix.settings = st.list; ix.range.end = st.range.end;
        ix.pk = st.list.some((x) => x.key === 'pk' || x.key === 'primary key'); ix.unique = st.list.some((x) => x.key === 'unique');
        ix.name = settingOf(st.list, 'name')?.value; ix.type = settingOf(st.list, 'type')?.value; ix.note = settingOf(st.list, 'note')?.value;
        ix.props = propsOf(st.list, ['pk', 'primary key', 'unique', 'name', 'type', 'note', 'asc', 'desc']);
      }
      t.indexes.push(ix);
    }
    next();
  };
  /** records [(a, b)] [settings] { rows } — "records" already consumed */
  const records = (implicit: string[], start: number): RecordsAst => {
    let columns = implicit; let columnRanges: Range[] | undefined;
    if (isP(peek(), '(')) { next(); columns = []; columnRanges = []; for (;;) { const c = next(); if (!isName(c)) fail('Expected a column name', c); columns.push(c.v); columnRanges.push({ start: c.s, end: c.e }); const sep = next(); if (isP(sep, ')')) break; if (!isP(sep, ',')) fail('Expected "," or ")"', sep); } }
    let example = false;
    if (isP(peek(), '[')) example = settingsBlock().list.some((s) => s.key === 'example');
    expectP('{');
    const rows: RecordValue[][] = [];
    let row: RecordValue[] = [], line = -1, expectValue = true;
    const value = (t: Tok): RecordValue => {
      if (t.k === 'str') return { kind: 'str', text: t.v };
      if (t.k === 'num') return { kind: 'num', text: t.v };
      if (t.k === 'expr') return { kind: 'expr', text: t.v };
      if (isName(t)) { const l = t.v.toLowerCase(); return l === 'true' || l === 'false' ? { kind: 'bool', text: l } : l === 'null' ? { kind: 'null', text: 'null' } : { kind: 'id', text: t.v }; }
      return fail('Unexpected value in records', t);
    };
    const endRow = () => { if (row.length) { if (expectValue) row.push({ kind: 'null', text: 'null' }); rows.push(row); } row = []; expectValue = true; };
    for (;;) {
      const t = next();
      if (isP(t, '}')) { endRow(); return { columns, columnRanges, rows, example, range: { start, end: t.e } }; }
      if (t.line !== line) { endRow(); line = t.line; }
      if (isP(t, ',')) { if (expectValue) row.push({ kind: 'null', text: 'null' }); expectValue = true; continue; }
      let v = value(t);
      if (v.kind === 'id' && isP(peek(), '.') && isName(peek(1))) { next(); v = { kind: 'str', text: next().v }; } // Status.active
      row.push(v); expectValue = false;
    }
  };

  const skipBlock = () => { // balanced { … }
    while (peek() && !isP(peek(), '{')) next();
    if (!peek()) return;
    let depth = 0;
    for (;;) { const t = next(); if (isP(t, '{')) depth++; if (isP(t, '}')) { depth--; if (depth === 0) return; } }
  };

  const statement = () => {
    const kw = next();
    const k = kw.k === 'id' ? kw.v.toLowerCase() : '';
    if (k === 'table' || k === 'tablepartial') {
      const nm = dotted();
      const t: TableAst = {
        schema: nm.parts.length > 1 ? nm.parts[nm.parts.length - 2] : 'public', name: nm.parts[nm.parts.length - 1],
        nameRange: { start: nm.ranges[0].start, end: nm.ranges[nm.ranges.length - 1].end },
        settings: [], columns: [], indexes: [], checks: [], partials: [], range: { start: kw.s, end: kw.e }, bodyOpen: 0, bodyClose: 0, props: []
      };
      if (isKw(peek(), 'as')) { next(); const a = next(); if (!isName(a)) fail('Expected an alias', a); t.alias = a.v; }
      if (isP(peek(), '[')) {
        const st = settingsBlock(); t.settings = st.list; t.settingsRange = st.range;
        t.headerColor = settingOf(st.list, 'headercolor')?.value; t.note = settingOf(st.list, 'note')?.value;
        t.props = propsOf(st.list, KNOWN.table);
        for (const x of st.list) if (x.key === 'dep') inlineDep(t, undefined, x);
      }
      const open = expectP('{'); t.bodyOpen = open.e;
      tableBody(t);
      (k === 'table' ? ast.tables : ast.partials).push(t);
      return;
    }
    if (k === 'ref') {
      let name: string | undefined;
      if (isName(peek()) && !isP(peek(1), '.')) name = next().v;
      if (isP(peek(), ':')) {
        next();
        const a = endpoint(), rel = relation(), b = endpoint();
        const r: RefAst = { name, range: { start: kw.s, end: toks[p - 1].e }, ends: [a, b], ...rel, settings: [], props: [] };
        if (isP(peek(), '[') && peek()!.line === toks[p - 1].line) { const st = settingsBlock(); r.settings = st.list; r.settingsRange = st.range; r.range.end = st.range.end; refExtras(r); }
        ast.refs.push(r);
        return;
      }
      expectP('{');
      const inner: RefAst[] = [];
      while (!isP(peek(), '}')) {
        const a = endpoint(), rel = relation(), b = endpoint();
        const r: RefAst = { name, range: { start: kw.s, end: 0 }, ends: [a, b], ...rel, settings: [], props: [] };
        if (isP(peek(), '[')) { const st = settingsBlock(); r.settings = st.list; r.settingsRange = st.range; refExtras(r); }
        inner.push(r);
      }
      const close = next();
      for (const r of inner) { r.range.end = close.e; ast.refs.push(r); }
      return;
    }
    if (k === 'enum') {
      const nm = dotted();
      const en: EnumAst = { schema: nm.parts.length > 1 ? nm.parts[nm.parts.length - 2] : 'public', name: nm.parts[nm.parts.length - 1], nameRange: nm.ranges[nm.ranges.length - 1], values: [], range: { start: kw.s, end: 0 } };
      if (isKw(peek(), 'as')) { next(); en.alias = next().v; }
      expectP('{');
      while (!isP(peek(), '}')) {
        const v = next(); if (!isName(v) && v.k !== 'str') fail('Expected an enum value', v);
        const value: { name: string; note?: string } = { name: v.v };
        if (isP(peek(), '[') && peek()!.line === v.line) value.note = settingOf(settingsBlock().list, 'note')?.value;
        en.values.push(value);
      }
      en.range.end = next().e;
      ast.enums.push(en);
      return;
    }
    if (k === 'tablegroup') {
      const nm = next(); if (!isName(nm)) fail('Expected a group name', nm);
      const g: GroupAst = { name: nm.v, nameRange: { start: nm.s, end: nm.e }, members: [], settings: [], range: { start: kw.s, end: 0 }, bodyClose: 0, props: [] };
      if (isP(peek(), '[')) { const st = settingsBlock(); g.settings = st.list; g.settingsRange = st.range; g.color = settingOf(st.list, 'color')?.value; g.note = settingOf(st.list, 'note')?.value; g.props = propsOf(st.list, KNOWN.group); }
      expectP('{');
      while (!isP(peek(), '}')) {
        if (isKw(peek(), 'note') && (isP(peek(1), ':') || isP(peek(1), '{'))) { g.note = noteValue().text; continue; }
        const m = dotted(); g.members.push({ table: m.parts, range: { start: m.ranges[0].start, end: m.ranges[m.ranges.length - 1].end } });
      }
      const close = next(); g.bodyClose = close.s; g.range.end = close.e;
      ast.groups.push(g);
      return;
    }
    if (k === 'note') {
      const nm = next(); if (!isName(nm)) fail('Expected a note name', nm);
      const note: NoteAst = { name: nm.v, nameRange: { start: nm.s, end: nm.e }, text: '', textRange: { start: 0, end: 0 }, settings: [], range: { start: kw.s, end: 0 }, props: [] };
      if (isP(peek(), '[')) { const st = settingsBlock(); note.settings = st.list; note.settingsRange = st.range; note.color = settingOf(st.list, 'color')?.value; note.props = propsOf(st.list, KNOWN.note); }
      expectP('{'); const s = next(); if (s.k !== 'str') fail('Expected the note text', s);
      note.text = s.v; note.textRange = { start: s.s, end: s.e };
      note.range.end = expectP('}').e;
      ast.notes.push(note);
      return;
    }
    if (k === 'project') {
      const pr: ProjectAst = { range: { start: kw.s, end: 0 } };
      if (isName(peek())) pr.name = next().v;
      expectP('{');
      while (!isP(peek(), '}')) {
        if (isKw(peek(), 'note') && (isP(peek(1), ':') || isP(peek(1), '{'))) { pr.note = noteValue().text; continue; }
        const key = next(); if (!isName(key)) fail('Expected a project setting', key);
        expectP(':'); const v = next();
        if (key.v.toLowerCase() === 'database_type') pr.databaseType = v.v;
      }
      pr.range.end = next().e;
      ast.project = pr;
      return;
    }
    if (k === 'records') {
      const nm = dotted();
      if (!isP(peek(), '(')) fail('Records outside a table need a column list: records table(a, b) { … }');
      const rec = records([], kw.s);
      rec.target = { parts: nm.parts, range: { start: nm.ranges[0].start, end: nm.ranges[nm.ranges.length - 1].end } };
      const table = ast.tables.find((t) => t.name === nm.parts[nm.parts.length - 1] && (nm.parts.length < 2 || t.schema === nm.parts[0]));
      if (table) table.records = rec;
      else pendingRecords.push({ parts: nm.parts, rec, at: kw.s });
      return;
    }
    if (k === 'dep') {
      let name: string | undefined;
      if ((isName(peek()) || peek()?.k === 'str') && !isP(peek(1), '.') && !(peek(1)?.k === 'op')) name = next().v;
      if (isP(peek(), ':')) { // short form
        next();
        const edge = depEdge();
        const d: DepAst = { name, range: { start: kw.s, end: edge.range.end }, edges: [edge], props: [], settings: [], form: 'short' };
        if (isP(peek(), '[') && peek()!.line === toks[p - 1].line) { const st = settingsBlock(); depSettings(d, st.list); d.settingsRange = st.range; d.range.end = st.range.end; }
        ast.deps.push(d);
        return;
      }
      const d: DepAst = { name, range: { start: kw.s, end: 0 }, edges: [], props: [], settings: [], form: 'block' };
      if (isP(peek(), '[')) { const st = settingsBlock(); depSettings(d, st.list); d.settingsRange = st.range; }
      expectP('{');
      while (!isP(peek(), '}')) {
        const t = peek() ?? fail('Missing "}" at the end of the Dep block', toks[p - 1]);
        if (isName(t) && isP(peek(1), ':')) { // note: '…', color: #…, owner: "…"
          next(); next();
          const v = next();
          const key = t.v.toLowerCase();
          if (key === 'note') d.note = v.v; else if (key === 'color') d.color = v.v; else d.props.push({ key, value: v.v });
          continue;
        }
        d.edges.push(depEdge());
      }
      d.range.end = next().e;
      ast.deps.push(d);
      return;
    }
    if (k === 'diagramview') {
      const nm = next(); if (!isName(nm) && nm.k !== 'str') fail('Expected a view name', nm);
      const view: ViewAst = { name: nm.v, nameRange: { start: nm.s, end: nm.e }, range: { start: kw.s, end: 0 }, bodyClose: 0, parts: [] };
      if (isP(peek(), '[')) settingsBlock();
      expectP('{');
      while (!isP(peek(), '}')) {
        const sub = peek() ?? fail('Missing "}" at the end of the DiagramView', toks[p - 1]);
        const kind = isName(sub) ? sub.v.toLowerCase() : '';
        if (kind !== 'tables' && kind !== 'tablegroups' && kind !== 'notes' && kind !== 'schemas') fail(`Unexpected "${sub.v}" — a DiagramView lists Tables, TableGroups, Notes or Schemas`, sub);
        next(); expectP('{');
        const part: ViewAst['parts'][number] = { kind: kind as ViewPart, items: [], wildcard: false, range: { start: sub.s, end: 0 }, bodyClose: 0 };
        for (;;) {
          const t = peek() ?? fail('Missing "}"', sub);
          if (isP(t, '}')) { next(); part.bodyClose = t.s; part.range.end = t.e; break; }
          if (isP(t, '*')) { next(); part.wildcard = true; continue; }
          if (isP(t, ',')) { next(); continue; }
          const d = dotted(); part.items.push({ parts: d.parts, range: { start: d.ranges[0].start, end: d.ranges[d.ranges.length - 1].end } });
        }
        view.parts.push(part);
      }
      const close = next(); view.bodyClose = close.s; view.range.end = close.e;
      ast.views.push(view);
      return;
    }
    if (k === 'metadata') {
      const kt = next(); const kind = isName(kt) ? kt.v.toLowerCase() : '';
      if (!['table', 'column', 'tablegroup', 'note', 'ref', 'dep'].includes(kind)) fail('Expected Table, Column, TableGroup, Note, Ref or Dep after Metadata', kt);
      const target = dotted();
      const m: MetadataAst = { kind: kind as MetaKind, target: target.parts, targetRange: { start: target.ranges[0].start, end: target.ranges[target.ranges.length - 1].end }, props: [], range: { start: kw.s, end: 0 } };
      expectP('{');
      while (!isP(peek(), '}')) {
        const key = next(); if (!isName(key)) fail('Expected a property name', key);
        expectP(':'); const v = next();
        m.props.push({ key: key.v.toLowerCase(), value: v.v });
      }
      m.range.end = next().e;
      ast.metadata.push(m);
      return;
    }
    if (k && TOP.has(k)) { skipBlock(); return; }
    fail(`Unexpected "${kw.v}" — expected Table, Ref, Enum, TableGroup, Note or Project`, kw);
  };
  const pendingRecords: { parts: string[]; rec: RecordsAst; at: number }[] = [];
  const refExtras = (r: RefAst) => { r.note = settingOf(r.settings, 'note')?.value; r.props = propsOf(r.settings, KNOWN.ref); };
  const depSettings = (d: DepAst, list: Setting[]) => { d.settings = list; d.note = settingOf(list, 'note')?.value; d.color = settingOf(list, 'color')?.value; d.props = propsOf(list, KNOWN.dep); };

  while (p < toks.length) {
    const before = p;
    try { statement(); }
    catch (e) {
      if (!(e instanceof DbmlSyntaxError)) throw e;
      ast.errors.push(diag(e.message, e.at));
      // resume at the next statement keyword that starts a line
      p = Math.max(p, before + 1);
      while (p < toks.length && !(toks[p].k === 'id' && TOP.has(toks[p].v.toLowerCase()) && (p === 0 || toks[p - 1].line < toks[p].line))) p++;
    }
  }
  for (const r of pendingRecords) {
    const table = ast.tables.find((t) => t.name === r.parts[r.parts.length - 1] && (r.parts.length < 2 || t.schema === r.parts[0]));
    if (table) table.records = r.rec; else ast.warnings.push(diag(`Records for unknown table "${r.parts.join('.')}"`, r.at));
  }
  resolve(ast, diag);
  return ast;
}

/* ------------------------------------------------------------------ meaning */

export const tableKey = (t: { schema: string; name: string }) => `${t.schema}.${t.name}`;

/** Inject partials, check names, mark foreign keys. */
function resolve(ast: DbmlAst, diag: (m: string, s: number, e?: number) => Diag) {
  const partials = new Map(ast.partials.map((x) => [x.name, x]));
  for (const t of ast.tables) {
    if (!t.partials.length) continue;
    const out: ColumnAst[] = [];
    const local = new Set(t.columns.filter((c) => !c.fromPartial).map((c) => c.name));
    for (const c of t.columns) {
      if (!c.fromPartial) { out.push(c); continue; }
      const part = partials.get(c.fromPartial);
      if (!part) { ast.warnings.push(diag(`Unknown TablePartial "${c.fromPartial}"`, c.range.start, c.range.end)); continue; }
      for (const pc of part.columns) if (!local.has(pc.name) && !out.some((x) => x.name === pc.name)) out.push({ ...pc, fromPartial: part.name });
      t.indexes.push(...part.indexes);
      if (!t.headerColor && part.headerColor) t.headerColor = part.headerColor;
    }
    t.columns = out;
  }
  const seen = new Map<string, TableAst>();
  for (const t of ast.tables) {
    const k = tableKey(t);
    const first = seen.get(k);
    if (first) {
      if (!ast.errors.some((d) => d.start === first.nameRange.start && d.message === `Table "${t.name}" is defined twice`))
        ast.errors.push(diag(`Table "${t.name}" is defined twice`, first.nameRange.start, first.nameRange.end));
      ast.errors.push(diag(`Table "${t.name}" is defined twice`, t.nameRange.start, t.nameRange.end));
    } else seen.set(k, t);
    const cols = new Set<string>();
    for (const c of t.columns) { if (cols.has(c.name)) ast.warnings.push(diag(`Column "${c.name}" appears twice in "${t.name}"`, c.nameRange.start, c.nameRange.end)); cols.add(c.name); }
    for (const ix of t.indexes) if (ix.pk) for (const ic of ix.columns) { const c = t.columns.find((x) => x.name === ic.name); if (c) c.pk = true; }
  }
  for (const r of ast.refs) {
    for (const end of r.ends) {
      const t = findTable(ast, end.table);
      if (!t) { if (end.tableRange.start >= 0) ast.warnings.push(diag(`Unknown table "${end.table.join('.')}"`, end.tableRange.start, end.tableRange.end)); continue; }
      end.columns.forEach((c, i) => {
        if (!t.columns.some((x) => x.name === c) && end.columnRanges[i].start >= 0) ast.warnings.push(diag(`Table "${t.name}" has no column "${c}"`, end.columnRanges[i].start, end.columnRanges[i].end));
      });
    }
  }
  for (const g of ast.groups) for (const m of g.members) if (!findTable(ast, m.table)) ast.warnings.push(diag(`Unknown table "${m.table.join('.')}" in TableGroup "${g.name}"`, m.range.start, m.range.end));

  // data lineage: each end is a table or one of its columns
  for (const d of ast.deps) for (const e of d.edges) for (const end of [e.from, e.to]) {
    const r = depTarget(ast, end.parts);
    end.table = r.table; end.column = r.column; end.missing = r.missing;
    if (end.range.start < 0) continue;
    if (!r.table) ast.warnings.push(diag(`Unknown table "${(end.parts.length > 2 ? end.parts.slice(0, -1) : end.parts.slice(0, 1)).join('.')}"`, end.range.start, end.range.end));
    else if (r.missing) ast.warnings.push(diag(`Table "${r.table.name}" has no column "${r.missing}"`, end.range.start, end.range.end));
  }
  // Metadata blocks: their fields win over the inline settings of the same key
  const merge = (into: Prop[], add: Prop[]) => { for (const pr of add) { const i = into.findIndex((x) => x.key === pr.key); if (i >= 0) into[i] = pr; else into.push(pr); } };
  for (const m of ast.metadata) {
    const at = (what: string) => ast.warnings.push(diag(`Metadata for unknown ${what} "${m.target.join('.')}"`, m.targetRange.start, m.targetRange.end));
    if (m.kind === 'table') { const t = findTable(ast, m.target); if (t) merge(t.props, m.props); else at('table'); }
    else if (m.kind === 'column') {
      const t = m.target.length > 1 ? findTable(ast, m.target.slice(0, -1)) : undefined;
      const c = t?.columns.find((x) => x.name === m.target[m.target.length - 1]);
      if (c) { c.props = [...c.props]; merge(c.props, m.props); } else at('column');
    } else if (m.kind === 'tablegroup') { const g = ast.groups.find((x) => x.name === m.target.join('.')); if (g) merge(g.props, m.props); else at('TableGroup'); }
    else if (m.kind === 'note') { const n = ast.notes.find((x) => x.name === m.target.join('.')); if (n) merge(n.props, m.props); else at('note'); }
    else if (m.kind === 'ref') { const rs = ast.refs.filter((x) => x.name === m.target.join('.')); if (rs.length) for (const r of rs) merge(r.props, m.props); else at('relationship'); }
    else { const d = ast.deps.find((x) => x.name === m.target.join('.')); if (d) merge(d.props, m.props); else at('Dep'); }
  }
  // views: names that point at nothing
  for (const v of ast.views) for (const part of v.parts) for (const it of part.items) {
    const name = it.parts.join('.');
    const ok = part.kind === 'tables' ? !!findTable(ast, it.parts) : part.kind === 'tablegroups' ? ast.groups.some((g) => g.name === name)
      : part.kind === 'notes' ? ast.notes.some((n) => n.name === name) : ast.tables.some((t) => t.schema === name);
    if (!ok) ast.warnings.push(diag(part.kind === 'tables' ? `Unknown table "${name}"` : part.kind === 'tablegroups' ? `Unknown TableGroup "${name}"` : part.kind === 'notes' ? `Unknown note "${name}"` : `No table is in schema "${name}"`, it.range.start, it.range.end));
  }
}

/** a Dep end: `table`, `schema.table`, `table.column` or `schema.table.column` */
export function depTarget(ast: Pick<DbmlAst, 'tables'>, parts: string[]): { table?: TableAst; column?: string; missing?: string } {
  if (parts.length === 1) return { table: findTable(ast, parts) };
  if (parts.length >= 3) {
    const t = findTable(ast, parts.slice(0, -1)), c = parts[parts.length - 1];
    return t ? (t.columns.some((x) => x.name === c) ? { table: t, column: c } : { table: t, missing: c }) : {};
  }
  const t = findTable(ast, [parts[0]]);
  if (t && t.columns.some((x) => x.name === parts[1])) return { table: t, column: parts[1] };
  const whole = findTable(ast, parts); // schema.table
  if (whole) return { table: whole };
  return t ? { table: t, missing: parts[1] } : {};
}

/** The tables and sticky notes a DiagramView shows (tables also through its groups and schemas). */
export function viewMembers(ast: Pick<DbmlAst, 'tables' | 'groups' | 'notes'>, view: ViewAst): { tables: Set<TableAst>; notes: Set<string> } {
  const tables = new Set<TableAst>(), notes = new Set<string>();
  for (const part of view.parts) {
    const named = (name: string) => part.wildcard || part.items.some((it) => it.parts.join('.') === name);
    if (part.kind === 'tables') {
      if (part.wildcard) ast.tables.forEach((t) => tables.add(t));
      for (const it of part.items) { const t = findTable(ast, it.parts); if (t) tables.add(t); }
    } else if (part.kind === 'tablegroups') {
      for (const g of ast.groups) if (named(g.name)) for (const m of g.members) { const t = findTable(ast, m.table); if (t) tables.add(t); }
    } else if (part.kind === 'schemas') {
      for (const t of ast.tables) if (named(t.schema)) tables.add(t);
    } else for (const n of ast.notes) if (named(n.name)) notes.add(n.name);
  }
  return { tables, notes };
}

/** a table by name as written in a ref: alias, schema.name, or name (public first, then any schema) */
export function findTable(ast: Pick<DbmlAst, 'tables'>, parts: string[]): TableAst | undefined {
  if (parts.length >= 2) return ast.tables.find((t) => t.schema === parts[parts.length - 2] && t.name === parts[parts.length - 1]);
  const n = parts[0];
  return ast.tables.find((t) => t.alias === n) ?? ast.tables.find((t) => t.schema === 'public' && t.name === n) ?? ast.tables.find((t) => t.name === n);
}

/** Many side / one side of each end, and which end holds the foreign key. */
/** words that are part of a column type when written after it */
const TYPE_WORDS = new Set(['unsigned', 'signed', 'zerofill', 'varying', 'precision']);

/**
 * A polymorphic relationship (Rails / Laravel): the key column points at one of several tables,
 * chosen by a type column — `Ref: comments.commentable_id > posts.id [polymorphic: 'Post']` (type
 * column commentable_type) or `[polymorphic: 'kind = post']`. There is no foreign key for it.
 */
export function polymorphicOf(r: Pick<RefAst, 'settings' | 'ends' | 'op' | 'leftOptional' | 'rightOptional' | 'inline'>): { side: 0 | 1; typeColumn: string; value: string } | undefined {
  const s = r.settings.find((x) => x.key === 'polymorphic');
  if (!s) return undefined;
  const side = refShape(r).fk === 'right' ? 1 : 0;
  const col = r.ends[side].columns[0] ?? '';
  const m = /^\s*([\p{L}_][\p{L}\p{N}_]*)\s*=\s*(.*?)\s*$/u.exec(s.value);
  const value = (m ? m[2] : s.value).replace(/^['"]|['"]$/g, '');
  return { side, typeColumn: m ? m[1] : /_id$/i.test(col) ? col.replace(/_id$/i, '_type') : col + '_type', value };
}

export function refShape(r: Pick<RefAst, 'op' | 'leftOptional' | 'rightOptional' | 'inline'>) {
  const many = { left: r.op === '>' || r.op === '<>', right: r.op === '<' || r.op === '<>' };
  // the foreign key: the many side; for one-to-one the second end (in inline refs: the column itself)
  const fk: 'left' | 'right' | 'both' = r.op === '<>' ? 'both' : r.op === '>' ? 'left' : r.op === '<' ? 'right' : r.inline ? 'left' : 'right';
  return { many, fk };
}

export function enumFor(ast: Pick<DbmlAst, 'enums'>, type: string): EnumAst | undefined {
  const parts = type.split('.');
  const name = parts[parts.length - 1], schema = parts.length > 1 ? parts[parts.length - 2] : undefined;
  return ast.enums.find((e) => e.alias === type) ?? ast.enums.find((e) => e.name === name && (!schema || e.schema === schema));
}
