/**
 * Pictures out of documents (v1.15), browser side.
 *
 * A picture is stored once, by key (`asset.blob` = SHA-256 of its data URL). Everything that is
 * SAVED or SYNCED — the IndexedDB copy, the recovery copy, the Yjs document, REST saves — carries the
 * asset with `dataUrl: ''` ("stripped"); the editor works on the full data URL ("hydrated"), filled in
 * from a cache: memory → IndexedDB → the server (/api/blobs/<key>, immutable and cacheable).
 *
 *  - stripDoc / hydrateDoc are memoized per object, so documents without pictures cost nothing and
 *    unchanged pictures keep their identity (no redraw, no re-sync).
 *  - installHydrator watches the editor: pictures that arrive by key are fetched and filled in;
 *    pictures that still carry their data URL only (older documents, organisation templates) get a
 *    key, quietly — from then on they are stored by key too.
 *  - ensureUploaded sends the server the pictures it does not have yet, before anyone needs them.
 * No Yjs here: this module is part of the startup bundle.
 */
import type { DiagramDocument } from '../core/types';

type Doc = DiagramDocument;
type Asset = Doc['assets'][string];
export const BLOB_KEY = /^[0-9a-f]{64}$/;

export interface BlobBackends {
  loadLocal(key: string): Promise<string | null>;
  saveLocal(key: string, dataUrl: string): Promise<void>;
  /** the server's copy; null = not there (yet), or no server */
  fetchRemote(key: string): Promise<string | null>;
  /** which of these the server lacks ([] without a server) */
  missingRemote(keys: string[]): Promise<string[]>;
  uploadRemote(key: string, dataUrl: string): Promise<void>;
}
let backends: BlobBackends = {
  loadLocal: async () => null, saveLocal: async () => undefined, fetchRemote: async () => null,
  missingRemote: async () => [], uploadRemote: async () => undefined
};
export const setBlobBackends = (b: Partial<BlobBackends>) => { backends = { ...backends, ...b }; };

/* ----------------------------------------------------------------- cache */
const memory = new Map<string, string>();
const keyOfData = new Map<string, string>();
let epoch = 0;
export const cachedPicture = (key: string) => memory.get(key);
/** Keep a picture (memory now, IndexedDB in the background). */
export function remember(key: string, dataUrl: string) {
  if (memory.has(key)) return;
  memory.set(key, dataUrl); keyOfData.set(dataUrl, key); epoch++;
  void backends.saveLocal(key, dataUrl).catch(() => undefined);
}

/** SHA-256 key of a data URL (null where the browser offers no crypto, e.g. plain http on a LAN). */
export async function blobKeyOf(dataUrl: string): Promise<string | null> {
  const hit = keyOfData.get(dataUrl);
  if (hit) return hit;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  try {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(dataUrl));
    const key = [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
    remember(key, dataUrl);
    return key;
  } catch { return null; }
}

/* ------------------------------------------------------ strip / hydrate */
const strippedOf = new WeakMap<Asset, Asset>(), hydratedOf = new WeakMap<Asset, Asset>();
export function stripAsset(a: Asset): Asset {
  if (!a?.blob || !a.dataUrl) return a;
  let s = strippedOf.get(a);
  if (!s) { remember(a.blob, a.dataUrl); s = { ...a, dataUrl: '' }; strippedOf.set(a, s); hydratedOf.set(s, a); }
  return s;
}
export function hydrateAsset(a: Asset): Asset {
  if (!a?.blob || a.dataUrl) return a;
  const known = hydratedOf.get(a);
  if (known) return known;
  const dataUrl = memory.get(a.blob);
  if (!dataUrl) return a;
  const h = { ...a, dataUrl };
  hydratedOf.set(a, h); strippedOf.set(h, a);
  return h;
}
const mapAssets = (doc: Doc, fn: (a: Asset) => Asset): Doc => {
  if (!doc?.assets) return doc;
  let assets: Doc['assets'] | null = null;
  for (const [id, a] of Object.entries(doc.assets)) { const x = fn(a); if (x !== a) (assets ??= { ...doc.assets })[id] = x; }
  return assets ? { ...doc, assets } : doc;
};
const strippedDocs = new WeakMap<Doc, Doc>();
/** The document as it is stored / synced: pictures by key only. */
export function stripDoc(doc: Doc): Doc {
  let s = strippedDocs.get(doc);
  if (!s) { s = mapAssets(doc, stripAsset); strippedDocs.set(doc, s); }
  return s;
}
const hydratedDocs = new WeakMap<Doc, { epoch: number; doc: Doc }>();
/** The document with every picture the cache has filled in. */
export function hydrateDoc(doc: Doc): Doc {
  const hit = hydratedDocs.get(doc);
  // still good: nothing new in the cache since, or nothing left to fill in
  if (hit && (hit.epoch === epoch || !unfilled(hit.doc))) return hit.doc;
  const out = mapAssets(doc, hydrateAsset);
  hydratedDocs.set(doc, { epoch, doc: out });
  return out;
}
const unfilled = (doc: Doc) => Object.values(doc?.assets ?? {}).some((a) => a?.blob && !a.dataUrl);
/** Keys of pictures the document needs and the memory cache does not have. */
export function missingKeys(doc: Doc): string[] {
  const out: string[] = [];
  for (const a of Object.values(doc?.assets ?? {})) if (a?.blob && !a.dataUrl && !memory.has(a.blob)) out.push(a.blob);
  return out;
}

/* ------------------------------------------------------------ loading */
const inflight = new Map<string, Promise<boolean>>();
/** Fetch pictures into the cache (IndexedDB first, then the server; a picture someone just added
 *  may not be uploaded yet — retried for about a minute). True when at least one arrived. */
export async function loadPictures(keys: string[]): Promise<boolean> {
  const results = await Promise.all(keys.filter((k) => BLOB_KEY.test(k)).map((key) => {
    if (memory.has(key)) return Promise.resolve(false);
    let task = inflight.get(key);
    if (!task) {
      task = (async () => {
        const local = await backends.loadLocal(key).catch(() => null);
        if (local) { remember(key, local); return true; }
        for (const wait of [0, 400, 1000, 2000, 4000, 8000, 15000, 30000]) {
          if (wait) await new Promise((r) => setTimeout(r, wait));
          const remote = await backends.fetchRemote(key).catch(() => null);
          if (remote) { remember(key, remote); return true; }
        }
        return false;
      })().finally(() => inflight.delete(key));
      inflight.set(key, task);
    }
    return task;
  }));
  return results.some(Boolean);
}

/* ------------------------------------------------------------ uploading */
const onServer = new Set<string>();
/** Make sure the server has every picture of `doc` (call before saving / syncing it there). */
export async function ensureUploaded(doc: Doc): Promise<boolean> {
  const wanted = new Map<string, string>();
  for (const a of Object.values(doc?.assets ?? {})) {
    if (!a?.blob || onServer.has(a.blob)) continue;
    const dataUrl = a.dataUrl || memory.get(a.blob);
    if (dataUrl) wanted.set(a.blob, dataUrl);
  }
  if (!wanted.size) return true;
  try {
    const missing = new Set(await backends.missingRemote([...wanted.keys()]));
    for (const [key, dataUrl] of wanted) {
      if (missing.has(key)) await backends.uploadRemote(key, dataUrl);
      onServer.add(key);
    }
    return true;
  } catch { return false; }
}

/* ------------------------------------------------------------ the editor */
interface EditorStore {
  getState(): { doc: Doc };
  setState(p: { doc: Doc }): void;
  subscribe(fn: (s: { doc: Doc }, prev: { doc: Doc }) => void): () => void;
}
/**
 * Keep the open document's pictures filled in (they may arrive by key from a sync, a reload, an undo)
 * and give older inline pictures a key. Changes made here are not edits: no undo step, and the
 * stored / synced form (stripped) does not change — except that an inline picture gets its key.
 */
export function installHydrator(store: EditorStore, busy: () => boolean = () => false) {
  let last: Doc | null = null;
  const fill = () => {
    const doc = store.getState().doc, next = hydrateDoc(doc);
    if (next !== doc) store.setState({ doc: next });
  };
  const keying = new WeakSet<Asset>();
  const check = () => {
    const doc = store.getState().doc;
    if (doc === last) return;
    last = doc;
    if (!doc?.assets) return;
    const next = hydrateDoc(doc);
    if (next !== doc) { queueMicrotask(fill); return; }
    const missing = missingKeys(doc);
    if (missing.length) void loadPictures(missing).then((got) => { if (got) fill(); });
    if (busy()) return;
    for (const [id, a] of Object.entries(doc.assets)) {
      if (a.blob || !a.dataUrl || keying.has(a)) continue;
      keying.add(a);
      void blobKeyOf(a.dataUrl).then((key) => {
        if (!key || busy()) return;
        const cur = store.getState().doc;
        if (cur.assets?.[id] !== a) return;
        store.setState({ doc: { ...cur, assets: { ...cur.assets, [id]: { ...a, blob: key } } } });
      });
    }
  };
  const stop = store.subscribe(check);
  check();
  return stop;
}
