/** v1.24 — who may do what in a project.
 *
 *  A person's role is the strongest of: owner (made it), the group the project belongs to (team
 *  project: managers of that group act as owners, its members get the project's group role), being
 *  added personally, and the groups added to the project. The "Manage" role (add / remove people
 *  and groups, links, page locks — not delete the project) counts as edit while the admin has the
 *  Manage role switched off.
 *
 *  Per-page edit locks: a locked page may only be changed by the people and groups listed on it,
 *  and by the project's owner and managers. Everyone else with edit access sees that page read-only.
 *  The checks below compare pages as plain JSON (a page's viewport is not an edit), so the REST save,
 *  the live rooms and the browser apply the same rule.
 *
 *  Pure functions: app.ts, collab.ts and the tests use them. */
import { ROLE_RANK, type AccessFacts, type Grant, type PageLockRow, type Role } from './store/types.js';
import { deepEqual, type Json } from './ymodel.js';

export const GRANTS: readonly Grant[] = ['view', 'edit', 'manage'];
export const isGrant = (v: unknown): v is Grant => v === 'view' || v === 'edit' || v === 'manage';
export const atLeast = (role: Role | null, min: Role) => !!role && ROLE_RANK[role] >= ROLE_RANK[min];
export const stronger = (a: Role | null, b: Role | null): Role | null => !a ? b : !b ? a : ROLE_RANK[a] >= ROLE_RANK[b] ? a : b;

export interface ProjectRef { ownerId: string; groupId?: string | null; groupRole?: 'view' | 'edit' }

/** The person's role in the project (null = no access). `managers` = the admin's Manage switch. */
export function effectiveRole(p: ProjectRef, userId: string | undefined, f: AccessFacts, managers = true): Role | null {
  if (!userId) return null;
  if (p.ownerId === userId) return 'owner';
  if (p.groupId && f.ownerGroup?.manager) return 'owner';
  let best: Role | null = p.groupId && f.ownerGroup ? (p.groupRole === 'view' ? 'view' : 'edit') : null;
  best = stronger(best, f.memberRole);
  for (const g of f.groupRoles) best = stronger(best, g);
  if (best === 'manage' && !managers) best = 'edit';
  return best;
}

/** Which way a project reaches the person (where the project list shows it). */
export function scopeOf(p: ProjectRef & { facts: AccessFacts }, userId: string): 'mine' | 'team' | 'shared' {
  if (p.groupId && (p.facts.ownerGroup || p.ownerId === userId)) return 'team';
  return p.ownerId === userId ? 'mine' : 'shared';
}

/** May this person edit this locked page? (owners and managers always may) */
export function mayEditPage(lock: Pick<PageLockRow, 'userIds' | 'groupIds'>, userId: string, groupIds: ReadonlySet<string>, role: Role | null): boolean {
  if (atLeast(role, 'manage')) return true;
  return lock.userIds.includes(userId) || lock.groupIds.some((g) => groupIds.has(g));
}
/** The pages of this project the person cannot change (empty for viewers: they change nothing anyway). */
export function lockedPagesFor(locks: PageLockRow[], userId: string, groupIds: ReadonlySet<string>, role: Role | null): string[] {
  if (!atLeast(role, 'edit') || atLeast(role, 'manage')) return [];
  return locks.filter((l) => !mayEditPage(l, userId, groupIds, role)).map((l) => l.pageId);
}

type Page = { id?: unknown; viewport?: unknown; [k: string]: unknown };
const pagesOf = (doc: unknown): Page[] => {
  const pages = doc && typeof doc === 'object' ? (doc as { pages?: unknown }).pages : undefined;
  return Array.isArray(pages) ? pages.filter((p): p is Page => !!p && typeof p === 'object') : [];
};
/** the same page for the purpose of a lock: everything but the viewport */
export function samePage(a: Page, b: Page): boolean {
  if (a === b) return true;
  const { viewport: _va, ...ra } = a, { viewport: _vb, ...rb } = b;
  return deepEqual(ra, rb);
}
/** Locked pages that differ between two documents (changed, removed). */
export function changedLockedPages(before: unknown, after: unknown, locked: ReadonlySet<string> | readonly string[]): string[] {
  const set = locked instanceof Set ? locked : new Set(locked as readonly string[]);
  if (!set.size) return [];
  const next = new Map(pagesOf(after).map((p) => [String(p.id), p]));
  const out: string[] = [];
  for (const p of pagesOf(before)) {
    const id = String(p.id);
    if (!set.has(id)) continue;
    const q = next.get(id);
    if (!q || !samePage(p, q)) out.push(id);
  }
  return out;
}
/** The document with every locked page put back as it was before (a removed one at its old place);
 *  null when no locked page changed. Pages the person may edit keep their changes, and the order of
 *  the pages stays as it is now. */
export function restoreLockedPages(before: Json, after: Json, locked: ReadonlySet<string>): Json | null {
  const changed = new Set(changedLockedPages(before, after, locked));
  if (!changed.size) return null;
  const old = pagesOf(before), now = pagesOf(after);
  const oldById = new Map(old.map((p) => [String(p.id), p]));
  const pages: Page[] = now.map((p) => (changed.has(String(p.id)) ? oldById.get(String(p.id)) ?? p : p));
  const present = new Set(pages.map((p) => String(p.id)));
  old.forEach((p, i) => { const id = String(p.id); if (changed.has(id) && !present.has(id)) { pages.splice(Math.min(i, pages.length), 0, p); present.add(id); } });
  return { ...(after as Record<string, Json>), pages: pages as unknown as Json };
}
/** For a whole-document write by someone with locked pages: their pages win, the locked ones stay as they are. */
export function keepLockedPages(current: unknown, incoming: Json, locked: ReadonlySet<string>): Json {
  return restoreLockedPages(current as Json, incoming, locked) ?? incoming;
}
