/**
 * Suggestions while typing DBML: statement keywords (with snippets), column types and enums, the
 * settings that fit where the caret is, table names, the columns of `table.`, relationship and
 * lineage operators, and what a TableGroup / DiagramView / Metadata block can list. Types, keys and
 * index kinds follow the Project's database_type (MongoDB, Cassandra, DynamoDB, Elasticsearch, SQL).
 * Pure: works on the text and its last good AST.
 */
import { findTable, tokenize, type DbmlAst } from './parse';
import { dbKind, type DbKind } from './nosql';

export type CompletionKind = 'keyword' | 'snippet' | 'type' | 'enum' | 'table' | 'column' | 'setting' | 'value' | 'group' | 'note' | 'schema' | 'op';
export interface Completion {
  label: string; kind: CompletionKind; detail?: string;
  /** text inserted in place of the word being typed; "\u0001" marks where the caret goes */
  insert: string;
}
export interface CompletionResult { from: number; to: number; items: Completion[] }

export const CARET = '\u0001';

const TYPES = ['integer', 'int', 'bigint', 'smallint', 'serial', 'bigserial', 'decimal(10,2)', 'numeric', 'float', 'double', 'real', 'boolean', 'bool',
  'varchar', 'varchar(255)', 'char(1)', 'text', 'uuid', 'date', 'time', 'timestamp', 'timestamptz', 'datetime', 'interval', 'json', 'jsonb', 'bytea', 'blob', 'money', 'inet'];

/** column types of each NoSQL database (as DBML writes them) */
const NOSQL_TYPES: Record<Exclude<DbKind, 'sql'>, string[]> = {
  mongodb: ['objectId', 'string', 'int', 'long', 'double', 'decimal', 'bool', 'date', 'timestamp', 'object', 'object[]', 'string[]', 'int[]', 'objectId[]', 'array', 'binData', 'uuid', 'mixed'],
  cassandra: ['uuid', 'timeuuid', 'text', 'int', 'bigint', 'smallint', 'tinyint', 'varint', 'decimal', 'double', 'float', 'boolean', 'timestamp', 'date', 'time', 'duration', 'inet', 'blob', 'counter',
    'list<text>', 'set<text>', 'map<text, text>', 'frozen<>', 'object', 'object[]'],
  dynamodb: ['string', 'number', 'binary', 'boolean', 'map', 'list', 'string[]', 'number[]', 'object', 'object[]', 'null'],
  elasticsearch: ['text', 'keyword', 'long', 'integer', 'short', 'byte', 'double', 'float', 'scaled_float', 'half_float', 'boolean', 'date', 'date_nanos', 'object', 'nested', 'flattened',
    'geo_point', 'geo_shape', 'ip', 'binary', 'completion', 'search_as_you_type', 'dense_vector', 'wildcard']
};
const DATABASE_TYPES = ['PostgreSQL', 'MySQL', 'SQL Server', 'Oracle', 'MongoDB', 'Cassandra', 'ScyllaDB', 'DynamoDB', 'Elasticsearch'];

const SNIPPETS: Completion[] = [
  { label: 'Table', kind: 'snippet', detail: 'Table name { … }', insert: `Table ${CARET} {\n  id integer [pk, increment]\n}` },
  { label: 'Ref', kind: 'snippet', detail: 'Ref: a.b > c.d', insert: `Ref: ${CARET}` },
  { label: 'Enum', kind: 'snippet', detail: 'Enum name { … }', insert: `Enum ${CARET} {\n  value\n}` },
  { label: 'TableGroup', kind: 'snippet', detail: 'TableGroup name { … }', insert: `TableGroup ${CARET} {\n}` },
  { label: 'Note', kind: 'snippet', detail: "Note name { '…' }", insert: `Note ${CARET} {\n  ''\n}` },
  { label: 'Project', kind: 'snippet', detail: 'Project name { … }', insert: `Project ${CARET} {\n  database_type: 'PostgreSQL'\n}` },
  { label: 'TablePartial', kind: 'snippet', detail: 'TablePartial name { … }', insert: `TablePartial ${CARET} {\n  created_at timestamp [default: \`now()\`]\n}` },
  { label: 'DiagramView', kind: 'snippet', detail: 'DiagramView name { Tables { … } }', insert: `DiagramView ${CARET} {\n  Tables {\n  }\n}` },
  { label: 'Dep', kind: 'snippet', detail: 'Dep: a -> b (lineage)', insert: `Dep: ${CARET}` },
  { label: 'Metadata', kind: 'snippet', detail: 'Metadata Table name { key: value }', insert: `Metadata Table ${CARET} {\n}` },
  { label: 'Records', kind: 'snippet', detail: 'records table(a, b) { … }', insert: `records ${CARET}() {\n}` }
];
const set = (label: string, insert = label, detail?: string): Completion => ({ label, kind: 'setting', insert, detail });
const COLUMN_SETTINGS = [set('pk'), set('not null'), set('null'), set('unique'), set('increment'), set('default', `default: ${CARET}`), set('note', `note: '${CARET}'`),
  set('ref', `ref: > ${CARET}`, 'inline relationship'), set('check', `check: \`${CARET}\``), set('dep', `dep: <- ${CARET}`, 'lineage: built from'), set('primary key')];
const TABLE_SETTINGS = [set('headercolor', `headercolor: #${CARET}`), set('note', `note: '${CARET}'`), set('dep', `dep: <- ${CARET}`, 'lineage: built from')];
const REF_SETTINGS = [set('delete', `delete: ${CARET}`), set('update', `update: ${CARET}`), set('color', `color: #${CARET}`), set('note', `note: '${CARET}'`), set('inactive'), set('polymorphic', `polymorphic: '${CARET}'`, 'type value: Post')];
/** storage settings of a table, for the database the code targets */
const STORAGE_SETTINGS: Record<string, Completion[]> = {
  oracle: [set('tablespace', `tablespace: '${CARET}'`), set('partition_by', `partition_by: '${CARET}'`, "RANGE (created_at) INTERVAL (…)"), set('synonym', `synonym: '${CARET}'`, "'public' or a name")],
  postgres: [set('tablespace', `tablespace: '${CARET}'`), set('partition_by', `partition_by: '${CARET}'`, 'RANGE (created_at)')],
  mysql: [set('partition_by', `partition_by: '${CARET}'`, 'RANGE (YEAR(created_at)) (…)')]
};
const INDEX_SETTINGS = [set('pk'), set('unique'), set('name', `name: '${CARET}'`), set('type', `type: ${CARET}`), set('note', `note: '${CARET}'`)];
/** what a column or an index can say in each NoSQL database */
const NOSQL_COLUMN: Record<Exclude<DbKind, 'sql'>, Completion[]> = {
  mongodb: [],
  cassandra: [set('partition key', 'partition key', 'Cassandra partition key'), set('clustering key', `clustering key: ${CARET}`, 'asc | desc'), set('static', 'static', 'one value per partition')],
  dynamodb: [set('partition key', 'partition key', 'DynamoDB HASH key'), set('sort key', 'sort key', 'DynamoDB RANGE key')],
  elasticsearch: [set('analyzer', `analyzer: '${CARET}'`), set('format', `format: '${CARET}'`), set('index', 'index: false', 'not searchable'), set('copy_to', `copy_to: '${CARET}'`), set('ignore_above', `ignore_above: ${CARET}`)]
};
const NOSQL_INDEX: Record<Exclude<DbKind, 'sql'>, { types: string[]; settings: Completion[] }> = {
  mongodb: { types: ['text', '2dsphere', 'hashed'], settings: [set('expireAfterSeconds', `expireAfterSeconds: ${CARET}`, 'TTL'), set('sparse', 'sparse: true'), set('partialFilterExpression', `partialFilterExpression: \`${CARET}\``)] },
  cassandra: { types: ['sai'], settings: [] },
  dynamodb: { types: ['gsi', 'lsi'], settings: [set('projection', `projection: '${CARET}'`, 'ALL | KEYS_ONLY | INCLUDE …')] },
  elasticsearch: { types: [], settings: [] }
};
const ACTIONS = ['cascade', 'restrict', 'set null', 'set default', 'no action'].map((v): Completion => ({ label: v, kind: 'value', insert: v }));
const opItem = (op: string, detail: string): Completion => ({ label: op, kind: 'op', insert: op + ' ', detail });
const REF_OPS = [opItem('>', 'many-to-one'), opItem('<', 'one-to-many'), opItem('-', 'one-to-one'), opItem('<>', 'many-to-many')];
const DEP_OPS = [opItem('->', 'flows into'), opItem('<-', 'is built from')];

interface Block { head: string; line: string; start: number }

/**
 * Where the statement around `at` starts: a big schema is not tokenized from its first line on every
 * keystroke. A top-level statement starts at column 0 with its keyword; small texts start at 0.
 */
const STATEMENT = /\n(?=(?:Table|TableGroup|TablePartial|Ref|Enum|Note|Project|DiagramView|Dep|Metadata|Records)\b)/gi;
export function statementStart(src: string, at: number): number {
  if (at < 30_000) return 0;
  let start = 0;
  // the last statement keyword at column 0 before the caret, looked for in a window behind it
  const from = Math.max(0, at - 200_000);
  STATEMENT.lastIndex = from;
  for (let m = STATEMENT.exec(src); m && m.index < at; m = STATEMENT.exec(src)) start = m.index + 1;
  // a block comment open across that point: start from the beginning after all
  if (start && src.lastIndexOf('/*', start) > src.lastIndexOf('*/', start)) return 0;
  return start;
}

/** the { … } blocks around `at`, outermost first, from tokens (strings and comments are skipped) */
function blocksAt(src: string, at: number, base = 0): Block[] {
  const toks = tokenize(src.slice(base, at), []);
  const stack: Block[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.k === 'p' && t.v === '{') {
      // the head: the first word on the statement's line (Table, indexes, Tables, Dep…)
      let j = i; while (j > 0 && toks[j - 1].line === t.line) j--;
      const first = toks[j];
      const s = t.s + base;
      const lineStart = src.lastIndexOf('\n', s) + 1;
      stack.push({ head: first && first.k === 'id' ? first.v.toLowerCase() : '', line: src.slice(lineStart, s), start: s });
    } else if (t.k === 'p' && t.v === '}') stack.pop();
  }
  return stack;
}

/** inside a string or comment the editor offers nothing */
function quiet(src: string, at: number, base = 0): boolean {
  const problems: { message: string; at: number }[] = [];
  tokenize(src.slice(base, at), problems);
  if (problems.length) return true; // an unterminated string / expression ends at the caret
  const before = src.slice(base, at);
  if (before.lastIndexOf('/*') > before.lastIndexOf('*/')) return true;
  const ls = before.lastIndexOf('\n') + 1;
  const line = before.slice(ls).replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`/g, '');
  return line.includes('//');
}

const byName = (items: Completion[], word: string) => {
  const w = word.toLowerCase();
  const starts = items.filter((c) => c.label.toLowerCase().startsWith(w));
  const contains = w.length > 1 ? items.filter((c) => !c.label.toLowerCase().startsWith(w) && c.label.toLowerCase().includes(w)) : [];
  const seen = new Set<string>();
  return [...starts, ...contains].filter((c) => (seen.has(c.kind + c.label) ? false : (seen.add(c.kind + c.label), true))).slice(0, 40);
};

/**
 * What can be typed at `at`. `explicit` (Ctrl+Space) also answers where nothing has been typed yet.
 * `ast` is the last AST that parsed (the code being typed may not parse right now).
 */
export function completeAt(src: string, at: number, ast: DbmlAst, explicit = false): CompletionResult | undefined {
  const base = statementStart(src, at);
  if (quiet(src, at, base)) return undefined;
  const before = src.slice(0, at);
  const word = /[\p{L}\p{N}_$]*$/u.exec(before)![0];
  const from = at - word.length;
  const ls = before.lastIndexOf('\n') + 1;
  const lineBefore = src.slice(ls, from);
  const trimmed = lineBefore.trim();
  if (!explicit && !word && !/[.[\s,:(]$/.test(lineBefore)) return undefined;
  const blocks = blocksAt(src, at, base);
  const inner = blocks[blocks.length - 1], outer = blocks[0];
  const kind = dbKind(ast);
  const tableNames = (): Completion[] => ast.tables.map((t) => ({ label: t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name, kind: 'table' as const, insert: t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name, detail: `${t.columns.length} columns` }));
  const result = (items: Completion[]): CompletionResult | undefined => {
    const list = byName(items, word);
    if (!list.length || (list.length === 1 && list[0].insert === word && list[0].label === word)) return undefined;
    return { from, to: at, items: list };
  };
  // "table." → that table's columns
  const dotted = /((?:"[^"]*"|[\p{L}_$][\p{L}\p{N}_$]*)(?:\.(?:"[^"]*"|[\p{L}_$][\p{L}\p{N}_$]*))*)\.$/u.exec(lineBefore);
  if (dotted) {
    const parts = dotted[1].split('.').map((x) => x.replace(/^"|"$/g, ''));
    const t = findTable(ast, parts) ?? (parts.length === 1 ? undefined : findTable(ast, parts.slice(-1)));
    if (t) return result(t.columns.filter((c) => !c.name.startsWith('~')).map((c) => ({ label: c.name, kind: 'column', insert: c.name, detail: c.type + (c.pk ? ' · PK' : '') })));
    // "schema." → its tables
    const inSchema = ast.tables.filter((x) => x.schema === parts[parts.length - 1]);
    if (inSchema.length) return result(inSchema.map((x) => ({ label: x.name, kind: 'table', insert: x.name })));
    return undefined;
  }

  // inside [ settings ]
  const open = lineBefore.lastIndexOf('['), close = lineBefore.lastIndexOf(']');
  if (open > close) {
    const inSet = lineBefore.slice(open + 1);
    const current = inSet.slice(inSet.lastIndexOf(',') + 1).trim();
    if (/^(delete|update)\s*:\s*$/i.test(current)) return result(ACTIONS);
    if (/^type\s*:\s*$/i.test(current)) return result((kind === 'sql' ? ['btree', 'hash', 'gin', 'gist'] : NOSQL_INDEX[kind].types).map((v) => ({ label: v, kind: 'value' as const, insert: v })));
    if (/^clustering key\s*:\s*$/i.test(current)) return result(['asc', 'desc'].map((v) => ({ label: v, kind: 'value' as const, insert: v })));
    if (/^projection\s*:\s*'?$/i.test(current)) return undefined;
    if (/^(ref\s*:\s*[<>-]+|dep\s*:\s*(->|<-))\s*$/i.test(current)) return result(tableNames());
    if (/^ref\s*:\s*$/i.test(current)) return result(REF_OPS);
    if (/^dep\s*:\s*$/i.test(current)) return result(DEP_OPS);
    if (current.includes(':')) return undefined; // typing a value
    const head = inner?.head;
    if (head === 'indexes') return result(kind === 'sql' ? INDEX_SETTINGS : [...INDEX_SETTINGS, ...NOSQL_INDEX[kind].settings]);
    if (!inner && /^ref\b/i.test(trimmed)) return result(REF_SETTINGS);
    if (!inner && /^table\b/i.test(trimmed)) {
      const db = (ast.project?.databaseType ?? '').toLowerCase();
      const storage = /oracle/.test(db) ? STORAGE_SETTINGS.oracle : /postgres/.test(db) ? STORAGE_SETTINGS.postgres : /mysql|maria/.test(db) ? STORAGE_SETTINGS.mysql : [];
      return result([...TABLE_SETTINGS, ...storage]);
    }
    if (!inner && /^(tablegroup|note|dep)\b/i.test(trimmed)) return result([set('color', `color: #${CARET}`), ...(/^note/i.test(trimmed) ? [] : [set('note', `note: '${CARET}'`)])]);
    if (head === 'table' || head === 'tablepartial') return result(kind === 'sql' ? COLUMN_SETTINGS : [...NOSQL_COLUMN[kind], ...COLUMN_SETTINGS.filter((c) => !(kind !== 'mongodb' && c.label === 'increment'))]);
    if (head === 'ref') return result(REF_SETTINGS);
    return undefined;
  }

  // top level
  if (!inner) {
    if (!trimmed) return word || explicit ? result(SNIPPETS) : undefined;
    if (/^(ref)(\s+\S+)?\s*:/i.test(trimmed)) {
      // after an endpoint: the operator; otherwise a table
      if (/[\p{L}\p{N}_"]\.[\p{L}\p{N}_"(),\s]+\s$/u.test(lineBefore) && !/[<>-]\s*$/.test(lineBefore)) return result(REF_OPS);
      return result(tableNames());
    }
    if (/^dep(\s+\S+)?\s*:/i.test(trimmed)) {
      if (/[\p{L}\p{N}_"]\s$/u.test(lineBefore) && !/(->|<-)\s*$/.test(lineBefore) && !/:\s*$/.test(lineBefore)) return result(DEP_OPS);
      return result(tableNames());
    }
    if (/^metadata$/i.test(trimmed)) return result(['Table', 'Column', 'TableGroup', 'Note', 'Ref', 'Dep'].map((v) => ({ label: v, kind: 'keyword' as const, insert: v + ' ' })));
    if (/^metadata\s+(table|column)$/i.test(trimmed)) return result(tableNames());
    if (/^metadata\s+tablegroup$/i.test(trimmed)) return result(ast.groups.map((g) => ({ label: g.name, kind: 'group' as const, insert: g.name })));
    if (/^records$/i.test(trimmed)) return result(tableNames());
    return undefined;
  }

  const head = inner.head;
  // a column: name, then its type
  if ((head === 'table' || head === 'tablepartial') && blocks.length === 1) {
    if (!trimmed) return explicit || word ? result([...['indexes', 'Note', 'checks', 'records'].map((v) => ({ label: v, kind: 'keyword' as const, insert: v === 'Note' ? `Note: '${CARET}'` : `${v} {\n    ${CARET}\n  }` })),
      ...ast.partials.map((p) => ({ label: '~' + p.name, kind: 'keyword' as const, insert: '~' + p.name, detail: 'TablePartial' }))]) : undefined;
    // a column, or a field of a document (address.city, items[].sku)
    if (/^("[^"]*"|[\p{L}_$][\p{L}\p{N}_$]*(?:\[\])?(?:\.[\p{L}_$][\p{L}\p{N}_$]*(?:\[\])?)*)\s+$/u.test(lineBefore.trimStart())) {
      return result([...ast.enums.map((e) => ({ label: e.schema !== 'public' ? `${e.schema}.${e.name}` : e.name, kind: 'enum' as const, insert: e.schema !== 'public' ? `${e.schema}.${e.name}` : e.name, detail: e.values.map((v) => v.name).join(' | ') })),
        ...(kind === 'sql' ? TYPES : NOSQL_TYPES[kind]).map((x) => ({ label: x, kind: 'type' as const, insert: x.replace('<>', `<${CARET}>`) }))]);
    }
    return undefined;
  }
  // indexes { (a, b) }: the table's columns
  if (head === 'indexes' && outer) {
    const tname = /^\s*table\s+((?:"[^"]*"|[^\s[{.])+(?:\.(?:"[^"]*"|[^\s[{.])+)?)/i.exec(outer.line)?.[1];
    const t = tname ? findTable(ast, tname.split('.').map((x) => x.replace(/^"|"$/g, ''))) : undefined;
    return t ? result(t.columns.map((c) => ({ label: c.name, kind: 'column', insert: c.name, detail: c.type }))) : undefined;
  }
  if (head === 'project') {
    if (/database_type\s*:\s*'?$/i.test(lineBefore.trim())) return result(DATABASE_TYPES.map((v) => ({ label: v, kind: 'value' as const, insert: /'$/.test(lineBefore) ? `${v}'` : `'${v}'` })));
    if (!trimmed) return result([set('database_type', `database_type: '${CARET}'`), set('Note', `Note: '${CARET}'`)]);
    return undefined;
  }
  if (head === 'tablegroup' || head === 'tables') return result(tableNames());
  if (head === 'tablegroups') return result(ast.groups.map((g) => ({ label: g.name, kind: 'group', insert: g.name })));
  if (head === 'notes') return result(ast.notes.map((n) => ({ label: n.name, kind: 'note', insert: n.name })));
  if (head === 'schemas') return result([...new Set(ast.tables.map((t) => t.schema))].map((sc) => ({ label: sc, kind: 'schema', insert: sc })));
  if (head === 'diagramview') return result(['Tables', 'TableGroups', 'Notes', 'Schemas'].map((v) => ({ label: v, kind: 'keyword', insert: `${v} {\n    ${CARET}\n  }` })));
  if (head === 'dep') {
    if (!trimmed) return result([...tableNames(), set('note', `note: '${CARET}'`), set('color', `color: #${CARET}`)]);
    if (/[\p{L}\p{N}_"]\s$/u.test(lineBefore) && !/(->|<-)\s*$/.test(lineBefore)) return result(DEP_OPS);
    return result(tableNames());
  }
  if (head === 'ref') {
    if (/[\p{L}\p{N}_"]\.[\p{L}\p{N}_"(),\s]+\s$/u.test(lineBefore) && !/[<>-]\s*$/.test(lineBefore)) return result(REF_OPS);
    return result(tableNames());
  }
  return undefined;
}

/** The text after accepting `c`, and where the caret goes. */
export function acceptCompletion(src: string, r: CompletionResult, c: Completion): { text: string; caret: number } {
  // a snippet's lines take the indentation of the line it is typed on
  const ls = src.lastIndexOf('\n', r.from - 1) + 1;
  const indent = /^[ \t]*/.exec(src.slice(ls))![0];
  const body = c.insert.replace(/\n/g, '\n' + indent);
  const mark = body.indexOf(CARET);
  const clean = body.replace(CARET, '');
  return { text: src.slice(0, r.from) + clean + src.slice(r.to), caret: r.from + (mark < 0 ? clean.length : mark) };
}
