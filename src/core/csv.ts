/** CSV reading shared by the CSV importer and data bindings (v1.23: its own small module, so data
 *  bindings do not pull every text importer into the main bundle). Comma, or semicolon when the
 *  first 200 characters hold no comma; quotes with "" escapes; blank lines skipped; cells trimmed. */
export function parseCsv(src: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',' || ch === ';' && !src.slice(0, 200).includes(',')) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); if (row.some((c) => c.trim())) rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  row.push(cell); if (row.some((c) => c.trim())) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}
