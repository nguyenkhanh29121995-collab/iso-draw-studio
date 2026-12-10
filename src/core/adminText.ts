/** Plain helpers behind the Admin panel: reading a list of people from CSV text, and the
 *  difference between two saved settings. */

/** Rows of a CSV / TSV / ";"-separated text, quotes understood. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"' && cell === '') q = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell.trim()); if (row.some((c) => c)) rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  row.push(cell.trim()); if (row.some((c) => c)) rows.push(row);
  return rows;
}
/** { email, name, group } from CSV rows: a header row names the columns (email / name / group, in
 *  English or Vietnamese), otherwise the order is email, name, group. */
export function peopleFromCsv(text: string): { email: string; name?: string; group?: string }[] {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd'));
  const find = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  let ie = find('email', 'e-mail', 'mail'), iname = find('name', 'ho ten', 'ten'), ig = find('group', 'nhom', 'team', 'phong');
  const hasHead = ie >= 0 && !/@/.test(rows[0][ie] ?? '');
  if (!hasHead) { ie = 0; iname = 1; ig = 2; }
  return rows.slice(hasHead ? 1 : 0).map((r) => ({ email: (r[ie] ?? '').toLowerCase(), name: iname >= 0 ? r[iname] || undefined : undefined, group: ig >= 0 ? r[ig] || undefined : undefined })).filter((r) => r.email);
}

/** "branding.appName" → value, arrays and leaves as JSON, for a readable diff */
function flat(o: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (o && typeof o === 'object' && !Array.isArray(o)) { for (const [k, v] of Object.entries(o)) flat(v, prefix ? prefix + '.' + k : k, out); }
  else out[prefix] = JSON.stringify(o);
  return out;
}
export function settingsDiff(before: unknown, after: unknown): { path: string; from: string; to: string }[] {
  const a = flat(before), b = flat(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort().map((k) => ({ path: k, from: a[k] ?? '—', to: b[k] ?? '—' }));
}
