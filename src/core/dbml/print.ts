/** Writing DBML: names, strings, column settings, whole tables and refs (for new code and exports). */
import type { RefOp } from './parse';

const PLAIN = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const KEYWORDS = new Set(['table', 'ref', 'enum', 'note', 'project', 'tablegroup', 'indexes', 'records', 'as', 'tablepartial', 'checks', 'diagramview', 'dep', 'metadata']);
/** A name as DBML wants it: plain, or "double quoted" when it has spaces, dashes or is a keyword. */
export const quoteName = (n: string) => (PLAIN.test(n) && !KEYWORDS.has(n.toLowerCase()) ? n : `"${n.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
/** A type as written: plain (varchar(255), int[], list<text>, map<text, int>) or "quoted". */
export const quoteType = (t: string) => {
  // words the parser reads as part of the type: int unsigned, double precision, timestamp with time zone
  const bare = t.replace(/<[^]*>/, '<>').replace(/\s+(unsigned|signed|zerofill|varying|precision|with(?:out)?(?:\s+local)?\s+time\s+zone)\b/gi, '').replace(/\([^)]*\)/g, '()');
  return /^[\p{L}_][\p{L}\p{N}_.]*(<>)?(\(\))?(\[\])*$/u.test(bare) ? t : `"${t.replace(/"/g, '\\"')}"`;
};
/** A column name: plain, a document field path (address.city, items[].sku, tags[]), or "quoted". */
export const quoteField = (n: string) => (/[.[]/.test(n) && /^[\p{L}_$][\p{L}\p{N}_$]*(\[\])*(\.[\p{L}_$][\p{L}\p{N}_$]*(\[\])*)*$/u.test(n) && !/^(records|indexes|note|checks)\b/i.test(n) ? n : quoteName(n));
export const quoteString = (s: string) => (s.includes('\n') ? `'''${s.replace(/'''/g, "\\'''")}'''` : `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`);
/** A custom property value: numbers, true / false and #colours as they are, anything else quoted. */
export const propValue = (v: string) => (/^-?\d+(\.\d+)?$/.test(v) || /^(true|false)$/i.test(v) || /^#[0-9a-f]{3,8}$/i.test(v) ? v : quoteString(v));
export const tableName = (schema: string | undefined, name: string) => (schema && schema !== 'public' ? `${quoteName(schema)}.` : '') + quoteName(name);

export interface ColumnSpec {
  name: string; type: string; pk?: boolean; notNull?: boolean; unique?: boolean; increment?: boolean;
  /** DBML default exactly as written: 123, 'text', `now()`, true */
  default?: string; note?: string;
}

/** "[pk, not null, …]" for a column ('' when it has no settings). `extra` keeps settings the
 *  diagram does not model (inline refs, checks, custom properties) as they were written. */
export function columnSettings(c: ColumnSpec, extra: string[] = []) {
  const out: string[] = [];
  if (c.pk) out.push('pk');
  if (c.increment) out.push('increment');
  if (c.notNull && !c.pk) out.push('not null');
  if (c.unique && !c.pk) out.push('unique');
  if (c.default !== undefined && c.default !== '') out.push(`default: ${c.default}`);
  if (c.note) out.push(`note: ${quoteString(c.note)}`);
  out.push(...extra);
  return out.length ? `[${out.join(', ')}]` : '';
}
export const columnLine = (c: ColumnSpec, extra?: string[]) => `${quoteField(c.name)} ${quoteType(c.type || 'varchar')}${(() => { const s = columnSettings(c, extra); return s ? ' ' + s : ''; })()}`;

export interface TableSpec { schema?: string; name: string; alias?: string; headerColor?: string; note?: string; columns: ColumnSpec[] }
export function tableBlock(t: TableSpec, indent = '  ') {
  const settings: string[] = [];
  if (t.headerColor) settings.push(`headercolor: ${t.headerColor}`);
  if (t.note) settings.push(`note: ${quoteString(t.note)}`);
  return `Table ${tableName(t.schema, t.name)}${t.alias ? ' as ' + quoteName(t.alias) : ''}${settings.length ? ` [${settings.join(', ')}]` : ''} {\n${t.columns.map((c) => indent + columnLine(c)).join('\n')}${t.columns.length ? '\n' : ''}}`;
}

export interface RefSpec { from: { schema?: string; table: string; columns: string[] }; to: { schema?: string; table: string; columns: string[] }; op: RefOp; leftOptional?: boolean; rightOptional?: boolean; name?: string; settings?: string[] }
const endText = (e: RefSpec['from']) => `${tableName(e.schema, e.table)}.${e.columns.length > 1 ? `(${e.columns.map(quoteName).join(', ')})` : quoteName(e.columns[0])}`;
export function refLine(r: RefSpec) {
  return `Ref${r.name ? ' ' + quoteName(r.name) : ''}: ${endText(r.from)} ${r.leftOptional ? '?' : ''}${r.op}${r.rightOptional ? '?' : ''} ${endText(r.to)}${r.settings?.length ? ` [${r.settings.join(', ')}]` : ''}`;
}
