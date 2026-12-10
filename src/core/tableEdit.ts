/** Editing a table row typed as "name type" (TableCellEditor). */
import type { TableColumn } from './types';

/** "street varchar(80)" → leaf name + type; quotes allow spaces in the name */
export function parseCell(value: string): { name: string; type?: string } | undefined {
  const m = /^\s*(?:"([^"]+)"|`([^`]+)`|(\S+))\s*(.*?)\s*$/.exec(value);
  if (!m) return undefined;
  const name = (m[1] ?? m[2] ?? m[3] ?? '').trim();
  return name ? { name, type: m[4] || undefined } : undefined;
}
export const leafOf = (name: string) => name.slice(name.lastIndexOf('.') + 1);
export const parentOf = (name: string) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.') + 1) : '');
export const quoteLeaf = (leaf: string) => (/\s/.test(leaf) ? `"${leaf}"` : leaf);

/** The table's columns with `column` renamed / retyped (a document field's children follow its new name). */
export function editColumn(columns: TableColumn[], column: string, value: string): TableColumn[] | undefined {
  const cell = parseCell(value);
  const at = columns.findIndex((c) => c.name === column);
  if (!cell || at < 0) return undefined;
  const name = parentOf(column) + cell.name;
  if (name !== column && columns.some((c) => c.name === name)) return undefined; // taken
  return columns.map((c, i) => {
    if (i === at) return { ...c, name, type: cell.type ?? c.type };
    if (name !== column && c.name.startsWith(column + '.')) return { ...c, name: name + c.name.slice(column.length) };
    return c;
  });
}

