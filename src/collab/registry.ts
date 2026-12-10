/**
 * The small, Yjs-free side of live co-editing: what cloud.ts and persistence.ts need to know about
 * the current session. The session itself (provider.ts, with Yjs) is loaded only when a project is
 * opened live, so Yjs stays out of the startup bundle.
 */
import type { DiagramDocument } from '../core/types';

type Doc = DiagramDocument;

/** cloud.ts plugs in here (kept as callbacks to avoid an import cycle) */
export interface CloudBridge {
  /** what this browser last knew about the project on the server */
  meta(docId: string): { version: number; contentKey?: string } | undefined;
  /** the server document the open document was loaded from / last saved as (null = unknown) */
  base(docId: string): Doc | null;
  revision(doc: Doc): string;
  /** everything this browser sent has reached the server; `doc` is what it shows now */
  confirmed(docId: string, doc: Doc): void;
  status(state: 'syncing' | 'synced' | 'offline' | 'conflict', serverVersion?: number): void;
  notify(text: string): void;
}
let bridge: CloudBridge | null = null;
export const connectCloud = (b: CloudBridge) => { bridge = b; };
export const cloudBridge = () => bridge;

/** A project's Yjs state as stored next to it in IndexedDB: a base and the updates appended since. */
export interface LocalYState { state: Uint8Array; updates?: Uint8Array[]; gen: string }
/** What an autosave stores: a full base now and then, otherwise only the update since the last save. */
export interface LocalYSave { gen: string; full?: Uint8Array; update?: Uint8Array }
export interface LocalYStore {
  load(docId: string): Promise<LocalYState | null>;
  save(doc: Doc, y: LocalYState): Promise<void>;
}
let localStore: LocalYStore = { load: async () => null, save: async () => undefined };
/** state/persistence.ts: read / write a project's Yjs state in IndexedDB */
export const setLocalYStore = (load: LocalYStore['load'], save: LocalYStore['save']) => { localStore = { load, save }; };
export const localYStore = () => localStore;

/** What the rest of the app may ask a live session. */
export interface LiveSession {
  readonly docId: string;
  readonly disposed: boolean;
  /** edits of this project travel through Yjs (cloud.ts then stops saving whole documents) */
  readonly active: boolean;
  readonly isLive: boolean;
  readonly inConflict: boolean;
  resolve(choice: 'theirs' | 'mine'): boolean;
  flush(): Promise<void>;
  /** what an autosave of exactly `doc` should store (undefined: not in step with `doc` right now) */
  ySaveFor(doc: Doc): LocalYSave | undefined;
  /** the last ySaveFor result was not stored: start again from a full base */
  ySaveFailed(): void;
  /** `doc` shows something that is not stored (someone else's drag in progress): do not save it */
  transient(doc: Doc): boolean;
  dispose(): void;
}

let current: LiveSession | null = null;
export const setCurrentSession = (s: LiveSession | null) => { if (current && current !== s && !current.disposed) current.dispose(); current = s; };
export const currentSession = () => current;
export const activeSession = (docId: string): LiveSession | null => current && current.docId === docId && !current.disposed ? current : null;
/** cloud.ts: is this project's editing carried by Yjs right now (live, or offline with a live state)? */
export const collabActive = (docId: string) => !!activeSession(docId)?.active;
export function endSession(docId: string) { if (current?.docId === docId) { current.dispose(); current = null; } }

/** v1.15: a project opened from its Yjs state (/api/projects/:id/state) hands that state to the live
 *  session, so the live sync only sends what changed since — one download instead of two. */
const preloaded = new Map<string, { state: Uint8Array; gen: string }>();
export const preloadState = (docId: string, state: Uint8Array, gen: string) => { preloaded.clear(); preloaded.set(docId, { state, gen }); };
export function takePreloaded(docId: string) { const p = preloaded.get(docId); preloaded.delete(docId); return p; }
