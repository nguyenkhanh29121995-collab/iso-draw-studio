import { ancestorsOf } from './model';
import type { DiagramDocument, DiagramNode, DiagramPage, Id } from './types';

export function isNodeOnLockedLayer(page: DiagramPage, node: DiagramNode) {
  const locked = new Set(page.layers.filter((layer) => layer.locked).map((layer) => layer.id));
  return locked.has(node.layerId) || ancestorsOf(page, node.id).some((parent) => locked.has(parent.layerId));
}

export const isPageFullyLocked = (page: DiagramPage) => page.locked === true
  || page.layers.length > 0 && page.layers.every((layer) => layer.locked)
  || page.nodes.length > 0 && page.nodes.every((node) => node.locked);

/** An entirely locked page is read-only until at least one layer is unlocked. */
export function changesFullyLockedPage(before: DiagramDocument, after: DiagramDocument, pageId: Id) {
  const page = before.pages.find((item) => item.id === pageId);
  if (!page || !isPageFullyLocked(page)) return false;
  const next = after.pages.find((item) => item.id === pageId);
  if (!next) return true;
  // Unlock commands may change only lock flags, even when every shape is locked.
  const withoutLocks = (p: DiagramPage) => ({ ...p, locked: false,
    layers: p.layers.map((l) => ({ ...l, locked: false })), nodes: p.nodes.map((n) => ({ ...n, locked: false })) });
  const unlockOnly = JSON.stringify(withoutLocks(page)) === JSON.stringify(withoutLocks(next))
    && (page.locked && !next.locked || page.layers.some((l, i) => l.locked && !next.layers[i]?.locked)
      || page.nodes.some((n, i) => n.locked && !next.nodes[i]?.locked));
  if (unlockOnly && !page.layers.some((l, i) => !l.locked && next.layers[i]?.locked)
    && !page.nodes.some((n, i) => !n.locked && next.nodes[i]?.locked)
    && !(next.locked && !page.locked)) return false;
  const globalKeys = ['name', 'dataSnapshot', 'liveSource', 'components', 'tokens', 'assets', 'libraries'] as const;
  if (globalKeys.some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))) return true;
  if (page.layers.length !== next.layers.length) return true;
  const oldPage = { ...page, layers: undefined, locked: undefined };
  const newPage = { ...next, layers: undefined, locked: undefined };
  if (JSON.stringify(oldPage) !== JSON.stringify(newPage)) return true;
  if (page.locked || next.locked) return true;
  return page.layers.some((layer, i) => {
    const replacement = next.layers[i];
    return replacement.id !== layer.id || replacement.name !== layer.name || replacement.visible !== layer.visible || (!layer.locked && replacement.locked);
  });
}

function changesProtectedItems<T extends { id: Id }>(before: T[], after: T[], protectedBefore: (item: T) => boolean, protectedAfter: (item: T) => boolean) {
  const old = new Map(before.map((item) => [item.id, item]));
  const next = new Map(after.map((item) => [item.id, item]));
  const protectedIds = before.filter(protectedBefore).map((item) => item.id);
  for (const id of protectedIds) {
    if (!next.has(id)) return true;
    const a = old.get(id)!, b = next.get(id)!;
    if (a !== b && JSON.stringify(a) !== JSON.stringify(b)) {
      const oldLock = a as T & { locked?: boolean }, newLock = b as T & { locked?: boolean };
      if (!(oldLock.locked && !newLock.locked
        && JSON.stringify({ ...oldLock, locked: false }) === JSON.stringify({ ...newLock, locked: false }))) return true;
    }
  }
  const protectedSet = new Set(protectedIds);
  const retainedOrder = after.filter((item) => protectedSet.has(item.id));
  if (retainedOrder.some((item, index) => item.id !== protectedIds[index])) return true;
  // An existing sibling may become protected (lock action). An entirely new
  // object may not be inserted into a layer that was already locked.
  return after.some((item) => protectedAfter(item) && !old.has(item.id));
}

/** Protect layer contents across editor commands, including cascading and bulk edits. */
export function changesLockedLayers(before: DiagramDocument, after: DiagramDocument) {
  for (const page of before.pages) {
    const locked = new Set(page.layers.filter((layer) => layer.locked).map((layer) => layer.id));
    if (!locked.size && !page.nodes.some((n) => n.locked)) continue;
    const next = after.pages.find((p) => p.id === page.id);
    // Page deletion is a separate, explicit action on the whole page.
    if (!next || next === page) continue;
    const onLockedLayer = (p: DiagramPage, n: DiagramNode) => n.locked || locked.has(n.layerId) || ancestorsOf(p, n.id).some((parent) => parent.locked || locked.has(parent.layerId));
    const edgeLocked = (edge: { layerId: Id }) => locked.has(edge.layerId);
    if (changesProtectedItems(page.nodes, next.nodes, (n) => onLockedLayer(page, n), (n) => onLockedLayer(next, n))
      || changesProtectedItems(page.edges, next.edges, edgeLocked, edgeLocked)) return true;
  }
  return false;
}

/** Check geometric constraints across single and bulk editor commands. */
export function changesConstrainedGeometry(before: DiagramDocument, after: DiagramDocument) {
  for (const page of before.pages) {
    const next = after.pages.find((p) => p.id === page.id);
    if (!next || next.nodes === page.nodes) continue;
    const constrained = page.nodes.filter((n) => n.positionLocked || n.sizeLocked);
    if (!constrained.length) continue;
    const nodes = new Map(next.nodes.map((n) => [n.id, n]));
    for (const n of constrained) {
      const t = nodes.get(n.id)?.transform, old = n.transform;
      if (!t) continue;
      if (n.positionLocked && (t.x !== old.x || t.y !== old.y || t.z !== old.z)) return true;
      if (n.sizeLocked && (t.width !== old.width || t.height !== old.height || t.depth !== old.depth)) return true;
    }
  }
  return false;
}
