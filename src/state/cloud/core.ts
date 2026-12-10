/** Cloud sync: the cloud store, remote bookkeeping, room locks and the module state shared by the cloud/* files. */
import { EMBED } from '../embed';
import { create } from 'zustand';
import { mergeDocuments } from '../../core/merge';
import type { DiagramDocument } from '../../core/types';
import { ensureUploaded, hydrateDoc, stripDoc } from '../../collab/blobs';
import { docRevision } from '../persistence';
import { history as commands, useEditor } from '../store';
import type { CloudState, RemoteMeta, Role } from './types';

/** Mutable module state shared by several cloud/* files (an ES module `let` cannot be assigned from
 *  another module): the auth epoch, the debounced sync timer, the access revision, a pending resume. */
export const vars = {
  authEpoch: 0,
  timer: undefined as ReturnType<typeof setTimeout> | undefined,
  pending: false,
  accessRevision: 0,
  resumePending: undefined as Promise<void> | undefined
};

export const REMOTE_KEY = 'isodraw.remote';
export const BLOCK_KEY = 'isodraw.sessionBlocked';
export const LAST_ACCOUNT_KEY = 'isodraw.lastSessionAccount';
export const previousAccount = () => { try { return sessionStorage.getItem(LAST_ACCOUNT_KEY); } catch { return null; } };
export const readBlock = (): string | undefined => { try { return sessionStorage.getItem(BLOCK_KEY) || undefined; } catch { return undefined; } };
export const isSuspended = () => cs().blocked === 'suspended';
export function clearBlock() { try { sessionStorage.removeItem(BLOCK_KEY); } catch { /* storage unavailable */ } }
export function accessBlocked() { return !!cs().blocked; }
const loadRemote = (): Record<string, RemoteMeta> => { try { return JSON.parse(localStorage.getItem(REMOTE_KEY) ?? '{}'); } catch { return {}; } };
export const useCloud = create<CloudState>(() => ({ status: 'checking', sync: 'idle', remote: loadRemote(), providers: [] }));
export const cs = () => useCloud.getState();
useCloud.subscribe((s, p) => { if (s.status === 'signedIn' && s.user?.id && s.user.id !== p.user?.id) try { sessionStorage.setItem(LAST_ACCOUNT_KEY, s.user.id); } catch { /* private mode */ } });
export const setRemote = (id: string, meta: RemoteMeta | null) => {
  const remote = { ...cs().remote }; if (meta) remote[id] = meta; else delete remote[id];
  useCloud.setState({ remote });
  try { localStorage.setItem(REMOTE_KEY, JSON.stringify(remote)); } catch { /* quota */ }
};
export const ed = () => useEditor.getState();
/** Freeze immediately; unlock only after verified role (or an anonymous viewer stays view-only). */
export function applyRoomLock(id: string, locked: boolean, verifiedRole?: Role) {
  if (ed().doc.id !== id) return;
  if (!locked && !verifiedRole) return;
  const meta = cs().remote[id];
  if (meta && (meta.roomLocked !== locked || (locked ? meta.role !== 'view' : meta.role !== verifiedRole)))
    setRemote(id, { ...meta, roomLocked: locked, role: locked ? 'view' : verifiedRole! });
  if (locked) {
    vars.accessRevision++;
    clearTimeout(vars.timer); vars.pending = false;
    if (commands.inTransaction) ed().cancel();
    if (!ed().roomLocked) useEditor.setState({ roomLocked: true, readOnly: true, present: false, dialog: ed().dialog === 'admin' && (cs().user?.admin || cs().user?.staff) ? 'admin' : null, editingId: undefined, commentUi: null, selection: new Set(), tool: 'select' });
    else if (!ed().readOnly) useEditor.setState({ readOnly: true });
  } else {
    useEditor.setState({ roomLocked: false, readOnly: !!cs().blocked || !!ed().readOnlyReason || EMBED || !!ed().inspecting || verifiedRole === 'view' });
  }
}
// A document adoption, maintenance transition, or stale sync response cannot reopen a locked room.
useEditor.subscribe((s) => { if (s.roomLocked && !s.readOnly) useEditor.setState({ readOnly: true }); });

/** content identity of the STORED form (pictures by key): the server's copy and the editor's copy
 *  of the same document compare equal although only the editor has the pictures filled in */
export const revision = docRevision;
/** Three-way merge on the stored forms (the server never sends picture data), pictures filled in after. */
export const merge3 = (base: DiagramDocument, mine: DiagramDocument, theirs: DiagramDocument) => {
  const m = mergeDocuments(stripDoc(base), stripDoc(mine), stripDoc(theirs));
  return m ? hydrateDoc(m) : null;
};
/** What goes to the server: pictures by key once the server has them (else inline, it stores them). */
export async function forServer(doc: DiagramDocument) { return (await ensureUploaded(doc)) ? stripDoc(doc) : doc; }

/** the last document known to match the server, per project id (the base of three-way merges) */
export const synced = new Map<string, DiagramDocument>();
