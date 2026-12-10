import type { DiagramDocument } from './types';

export interface VersionChange { page: string; item: string; kind: 'added' | 'removed' | 'changed'; fields: string[] }

function fields(before: unknown, after: unknown, prefix = ''): string[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (before && after && typeof before === 'object' && typeof after === 'object' && !Array.isArray(before) && !Array.isArray(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) =>
      fields((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], prefix ? `${prefix}.${key}` : key));
  }
  return [prefix || 'value'];
}

/** Compare saved diagram records by stable IDs; no state mutation or render required. */
export function diffVersions(before: DiagramDocument, after: DiagramDocument): VersionChange[] {
  const changes: VersionChange[] = [];
  const oldPages = new Map(before.pages.map((page) => [page.id, page]));
  const newPages = new Map(after.pages.map((page) => [page.id, page]));
  for (const id of new Set([...oldPages.keys(), ...newPages.keys()])) {
    const a = oldPages.get(id), b = newPages.get(id), page = b?.name ?? a?.name ?? id;
    if (!a || !b) { changes.push({ page, item: 'Page', kind: b ? 'added' : 'removed', fields: [] }); continue; }
    const pageFields = fields({ name: a.name, background: a.background, locked: a.locked, timeline: a.timeline },
      { name: b.name, background: b.background, locked: b.locked, timeline: b.timeline });
    if (pageFields.length) changes.push({ page, item: 'Page', kind: 'changed', fields: pageFields });
    for (const [label, older, newer] of [
      ['Block', a.nodes, b.nodes], ['Connector', a.edges, b.edges], ['Layer', a.layers, b.layers]
    ] as const) {
      const left = new Map(older.map((item) => [item.id, item]));
      const right = new Map(newer.map((item) => [item.id, item]));
      for (const key of new Set([...left.keys(), ...right.keys()])) {
        const oldItem = left.get(key), newItem = right.get(key);
        const item = label === 'Block'
          ? `${label}: ${((newItem ?? oldItem) as typeof a.nodes[number]).text.title || key}`
          : label === 'Layer' ? `${label}: ${((newItem ?? oldItem) as typeof a.layers[number])?.name ?? key}` : `${label}: ${key}`;
        if (!oldItem || !newItem) changes.push({ page, item, kind: newItem ? 'added' : 'removed', fields: [] });
        else {
          const changed = fields(oldItem, newItem).filter((field) => field !== 'id');
          if (changed.length) changes.push({ page, item, kind: 'changed', fields: changed });
        }
      }
    }
  }
  return changes;
}
