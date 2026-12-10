/** Cloud sync: opening shared links and project links from the URL. */
import { EMBED } from '../embed';
import { t } from '../../i18n';
import { migrate } from '../../core/schema';
import type { DiagramDocument } from '../../core/types';
import { collabActive, preloadState } from '../../collab/registry';
import { loadProject, restoreHistory, withPictures } from '../persistence';
import { history as commands, useEditor } from '../store';
import type { Role } from './types';
import { applyRoomLock, cs, ed, revision, setRemote, synced, useCloud } from './core';
import { ApiError, api } from './http';
import { applyLockedPages, refreshAccess } from './access';
import { scheduleSync } from './sync';
import { fetchState, openCloudProject } from './projects';

/** `?share=<token>` in the URL: open the shared project (view links work signed out).
 *  The token stays in the address bar while that project is open, so F5 — or the reload that
 *  applies account preferences right after start-up — comes back to the shared diagram instead of
 *  the start page with the sample diagrams (a view-only copy is never stored locally). It is
 *  removed as soon as another project is opened. */
const PENDING_SHARE = 'isodraw.share.pending', OPEN_SHARE = 'isodraw.share.open';
export const pendingShareToken = () => {
  try { return new URL(location.href).searchParams.get('share') || sessionStorage.getItem(PENDING_SHARE) || ''; } catch { return ''; }
};
const stripShareParam = () => {
  const url = new URL(location.href);
  if (url.searchParams.has('share')) { url.searchParams.delete('share'); history.replaceState(null, '', url.toString()); }
};
let watchShare: (() => void) | undefined;
/** Keep `?share=` in the URL while the shared project is the open one. */
const keepShareInUrl = (token: string, projectId: string) => {
  try { sessionStorage.removeItem(PENDING_SHARE); sessionStorage.setItem(OPEN_SHARE, JSON.stringify({ token, id: projectId })); } catch { /* private mode */ }
  const url = new URL(location.href);
  if (url.searchParams.get('share') !== token) { url.searchParams.set('share', token); history.replaceState(null, '', url.toString()); }
  watchShare?.();
  watchShare = useEditor.subscribe((s) => {
    if (s.doc.id === projectId) return;
    watchShare?.(); watchShare = undefined;
    stripShareParam();
    try { sessionStorage.removeItem(OPEN_SHARE); } catch { /* ignore */ }
  });
};
export async function openShareFromUrl(): Promise<boolean> {
  const token = pendingShareToken();
  if (!token) return false;
  try { sessionStorage.setItem(PENDING_SHARE, token); } catch { /* private mode */ }
  const giveUp = () => { try { sessionStorage.removeItem(PENDING_SHARE); } catch { /* ignore */ } stripShareParam(); };
  if (cs().status === 'offline') { giveUp(); ed().notify(t('This share link needs the Iso Draw Studio server')); return false; }
  // F5 on a shared project we can edit: the local copy (restored at start-up) is the newest one —
  // keep it, cloud sync takes it from here
  try {
    const open = JSON.parse(sessionStorage.getItem(OPEN_SHARE) ?? 'null') as { token: string; id: string } | null;
    if (open?.token === token && ed().doc.id === open.id && !ed().readOnly && cs().remote[open.id]) { keepShareInUrl(token, open.id); return true; }
  } catch { /* fall through and fetch */ }
  try {
    type Shared = { id: string; name: string; data?: DiagramDocument; version: number; role: Role; linkRole: Role; signedIn: boolean; roomLocked?: boolean };
    const path = '/api/share/' + encodeURIComponent(token);
    // signed in: the share link without the JSON copy, then the live state (one download)
    let p = await api<Shared>('GET', path + (cs().status === 'signedIn' && !EMBED ? '?lite=1' : ''));
    let live: Awaited<ReturnType<typeof fetchState>> = null;
    if (!p.data && !(ed().doc.id === p.id && collabActive(p.id))) {
      live = p.signedIn ? await fetchState(p.id) : null;
      p = live ? { ...p, data: live.data, version: live.version } : await api<Shared>('GET', path);
    }
    if (ed().doc.id === p.id && collabActive(p.id)) {
      // already open live (signed in from a view link, say): keep the live document, update the role
      const m = cs().remote[p.id];
      if (p.signedIn) setRemote(p.id, { ...(m ?? { version: p.version }), version: Math.max(m?.version ?? 0, p.version), role: p.role });
      applyRoomLock(p.id, p.roomLocked === true, p.signedIn ? p.role : 'view');
      keepShareInUrl(token, p.id);
      return true;
    }
    const doc = await withPictures(migrate(p.data).doc); doc.id = p.id; doc.name = p.name;
    if (live) preloadState(p.id, live.state, live.gen);
    // The tab or browser closed before our last edits reached the server: the local copy still has
    // them, so it wins over the server copy (cloud sync then pushes it, or asks on a real conflict).
    if (!EMBED && p.signedIn && p.role !== 'view' && await keepLocalEdits(p.id, doc, p.version, p.role)) {
      useEditor.setState({ readOnly: false });
      keepShareInUrl(token, p.id);
      return true;
    }
    if (p.signedIn) {
      setRemote(p.id, { version: p.version, role: p.role, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
      synced.set(p.id, doc);
    }
    ed().setDoc(doc);
    applyRoomLock(p.id, p.roomLocked === true, p.signedIn ? p.role : 'view');
    if (live) applyLockedPages(p.id, live.lockedPages);
    keepShareInUrl(token, p.id);
    if (EMBED) return true;
    if (p.signedIn) void refreshAccess(p.id).catch(() => undefined);
    ed().notify(p.role === 'view' ? (p.linkRole === 'edit' && !p.signedIn ? t('Sign in to edit this shared diagram') : t('Opened a shared diagram (view only)')) : t('Opened “{name}” — changes sync for everyone', { name: p.name }));
    if (p.linkRole === 'edit' && !p.signedIn) useCloud.setState({ pendingShare: token });
    return true;
  } catch (e) {
    // a broken / revoked / expired link will not get better by retrying; a network hiccup might
    if (e instanceof ApiError && e.status >= 400 && e.status < 500) giveUp();
    ed().notify(t('Could not open the shared link: {why}', { why: (e as Error).message }));
    return false;
  }
}

/** A shared project reopened after an abrupt close: when this browser still holds edits of it that
 *  never reached the server, keep them. If nobody saved meanwhile they simply sync up; if someone
 *  did, the usual "keep mine / take theirs" conflict choice appears instead of silently losing them. */
async function keepLocalEdits(id: string, server: DiagramDocument, version: number, role: Role): Promise<boolean> {
  const meta = cs().remote[id];
  if (!meta?.contentKey) return false;
  let local: DiagramDocument | undefined = ed().doc.id === id ? ed().doc : undefined;
  let history: Awaited<ReturnType<typeof loadProject>>['history'];
  if (!local) { try { const row = await loadProject(id); local = row.doc; history = row.history; } catch { return false; } }
  const key = revision(local);
  if (key === meta.contentKey || key === revision(server)) return false; // nothing unsynced here
  if (ed().doc.id !== id) {
    ed().setDoc(local);
    if (history) {
      restoreHistory(history, local);
      useEditor.setState({ canUndo: commands.canUndo, canRedo: commands.canRedo, undoLabel: commands.undoLabel, redoLabel: commands.redoLabel });
    }
  }
  if (meta.version === version) {
    // the server still has exactly what we last synced: that is the base of our local edits
    synced.set(id, server);
    setRemote(id, { ...meta, version, role });
  } else setRemote(id, { ...meta, role }); // older base: the push gets a 409 and merges / asks
  ed().notify(t('Restored the changes you had not saved yet'));
  scheduleSync(300);
  return true;
}

/** "?project=<id>&comment=<id>" (links in notification emails): open that project and thread. */
export async function openProjectFromUrl() {
  const q = new URLSearchParams(location.search), id = q.get('project'), comment = q.get('comment');
  if (!id) return;
  q.delete('project'); q.delete('comment');
  history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q.toString() : '') + location.hash);
  if (cs().status !== 'signedIn') { ed().notify(t('Sign in to open that project')); return; }
  try {
    if (ed().doc.id !== id) await openCloudProject(id);
    if (comment) {
      const page = ed().doc.pages.find((p) => (p.comments ?? []).some((c) => c.id === comment));
      if (page) ed().setPage(page.id);
      setTimeout(() => { useEditor.setState({ leftTab: 'comments', leftOpen: true }); void import('../actions').then((A) => A.focusComment(comment)); }, 300);
    }
  } catch (e) { ed().notify((e as Error).message); }
}

/** After signing in from a shared edit link, re-open it to join as an editor. */
export async function rejoinPendingShare() {
  const t = cs().pendingShare; if (!t) return;
  useCloud.setState({ pendingShare: undefined });
  const url = new URL(location.href); url.searchParams.set('share', t); history.replaceState(null, '', url.toString());
  await openShareFromUrl();
}
