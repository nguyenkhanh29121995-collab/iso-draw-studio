/**
 * Structural diff/patch for plain-JSON documents, used to persist the FULL undo
 * history compactly: consecutive history entries share almost everything, so each
 * step is stored as a small patch instead of a whole document copy.
 *
 * Supported values are what DiagramDocument contains: JSON primitives, plain
 * objects and arrays. Arrays whose items all have a string `id` (pages, nodes,
 * edges, layers, comments…) are diffed by id, so moving one node in a 1 000-node
 * page stays a few bytes. Other arrays are replaced wholesale when they differ.
 */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** A patch turning document A into document B. `undefined` ⇒ values are identical. */
export type Patch =
  | { t: 'set'; v: Json }                                   // replace this value entirely
  | { t: 'obj'; s: Record<string, Patch>; d?: string[] }    // object: patch keys in `s`, delete keys in `d`
  | { t: 'arr'; order?: string[]; s?: Record<string, Patch>; rm?: string[]; ins?: [number, Json][] }; // id-keyed array
// With `order`, older patches had no `rm`: then every id missing from `order` is dropped (as before).
// 'arr' without `order`: keep base order, drop ids in `rm`, then splice `ins` at the given
// final indexes. `order` (full id list, with `ins` additions keyed by id in `s`… not needed) is
// only stored when the relative order of surviving items changed (toFront/toBack).

const isObj = (v: unknown): v is Record<string, Json> => !!v && typeof v === 'object' && !Array.isArray(v);
const hasIds = (v: Json[]): v is ({ id: string } & Record<string, Json>)[] => {
  if (!v.length) return false;
  const seen = new Set<string>();
  for (const x of v) {
    if (!isObj(x) || typeof x.id !== 'string' || seen.has(x.id)) return false;
    seen.add(x.id);
  }
  return true;
};

function eq(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!eq(a[i], b[i])) return false;
    return true;
  }
  if (typeof a !== 'object') return false;
  if (!isObj(a) || !isObj(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!(k in b) || !eq(a[k], b[k])) return false;
  return true;
}

/** Patch from `a` to `b`, or undefined when deep-equal. */
export function diffValue(a: Json, b: Json): Patch | undefined {
  if (a === b) return undefined;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (hasIds(a) && hasIds(b)) {
      const byA = new Map(a.map((x) => [x.id, x]));
      const bIds = new Set(b.map((x) => x.id));
      const s: Record<string, Patch> = {};
      const rm = a.filter((x) => !bIds.has(x.id)).map((x) => x.id);
      const ins: [number, Json][] = [];
      const keptB: string[] = [];
      let changed = rm.length > 0;
      for (let i = 0; i < b.length; i++) {
        const item = b[i], prev = byA.get(item.id);
        if (!prev) { ins.push([i, item]); changed = true; continue; }
        keptB.push(item.id);
        if (prev === item) continue;
        const p = diffValue(prev, item);
        if (p) { s[item.id] = p; changed = true; }
      }
      // did the surviving items keep their relative order?
      const keptA = a.filter((x) => bIds.has(x.id)).map((x) => x.id);
      const reordered = keptA.length !== keptB.length || keptA.some((id, i) => keptB[i] !== id);
      if (!changed && !reordered) return undefined;
      const patch: Patch = { t: 'arr' };
      // `rm` is written next to `order` too (even empty): it tells applyPatch that items missing from
      // `order` were not removed by this change — they were added by someone else meanwhile
      if (reordered) { patch.order = b.map((x) => x.id); patch.rm = rm; }
      else { if (rm.length) patch.rm = rm; if (ins.length) patch.ins = ins; }
      if (reordered && ins.length) patch.ins = ins; // values for ids `order` references but base lacks
      if (Object.keys(s).length) patch.s = s;
      return patch;
    }
    return eq(a, b) ? undefined : { t: 'set', v: b };
  }
  if (isObj(a) && isObj(b)) {
    const s: Record<string, Patch> = {};
    const d: string[] = [];
    for (const k of Object.keys(a)) if (!(k in b)) d.push(k);
    for (const k of Object.keys(b)) {
      if (a[k] === b[k]) continue;
      const p = diffValue(k in a ? a[k] : undefined as unknown as Json, b[k]);
      if (p) s[k] = p;
      else if (!(k in a)) s[k] = { t: 'set', v: b[k] };
    }
    if (!Object.keys(s).length && !d.length) return undefined;
    const patch: Patch = { t: 'obj', s };
    if (d.length) patch.d = d;
    return patch;
  }
  return { t: 'set', v: b };
}

/** Apply a patch produced by diffValue. Never mutates `a`; unchanged subtrees keep identity. */
export function applyPatch(a: Json, patch: Patch | undefined): Json {
  if (patch === undefined) return a;
  switch (patch.t) {
    case 'set': return patch.v;
    case 'obj': {
      const base = isObj(a) ? a : {};
      const out: Record<string, Json> = { ...base };
      for (const k of patch.d ?? []) delete out[k];
      for (const [k, p] of Object.entries(patch.s)) out[k] = applyPatch(k in base ? base[k] : (undefined as unknown as Json), p);
      return out;
    }
    case 'arr': {
      const base = Array.isArray(a) && hasIds(a as Json[]) ? (a as ({ id: string } & Record<string, Json>)[]) : [];
      const byId = new Map(base.map((x) => [x.id, x as Json]));
      const inserted = new Map<number, Json>(patch.ins ?? []);
      const insById = new Map((patch.ins ?? []).map(([, v]) => [isObj(v) ? String(v.id) : '', v]));
      let out: Json[];
      if (patch.order) {
        out = patch.order.map((id) => byId.get(id) ?? insById.get(id)).filter((x): x is Json => x !== undefined);
        if (patch.rm) {
          // items this patch never heard of (added concurrently) stay, right after their old neighbour
          const removed = new Set(patch.rm), listed = new Set(patch.order);
          let anchor: string | undefined;
          for (const x of base) {
            if (removed.has(x.id)) continue;
            if (!listed.has(x.id)) {
              const at = anchor === undefined ? 0 : out.findIndex((y) => isObj(y) && y.id === anchor) + 1;
              out.splice(at, 0, x as Json);
            }
            anchor = x.id;
          }
        }
      } else {
        const rm = new Set(patch.rm ?? []);
        out = base.filter((x) => !rm.has(x.id)) as Json[];
        for (const [at, v] of [...inserted].sort((x, y) => x[0] - y[0])) out.splice(Math.min(at, out.length), 0, v);
      }
      return out.map((item) => {
        const id = isObj(item) ? String(item.id) : '';
        return applyPatch(item, patch.s?.[id]);
      });
    }
  }
}

export const deepEqual = eq;

/* ---------------------------------------------------------------- history chains */

export interface DeltaStep { label: string; patch?: Patch }
/**
 * Delta-encoded undo history. The live document is the anchor (it is saved next
 * to this), so every step is stored relative to it:
 *  - `past`: newest-first; past[0].patch turns the current document into the state
 *    before the newest change, past[1] turns that into the one before, …
 *  - `future`: newest-first relative to current (redo order).
 */
export interface DeltaHistory { v: 2; docId: string; past: DeltaStep[]; future: DeltaStep[] }

export function encodeChain(current: Json, entries: { label: string; doc: Json }[]): DeltaStep[] {
  const out: DeltaStep[] = [];
  let anchor = current;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    out.push({ label: e.label, patch: diffValue(anchor, e.doc) });
    anchor = e.doc;
  }
  return out;
}

export function decodeChain(current: Json, steps: DeltaStep[]): { label: string; doc: Json }[] {
  const out: { label: string; doc: Json }[] = [];
  let anchor = current;
  for (const s of steps) {
    anchor = applyPatch(anchor, s.patch);
    out.push({ label: s.label, doc: anchor });
  }
  return out.reverse(); // oldest-first, matching History.past ordering
}
