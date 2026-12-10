/** The backend orders by descending audit id, not timestamp. Preserve the older loaded tail
 * only if the new head overlaps it; otherwise reset the cursor rather than skip entries. */
export function mergeAuditHead<T extends { id: number }>(old: T[], oldNext: number | null, head: T[], headNext: number | null, maxRows = 1000) {
  if (!headNext || !head.length || !old.some(e => e.id === head[head.length - 1].id)) return { rows: head, next: headNext };
  const last = head[head.length - 1].id;
  const combined = [...head, ...old.filter(e => e.id < last)];
  const rows = combined.slice(0, maxRows);
  return { rows, next: combined.length > rows.length ? rows[rows.length - 1].id : oldNext };
}
