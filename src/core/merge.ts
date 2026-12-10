import type { DiagramDocument } from './types';

const absent = Symbol('absent');
const conflict = Symbol('conflict');
type Value = unknown | typeof absent;
const same = (a: Value, b: Value) => a === b || a !== absent && b !== absent && JSON.stringify(a) === JSON.stringify(b);
const record = (value: Value): value is Record<string, unknown> => value !== absent && value !== null && typeof value === 'object' && !Array.isArray(value);
const identified = (value: Value): value is { id: string }[] => Array.isArray(value) && value.every((item) => record(item) && typeof item.id === 'string')
  && new Set(value.map((item) => item.id)).size === value.length;

/** Three-way merge of disjoint edits, including distinct fields on the same shape.
 * Simultaneous writes to the same primitive field stay a visible conflict. */
function mergeValue(base: Value, mine: Value, theirs: Value): Value | typeof conflict {
  if (same(mine, theirs)) return mine;
  if (same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  if (record(mine) && record(theirs) && (base === absent || record(base))) {
    const out: Record<string, unknown> = {};
    const original = base === absent ? {} : base as Record<string, unknown>;
    for (const key of new Set([...Object.keys(original), ...Object.keys(mine), ...Object.keys(theirs)])) {
      const value = mergeValue(key in original ? original[key] : absent, key in mine ? mine[key] : absent, key in theirs ? theirs[key] : absent);
      if (value === conflict) return conflict;
      if (value !== absent) out[key] = value;
    }
    return out;
  }
  if (identified(mine) && identified(theirs) && (base === absent || identified(base))) {
    const old = base === absent ? [] : base as { id: string }[];
    const ids = [...new Set([...old, ...mine, ...theirs].map((item) => item.id))];
    const lookup = (items: { id: string }[], id: string) => items.find((item) => item.id === id) ?? absent;
    const out: unknown[] = [];
    for (const id of ids) {
      const value = mergeValue(lookup(old, id), lookup(mine, id), lookup(theirs, id));
      if (value === conflict) return conflict;
      if (value !== absent) out.push(value);
    }
    const prev = old.map((item) => item.id), local = mine.map((item) => item.id), remote = theirs.map((item) => item.id);
    const retained = (order: string[]) => order.filter((id) => prev.includes(id));
    const mineMoved = !same(retained(prev), retained(local)), theirsMoved = !same(retained(prev), retained(remote));
    if (mineMoved && theirsMoved && !same(retained(local), retained(remote))) return conflict;
    if (mineMoved || theirsMoved) {
      const order = mineMoved ? local : remote;
      out.sort((a, b) => {
        const ai = order.indexOf((a as { id: string }).id), bi = order.indexOf((b as { id: string }).id);
        return ai < 0 ? 1 : bi < 0 ? -1 : ai - bi;
      });
    }
    return out;
  }
  return conflict;
}

export function mergeDocuments(base: DiagramDocument, mine: DiagramDocument, theirs: DiagramDocument): DiagramDocument | null {
  if (base.id !== mine.id || base.id !== theirs.id) return null;
  const merged = mergeValue({ ...base, updatedAt: 0 }, { ...mine, updatedAt: 0 }, { ...theirs, updatedAt: 0 });
  return merged !== conflict && merged !== absent ? { ...(merged as DiagramDocument), updatedAt: Date.now() } : null;
}
