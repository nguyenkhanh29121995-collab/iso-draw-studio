/** Cloud sync: the project list, opening / trashing projects, version history. */
import { t } from '../../i18n';
import { migrate } from '../../core/schema';
import type { DiagramDocument } from '../../core/types';
import { collabActive, preloadState } from '../../collab/registry';
import { saveProject, withPictures } from '../persistence';
import type { CloudProject, Role, VersionInfo } from './types';
import { applyRoomLock, cs, ed, revision, setRemote, synced, useCloud } from './core';
import { BASE, api } from './http';
import { applyLockedPages, refreshAccess } from './access';
import { syncNow } from './sync';

/* ------------------------------------------------------------------ projects */

export const listCloud = (trash = false) => api<{ projects: CloudProject[] }>('GET', '/api/projects' + (trash ? '?trash=1' : '')).then((r) => r.projects);

export async function openCloudProject(id: string) {
  if (ed().doc.id === id && collabActive(id)) return; // already open, and live
  // live projects: one download of the Yjs state, which the live session then continues from
  // (the JSON route is the fallback: live editing off, or an older server)
  const live = await fetchState(id);
  const p = live ?? await api<{ data: DiagramDocument; version: number; role: Role; name: string; lockedPages?: string[]; roomLocked?: boolean }>('GET', '/api/projects/' + id);
  const doc = await withPictures(migrate(p.data).doc);
  doc.id = id; doc.name = p.name;
  if (await saveProject(ed().doc) !== 'saved') throw new Error('Current project is only in the recovery copy. Restore IndexedDB before switching projects.');
  setRemote(id, { version: p.version, role: p.role, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
  synced.set(id, doc);
  if (live) preloadState(id, live.state, live.gen);
  ed().setDoc(doc);
  applyRoomLock(id, p.roomLocked === true, p.role);
  applyLockedPages(id, p.lockedPages);
  useCloud.setState({ sync: 'synced', access: undefined });
  await saveProject(doc).catch(() => undefined);
  if (p.role === 'view') ed().notify(t('View-only: ask the owner for an edit link to make changes'));
  void refreshAccess(id).catch(() => undefined);
}

/** GET /api/projects/:id/state → the document (read from the Yjs state) plus the state itself.
 *  Null when live editing is off for this person / project, or anything goes wrong (callers fall back
 *  to the JSON route). Yjs is loaded here — opening a live project needs it a moment later anyway. */
export async function fetchState(id: string): Promise<{ data: DiagramDocument; state: Uint8Array; gen: string; version: number; role: Role; name: string; lockedPages?: string[]; roomLocked?: boolean } | null> {
  try {
    const res = await fetch(BASE + '/api/projects/' + id + '/state', { credentials: BASE ? 'include' : 'same-origin', headers: { 'X-Requested-With': 'isodraw' } });
    const gen = res.headers.get('X-Isodraw-Gen'), version = Number(res.headers.get('X-Isodraw-Version')), role = res.headers.get('X-Isodraw-Role') as Role | null;
    if (!res.ok || !gen || !Number.isFinite(version) || (role !== 'owner' && role !== 'manage' && role !== 'edit' && role !== 'view')) return null;
    let lockedPages: string[] | undefined;
    try { const raw = res.headers.get('X-Isodraw-Locked'); if (raw) lockedPages = JSON.parse(decodeURIComponent(raw)) as string[]; } catch { /* older server */ }
    const state = new Uint8Array(await res.arrayBuffer());
    const { docFromState } = await import('../../collab/provider');
    const data = docFromState(state) as DiagramDocument;
    if (!data || !Array.isArray(data.pages) || !data.pages.length) return null;
    return { data, state, gen, version, role, lockedPages, roomLocked: res.headers.get('X-Isodraw-Room-Locked') === 'true', name: decodeURIComponent(res.headers.get('X-Isodraw-Name') ?? '') || data.name };
  } catch { return null; }
}
export async function trashCloud(id: string) { await api('DELETE', '/api/projects/' + id); }
export async function restoreCloud(id: string) { await api('POST', `/api/projects/${id}/restore`); }
export async function purgeCloud(id: string) { await api('DELETE', `/api/projects/${id}/purge`); setRemote(id, null); }

/* ------------------------------------------------------------------ versions */

export const listVersions = (id = ed().doc.id) => api<{ versions: VersionInfo[] }>('GET', `/api/projects/${id}/versions`).then((r) => r.versions);
/** one page of the version list, newest first; `next` is the offset of the following page (null at the end) */
export const listVersionsPage = (offset = 0, limit = 30, id = ed().doc.id) =>
  api<{ versions: VersionInfo[]; next?: number | null }>('GET', `/api/projects/${id}/versions?limit=${limit}&offset=${offset}`).then((r) => ({ versions: r.versions, next: r.next ?? null }));
export async function saveVersion(label: string) { await syncNow(); await api('POST', `/api/projects/${ed().doc.id}/versions`, { label }); }
export async function previewVersion(vid: string) { return api<{ data: DiagramDocument }>('GET', `/api/projects/${ed().doc.id}/versions/${vid}`); }
export async function restoreVersion(vid: string) {
  const id = ed().doc.id;
  await syncNow();
  const r = await api<{ version: number; data: DiagramDocument }>('POST', `/api/projects/${id}/versions/${vid}/restore`);
  const meta = cs().remote[id];
  if (collabActive(id)) {
    // the server put the old version into the live room: it arrives here (and for everyone) as an update
    if (meta && r.version > meta.version) setRemote(id, { ...meta, version: r.version });
    ed().notify(t('Version restored'));
    return;
  }
  const doc = await withPictures(migrate(r.data).doc); doc.id = id;
  setRemote(id, { ...(meta ?? { role: 'owner' }), version: r.version, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
  ed().setDoc(doc, true);
  ed().notify(t('Version restored'));
}
