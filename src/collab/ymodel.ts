/**
 * Iso Draw Studio document ⇄ Yjs mapping, shared by the browser and the server.
 *
 * SOURCE OF TRUTH: src/collab/ymodel.ts and src/collab/textmerge.ts. server/src/ has verbatim copies
 * (the server is built on its own); tests/core/ymodel-sync.test.ts fails when they drift apart.
 *
 * Layout inside a Y.Doc:
 *  - `doc.getMap('doc')` mirrors the DiagramDocument.
 *  - Plain objects become Y.Maps, so two people changing different fields of one block (title vs
 *    fill colour, x vs width) both keep their change.
 *  - Arrays whose items carry a unique string `id` under the keys in COLLECTION_KEYS (pages, nodes,
 *    edges, layers, comments…) become "collections": a Y.Map of items keyed by id plus a Y.Array of
 *    ids for the z-order. Adding, deleting and editing different items never collide; a concurrent
 *    re-order can leave an id twice in the order array, readers keep the first one.
 *  - Free text (titles, subtitles, labels, names, comments, data values, a page's DBML code —
 *    TEXT_KEYS) is a Y.Text:
 *    two people typing in the same title at once both keep their characters.
 *  - Every other array (waypoints, tags, ports…) and the values under ATOMIC_KEYS are stored whole:
 *    the last writer wins for that one value, which never needs a conflict dialog.
 *  - `doc.getMap('meta').get('gen')` names the generation: a Y.Doc rebuilt from plain JSON (a legacy
 *    project, a REST write while no room was open) gets a new one, and old local state of an older
 *    generation is never merged into it.
 */
import * as Y from 'yjs';
import { diffText, mergeText } from './textmerge.js';

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
type Item = Obj & { id: string };
type YType = Y.AbstractType<unknown>;

/** Arrays under these keys are id-keyed collections when every item has a unique string `id`. */
/** Which shape of the shared document a browser writes (v1.31.1). Raised whenever COLLECTION_KEYS
 *  changes: a browser that writes an older shape could replace a list others edit item by item, so
 *  the server keeps it out of the live room and tells it to reload. */
export const COLLAB_MODEL = 2;
// v1.31: a page's step simulation too — its steps and the changes, flows, numbers, callouts and notes
// in each — so two people editing different steps (or different parts of one step) both keep theirs
export const COLLECTION_KEYS = new Set(['pages', 'nodes', 'edges', 'layers', 'comments', 'replies', 'guides', 'tour', 'libraries', 'items', 'components', 'tokens', 'tracks',
  'steps', 'changes', 'flows', 'metrics', 'callouts', 'annotations']);
/** Object values under these keys are replaced as a whole (opaque payloads, not edited field by field). */
const ATOMIC_KEYS = new Set(['dataSnapshot', 'expandedSize', 'viewport', 'camera', 'appearance']);
/** Records whose VALUES are opaque (asset id → asset with a large data URL). */
const ATOMIC_CHILDREN = new Set(['assets']);
/** String values under these keys are collaborative text (Y.Text), merged character by character. */
export const TEXT_KEYS = new Set(['title', 'subtitle', 'label', 'tooltip', 'text', 'name', 'description', 'dbml']);
/** Records whose string VALUES are collaborative text (a block's data fields). */
const TEXT_CHILDREN = new Set(['data']);

const ORDER = '__order', ITEMS = '__items';
export const ROOT = 'doc', META = 'meta';

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Y.AbstractType) && !(v instanceof Uint8Array);
const collectable = (arr: Json[]): arr is Item[] => {
  const seen = new Set<string>();
  for (const x of arr) {
    if (!isObj(x) || typeof x.id !== 'string' || !x.id || seen.has(x.id)) return false;
    seen.add(x.id);
  }
  return true;
};
const isCollection = (v: unknown): v is Y.Map<unknown> => v instanceof Y.Map && v.get(ORDER) instanceof Y.Array && v.get(ITEMS) instanceof Y.Map;
const atomicValue = (key: string | null, parentKey: string | null) => (key !== null && ATOMIC_KEYS.has(key)) || (parentKey !== null && ATOMIC_CHILDREN.has(parentKey));
const textValue = (key: string | null, parentKey: string | null, value: unknown): value is string =>
  typeof value === 'string' && ((key !== null && TEXT_KEYS.has(key)) || (parentKey !== null && TEXT_CHILDREN.has(parentKey)));

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ao = a as Obj, bo = b as Obj;
  let n = 0;
  for (const k in ao) { if (ao[k] === undefined) continue; n++; if (!deepEqual(ao[k], bo[k])) return false; }
  for (const k in bo) if (bo[k] !== undefined) n--;
  return n === 0;
}

/* ------------------------------------------------------------------ JSON → Y */

const keysOf = (o: Obj, sorted: boolean) => { const k = Object.keys(o).filter((key) => o[key] !== undefined); return sorted ? k.sort() : k; };

/** A fresh Y value for `value` stored under `key` (inside a parent stored under `parentKey`). */
function toY(key: string | null, value: Json, parentKey: string | null, sorted = false): unknown {
  if (atomicValue(key, parentKey)) return value;
  if (textValue(key, parentKey, value)) return new Y.Text(value);
  if (Array.isArray(value)) return key !== null && COLLECTION_KEYS.has(key) && collectable(value) ? makeCollection(key, value, sorted) : value;
  if (isObj(value)) {
    const map = new Y.Map<unknown>();
    for (const k of keysOf(value, sorted)) map.set(k, toY(k, value[k], key, sorted));
    return map;
  }
  return value;
}

function makeCollection(key: string, items: Item[], sorted: boolean): Y.Map<unknown> {
  const col = new Y.Map<unknown>();
  const order = new Y.Array<string>();
  const byId = new Y.Map<unknown>();
  order.insert(0, items.map((item) => item.id));
  for (const item of items) byId.set(item.id, toY(null, item, key, sorted));
  col.set(ORDER, order);
  col.set(ITEMS, byId);
  return col;
}

/* ------------------------------------------------------------------ Y → JSON */

/**
 * Reads the Y.Doc as plain JSON and keeps unchanged sub-trees identical between reads (structural
 * sharing), so the renderer and React only redraw blocks that really changed.
 */
export class YJsonView {
  private cache = new WeakMap<object, Json>();
  readonly root: Y.Map<unknown>;
  constructor(readonly doc: Y.Doc) {
    this.root = doc.getMap(ROOT);
    this.root.observeDeep((events) => { for (const e of events) this.dirty(e.target as YType); });
  }
  private dirty(type: YType | null) {
    for (let cur: YType | null = type; cur; cur = ((cur as unknown as { _item: { parent: YType } | null })._item?.parent ?? null)) this.cache.delete(cur);
  }
  /** The whole document (an empty object until something was synced). */
  json(): Obj { return this.read(this.root) as Obj; }
  get empty() { return this.root.size === 0; }

  private read(v: unknown): Json {
    if (!(v instanceof Y.AbstractType)) return v as Json;
    const hit = this.cache.get(v);
    if (hit !== undefined) return hit;
    let out: Json;
    if (isCollection(v)) {
      const order = v.get(ORDER) as Y.Array<string>, items = v.get(ITEMS) as Y.Map<unknown>;
      const seen = new Set<string>(), list: Json[] = [];
      for (const id of order.toArray()) {
        if (seen.has(id)) continue; // a concurrent move inserted it twice: the first one counts
        seen.add(id);
        const item = items.get(id);
        if (item !== undefined) list.push(this.read(item));
      }
      // an item whose order entry vanished (moved by one person while another deleted the old slot)
      const orphans: string[] = [];
      for (const id of items.keys()) if (!seen.has(id)) orphans.push(id);
      for (const id of orphans.sort()) list.push(this.read(items.get(id)));
      out = list;
    } else if (v instanceof Y.Map) {
      const obj: Obj = {};
      for (const [k, x] of v.entries()) if (x !== undefined) obj[k] = this.read(x);
      out = obj;
    } else if (v instanceof Y.Text) out = v.toString();
    else if (v instanceof Y.Array) out = v.toArray().map((x) => this.read(x));
    else out = (v as unknown as { toJSON(): Json }).toJSON();
    this.cache.set(v, out);
    return out;
  }
}

/** One-off read without a cache (server persistence, tests). */
export const yToJson = (doc: Y.Doc): Obj => new YJsonView(doc).json();

/* --------------------------------------------------------- local JSON edit → Y */

/**
 * Writes the difference between two plain documents into Y, as small operations: `prev` is the JSON
 * the editor last showed (what Y held, apart from remote changes that have not been read yet), `next`
 * is the edited document. Unchanged sub-trees are skipped by reference, so a drag of one block in a
 * 1 000-block page touches one Y.Map. Remote changes that `prev` does not know about are left alone.
 *
 * Without `prev` the call MERGES: it adds and updates what differs from Y and deletes nothing.
 */
export function applyJsonToY(doc: Y.Doc, prev: Json | undefined, next: Json, origin: unknown = null) {
  if (!isObj(next)) throw new Error('A diagram document must be an object');
  doc.transact(() => reconcileMap(doc.getMap(ROOT), isObj(prev) ? prev : undefined, next, null), origin);
}

/** `prev` undefined = merge mode (no deletions, compare with what Y holds). */
function reconcileMap(map: Y.Map<unknown>, prev: Obj | undefined, next: Obj, selfKey: string | null) {
  if (prev) for (const k in prev) if (prev[k] !== undefined && next[k] === undefined) map.delete(k);
  for (const k in next) {
    const nv = next[k];
    if (nv === undefined) continue;
    const pv = prev?.[k];
    if (prev && pv === nv) continue;
    setValue(map, k, prev ? pv : undefined, nv, selfKey, !prev);
  }
}

function setValue(map: Y.Map<unknown>, key: string, pv: Json | undefined, nv: Json, parentKey: string | null, merge: boolean) {
  const cur = map.get(key);
  // nothing changed locally (a copy with equal content): never overwrite what others wrote
  if (!merge && pv !== undefined && deepEqual(pv, nv)) return;
  if (!atomicValue(key, parentKey)) {
    if (textValue(key, parentKey, nv)) {
      // typed text: only the characters this edit changed, so someone typing elsewhere in it keeps theirs
      if (cur instanceof Y.Text) setText(cur, merge || typeof pv !== 'string' ? undefined : pv, nv);
      else map.set(key, new Y.Text(nv)); // first edit of a plain string from a 1.13 document
      return;
    }
    if (isObj(nv)) {
      if (cur instanceof Y.Map && !isCollection(cur)) { reconcileMap(cur, !merge && isObj(pv) ? pv : undefined, nv, key); return; }
      map.set(key, toY(key, nv, parentKey));
      return;
    }
    if (Array.isArray(nv) && COLLECTION_KEYS.has(key) && collectable(nv)) {
      if (isCollection(cur)) { reconcileCollection(cur, !merge && Array.isArray(pv) && collectable(pv) ? pv : undefined, nv, key); return; }
      map.set(key, toY(key, nv, parentKey));
      return;
    }
  }
  if (cur !== undefined && !(cur instanceof Y.AbstractType) && deepEqual(cur, nv)) return;
  map.set(key, nv);
}

/** Ids in the order array, first occurrence only, that still have an item. */
const orderedIds = (col: Y.Map<unknown>): string[] => {
  const items = col.get(ITEMS) as Y.Map<unknown>, seen = new Set<string>(), out: string[] = [];
  for (const id of (col.get(ORDER) as Y.Array<string>).toArray()) if (!seen.has(id)) { seen.add(id); if (items.has(id)) out.push(id); }
  return out;
};

/** `prev` undefined = merge mode: nothing is removed, items are compared with what Y holds. */
function reconcileCollection(col: Y.Map<unknown>, prev: Item[] | undefined, next: Item[], key: string) {
  const order = col.get(ORDER) as Y.Array<string>, items = col.get(ITEMS) as Y.Map<unknown>;
  const merge = !prev;
  const nextIds = next.map((x) => x.id), nextSet = new Set(nextIds);
  const prevIds = prev ? prev.map((x) => x.id) : orderedIds(col).filter((id) => nextSet.has(id));
  const prevById = new Map(prev ? prev.map((x) => [x.id, x] as const) : []);
  const known = new Set(prevIds);
  const removed = prev ? prevIds.filter((id) => !nextSet.has(id)) : [];
  const added = next.filter((x) => !known.has(x.id));

  // edits inside items that both sides know
  for (const item of next) {
    if (!known.has(item.id)) continue;
    const before = prevById.get(item.id);
    if (before === item) continue;
    const y = items.get(item.id);
    if (y instanceof Y.Map && !isCollection(y)) reconcileMap(y, merge ? undefined : before, item, null);
    // y === undefined: someone deleted it meanwhile — their delete wins over this edit
  }

  // which kept items changed their relative order? keep the longest run that did not, move the rest
  const keptPrev = prevIds.filter((id) => nextSet.has(id));
  const keptNext = nextIds.filter((id) => known.has(id));
  const moved = new Set<string>();
  if (keptPrev.length !== keptNext.length || keptPrev.some((id, i) => keptNext[i] !== id)) {
    const pos = new Map(keptNext.map((id, i) => [id, i] as const));
    const stay = new Set(lis(keptPrev.map((id) => pos.get(id)!)).map((i) => keptPrev[i]));
    for (const id of keptNext) if (!stay.has(id)) moved.add(id);
  }

  let arr = order.toArray();
  const drop = new Set([...removed, ...moved]);
  if (drop.size) {
    for (let i = arr.length - 1; i >= 0; i--) {
      if (!drop.has(arr[i])) continue;
      let start = i;
      while (start > 0 && drop.has(arr[start - 1])) start--;
      order.delete(start, i - start + 1);
      i = start;
    }
    arr = arr.filter((id) => !drop.has(id));
  }
  for (const id of removed) items.delete(id);

  const present = new Set(arr);
  const insert = new Set<string>([...moved, ...added.map((x) => x.id).filter((id) => !present.has(id))]);
  for (let i = 0; i < nextIds.length;) {
    if (!insert.has(nextIds[i])) { i++; continue; }
    const start = i;
    while (i < nextIds.length && insert.has(nextIds[i])) i++;
    const run = nextIds.slice(start, i);
    let at = 0;
    for (let j = start - 1; j >= 0; j--) { const idx = arr.indexOf(nextIds[j]); if (idx >= 0) { at = idx + 1; break; } }
    order.insert(at, run);
    arr.splice(at, 0, ...run);
  }
  for (const item of added) {
    const existing = items.get(item.id);
    // the same id is already there (written by someone else, or local state older than the screen):
    // merge field by field instead of replacing the whole block
    if (existing instanceof Y.Map && !isCollection(existing)) reconcileMap(existing, undefined, item, null);
    else items.set(item.id, toY(null, item, key));
  }
}

/* ------------------------------------------------------------------ text */

/** Bring a Y.Text from what it holds to `mine` (an edit made from `base`), keeping other edits. */
function setText(ytext: Y.Text, base: string | undefined, mine: string) {
  const cur = ytext.toString();
  const target = base === undefined || base === cur ? mine : mergeText(base, mine, cur);
  if (target === cur) return;
  const hunks = diffText(cur, target);
  for (let k = hunks.length - 1; k >= 0; k--) {
    const h = hunks[k];
    if (h.end > h.start) ytext.delete(h.start, h.end - h.start);
    if (h.text) ytext.insert(h.start, h.text);
  }
}

/**
 * 1.13 documents stored text as plain strings. Turn them into Y.Text once (the server does it when it
 * opens such a room), so character merging works from the first edit on.
 */
export function upgradeTexts(doc: Y.Doc, origin: unknown = null): number {
  let n = 0;
  const walk = (map: Y.Map<unknown>, parentKey: string | null) => {
    if (map.get(ORDER) instanceof Y.Array && map.get(ITEMS) instanceof Y.Map) { for (const item of (map.get(ITEMS) as Y.Map<unknown>).values()) if (item instanceof Y.Map) walk(item, null); return; }
    for (const [k, v] of [...map.entries()]) {
      if (atomicValue(k, parentKey)) continue;
      if (textValue(k, parentKey, v)) { map.set(k, new Y.Text(v)); n++; }
      else if (v instanceof Y.Map) walk(v, k);
    }
  };
  doc.transact(() => walk(doc.getMap(ROOT), null), origin);
  return n;
}

/** Indexes (into `seq`) of one longest strictly increasing subsequence. */
function lis(seq: number[]): number[] {
  const tails: number[] = [], prevIdx: number[] = new Array(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (seq[tails[mid]] < seq[i]) lo = mid + 1; else hi = mid; }
    if (lo > 0) prevIdx[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out: number[] = [];
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prevIdx[k]) out.push(k);
  return out.reverse();
}

/* ------------------------------------------------------------------ genesis */

/** Deterministic 32-bit hash (FNV-1a) of a string. */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
const canonical = (v: Json): string => {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (isObj(v)) return '{' + keysOf(v, true).map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v) ?? 'null';
};

/**
 * Builds the first Y state of a project from its plain JSON. Two server processes building from the
 * same JSON produce byte-identical operations (same client id, same order), so they merge into one
 * document instead of two competing ones. Afterwards the doc switches to a random client id.
 */
export function genesis(json: Json, salt = ''): { doc: Y.Doc; gen: string } {
  if (!isObj(json)) throw new Error('A diagram document must be an object');
  const text = canonical(json);
  const id = hash32(salt + '\u0000' + text) || 1;
  const gen = `${id.toString(36)}-${hash32(text).toString(36)}-${text.length.toString(36)}`;
  const doc = new Y.Doc();
  const random = doc.clientID;
  doc.clientID = id;
  doc.transact(() => {
    const root = doc.getMap(ROOT);
    for (const k of keysOf(json, true)) root.set(k, toY(k, json[k], null, true));
    doc.getMap(META).set('gen', gen);
  });
  doc.clientID = random === id ? (random ^ 0x5bd1e995) >>> 0 || 2 : random;
  return { doc, gen };
}

export const generationOf = (doc: Y.Doc): string | undefined => {
  const g = doc.getMap(META).get('gen');
  return typeof g === 'string' ? g : undefined;
};
