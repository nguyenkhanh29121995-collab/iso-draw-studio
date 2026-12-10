/** v1.24 page locks in the browser: the same rule as the server (server/src/access.ts). A locked page
 *  may only be changed by the people and groups the owner chose (and by owners and managers); for
 *  everyone else with edit access it is read-only. Pages are compared as plain data, and a page's
 *  viewport is not an edit. Page order is not part of a page: moving tabs around stays possible. */
import type { DiagramDocument, DiagramPage, Id } from './types';

type Loose = DiagramPage & { viewport?: unknown };
const same = (a: Loose, b: Loose) => {
  if (a === b) return true;
  const { viewport: _va, ...ra } = a, { viewport: _vb, ...rb } = b;
  return JSON.stringify(ra) === JSON.stringify(rb);
};

/** Locked pages that differ between two documents (changed or removed). */
export function changedLockedPages(before: DiagramDocument, after: DiagramDocument, locked: ReadonlySet<Id>): Id[] {
  if (!locked.size || before === after) return [];
  const next = new Map(after.pages.map((p) => [p.id, p]));
  const out: Id[] = [];
  for (const p of before.pages) {
    if (!locked.has(p.id)) continue;
    const q = next.get(p.id);
    if (!q || !same(p, q)) out.push(p.id);
  }
  return out;
}

/** `incoming` with every locked page as it is in `current` (a removed one back at its old place);
 *  the pages this person may edit, and the page order, come from `incoming`. */
export function keepLockedPages(current: DiagramDocument, incoming: DiagramDocument, locked: ReadonlySet<Id>): DiagramDocument {
  const changed = new Set(changedLockedPages(current, incoming, locked));
  if (!changed.size) return incoming;
  const old = new Map(current.pages.map((p) => [p.id, p]));
  const pages = incoming.pages.map((p) => (changed.has(p.id) ? old.get(p.id) ?? p : p));
  const present = new Set(pages.map((p) => p.id));
  current.pages.forEach((p, i) => { if (changed.has(p.id) && !present.has(p.id)) { pages.splice(Math.min(i, pages.length), 0, p); present.add(p.id); } });
  return { ...incoming, pages };
}
