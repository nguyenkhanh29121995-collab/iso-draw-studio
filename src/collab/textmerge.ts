/**
 * Plain-string diff and three-way merge for collaborative text (no Yjs here, so the editor can use it
 * without loading Yjs). SOURCE OF TRUTH: src/collab/textmerge.ts; server/src/textmerge.ts is a copy.
 */

/** One replacement in a string: `base.slice(start, end)` becomes `text`. */
export interface Hunk { start: number; end: number; text: string }

/**
 * Character diff as hunks (offsets in UTF-16 units, like String.slice). Works on code points, so an
 * emoji is never cut in half. LCS between the common prefix and suffix; one hunk when that is long.
 */
export function diffText(a: string, b: string): Hunk[] {
  if (a === b) return [];
  const A = Array.from(a), B = Array.from(b);
  const at = new Array<number>(A.length + 1);
  at[0] = 0;
  for (let i = 0; i < A.length; i++) at[i + 1] = at[i] + A[i].length;
  let p = 0;
  while (p < A.length && p < B.length && A[p] === B[p]) p++;
  let s = 0;
  while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
  const n = A.length - p - s, m = B.length - p - s;
  if (!n || !m || n * m > 250_000) return [{ start: at[p], end: at[p + n], text: B.slice(p, p + m).join('') }];
  const w = m + 1;
  const lcs = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    lcs[i * w + j] = A[p + i] === B[p + j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
  const hunks: Hunk[] = [];
  let i = 0, j = 0, open: { from: number; to: number; text: string } | null = null;
  const close = () => { if (open) { hunks.push({ start: at[open.from], end: at[open.to], text: open.text }); open = null; } };
  while (i < n || j < m) {
    if (i < n && j < m && A[p + i] === B[p + j]) { close(); i++; j++; continue; }
    open ??= { from: p + i, to: p + i, text: '' };
    if (j < m && (i >= n || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) { open.text += B[p + j]; j++; }
    else { open.to++; i++; }
  }
  close();
  return hunks;
}

/**
 * Three-way merge of a string: `mine` and `theirs` both started from `base`. Changes in different
 * places are both kept; two insertions at the same spot keep both (theirs first); where the two
 * changed the same characters, mine wins for that stretch.
 */
export function mergeText(base: string, mine: string, theirs: string): string {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  type H = Hunk & { mine: boolean };
  const all: H[] = [...diffText(base, mine).map((h) => ({ ...h, mine: true })), ...diffText(base, theirs).map((h) => ({ ...h, mine: false }))]
    .sort((a, b) => a.start - b.start || a.end - b.end || (a.mine ? 1 : -1));
  let out = '', pos = 0;
  for (let k = 0; k < all.length;) {
    // a cluster: hunks whose base ranges overlap (insertions at one point overlap each other only)
    const cluster = [all[k]];
    let start = all[k].start, end = all[k].end;
    for (k++; k < all.length; k++) {
      const h = all[k];
      const sameInsert = h.start === h.end && start === end && h.start === start;
      if (!(h.start < end || sameInsert)) break;
      cluster.push(h); end = Math.max(end, h.end);
    }
    out += base.slice(pos, start);
    const owners = new Set(cluster.map((h) => h.mine));
    if (owners.size === 1 || start === end) {
      // one side only, or several insertions at the same point: apply them all in order
      let at = start;
      for (const h of cluster) { out += base.slice(at, h.start) + h.text; at = Math.max(at, h.end); }
      out += base.slice(at, end);
    } else {
      // both changed this stretch: my version of it
      let at = start;
      for (const h of cluster.filter((c) => c.mine)) { out += base.slice(at, h.start) + h.text; at = h.end; }
      out += base.slice(at, end);
    }
    pos = end;
  }
  return out + base.slice(pos);
}

/** Where a caret at `pos` in `before` belongs after the text became `after` (someone else typed). */
export function moveCaret(before: string, after: string, pos: number): number {
  let shift = 0;
  for (const h of diffText(before, after)) {
    if (h.end <= pos) shift += h.text.length - (h.end - h.start);
    else if (h.start < pos) return h.start + shift + h.text.length; // inside a replaced stretch: after it
    else break;
  }
  return Math.max(0, Math.min(after.length, pos + shift));
}
